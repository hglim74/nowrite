import 'server-only';

// J1 `document_generation` 핸들러(09 1.2, 03 FR-121~123). preparing(맥락 조립·토큰 측정, 09 7.2) → input_filter
// → generating(LLM 1회 + 출력 검증 재요청 2회, ⑤는 분할 범위마다 순차 호출 09 7.2.3) → validating
// → saving(새 AI 버전 1개 + TD-02/TD-03, J5 등록). 실패·취소는 TD-04(문서 상태·현재 버전 불변, 부분 결과 폐기).
import { type Db, getDb } from '@/db/client';
import type { InputFilterResult } from '@/db/schema/json-types';
import { err, ok } from '@/lib/result';
import { env } from '@/server/config/env';
import {
  type CheckSearchSettings,
  checkOutlinePart,
  type DocumentGenerationPayload,
  type DocumentGenerationSource,
  type EpisodeRange,
  lastOutlineItems,
  loadDocumentGenerationSource,
  mergeOutlineParts,
  onDocumentGenerationFailed,
  outlineArcPlanOf,
  planOutlineSplits,
  saveDocumentGenerationResult,
  validateDocumentStructure,
} from '@/server/domain/document';
import { ExternalError } from '@/server/errors';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { type Clock, systemClock } from '@/server/lib/clock';
import {
  createLlmClient,
  generateValidated,
  getGenreTemplate,
  type OutputParser,
  OUTLINE_PREV_ITEMS,
  OUTLINE_PREV_MAX_CHARS,
  type OutputViolation,
  PROMPT_VERSION,
  resolveRoute,
  toDocumentTextOutput,
  UsageAccumulator,
  withRetry,
} from '@/server/llm';
import type { LlmClient } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';

import {
  buildDocumentContext,
  buildOutlineSplitContext,
  ContextTooLargeError,
  DOCUMENT_MAX_OUTPUT_TOKENS,
  type DocumentPromptParts,
  expectedDocumentChars,
  isSingleCallDocument,
  measureDocumentContext,
  OUTLINE_MAX_OUTPUT_TOKENS,
} from '../context/document-context';
import { EPISODE_OUTLINE_MAX_TIMEOUT_SEC, JOB_TIMEOUT_SEC } from '../queue-config';
import type { QueuePort } from '../queue-port';
import type { JobHandler } from '../registry';
import type { PublishJobEvent } from '../service';
import { runInstructionFilter } from './input-filter-check';
import { failureOf, type JobFailure, runJob } from './run-job';

// 10 1.4.1 NOTES 합계 상한
export const NOTES_MAX_TOTAL_CHARS = 300;

// 09 5.3 ⑤ 생성 작업 마감 = min(3,600, 300 × 분할 호출 수 + 300)초
export const episodeOutlineTimeoutSec = (splitCalls: number): number =>
  Math.min(EPISODE_OUTLINE_MAX_TIMEOUT_SEC, 300 * splitCalls + 300);

export interface DocumentGenerationHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  // 1회 호출 클라이언트. 재시도(withRetry)는 작업마다 마감을 넣어 핸들러가 감싼다(09 5.1).
  llm: LlmClient;
  routingEnv: RoutingEnv;
  maxInputTokens: number;
  checkSettings: CheckSearchSettings;
  queue?: QueuePort;
  cancelPollMs?: number;
  // 재시도 지터 난수(테스트는 () => 0.5)
  random?: () => number;
}

interface GenerationOutput {
  payload: DocumentGenerationPayload;
  markdown: string;
  notes: string[];
  model: string;
  genreTemplateVersion: string;
  inputFilterResult: InputFilterResult | null;
}

// 10 1.4.1 텍스트 스키마 → NOTES 300자. 통과하면 본문·메모, 아니면 위반 목록.
function parseTextOutput(
  text: string,
): { ok: true; markdown: string; notes: string[] } | { ok: false; violations: OutputViolation[] } {
  const parsed = toDocumentTextOutput(text).result;
  if (!parsed.success) {
    return {
      ok: false,
      violations: parsed.error.issues.map((issue): OutputViolation => ({
        code: 'schema',
        path: issue.path.join('.'),
        message:
          issue.path[0] === 'markdown'
            ? '문서 본문이 비어 있거나 200,000자를 넘습니다.'
            : '<<<NOTES>>> 메모는 5줄 이하로 쓰세요.',
      })),
    };
  }
  const { markdown, notes } = parsed.data;
  const violations: OutputViolation[] = [];
  if (markdown.trim() === '') {
    violations.push({ code: 'domain', message: '문서 본문이 비어 있습니다.' });
  }
  const noteChars = notes.reduce((sum, note) => sum + Array.from(note).length, 0);
  if (noteChars > NOTES_MAX_TOTAL_CHARS) {
    violations.push({
      code: 'domain',
      path: 'notes',
      message: `<<<NOTES>>> 메모가 ${String(noteChars)}자입니다. 합계 300자 이하로 쓰세요.`,
    });
  }
  return violations.length > 0 ? { ok: false, violations } : { ok: true, markdown, notes };
}

const toViolations = (warnings: { section?: string; message: string }[]): OutputViolation[] =>
  warnings.map((w) => ({
    code: 'domain',
    ...(w.section === undefined ? {} : { path: w.section }),
    message: w.message,
  }));

// 09 1.2 출력 검증: 텍스트 스키마 → NOTES 300자 → 구조 검사 section_missing·format_invalid(03 FR-110-5).
export const documentOutputParser =
  (source: DocumentGenerationSource): OutputParser<{ markdown: string; notes: string[] }> =>
  (result) => {
    const parsed = parseTextOutput(result.text);
    if (!parsed.ok) return err(parsed.violations);
    const { markdown, notes } = parsed;
    const structural = validateDocumentStructure(source.docType, markdown, {
      totalEpisodes: source.project.totalEpisodes,
      forbiddenElements: source.project.forbiddenElements,
      approvedForeshadowingIds: null,
    }).filter((w) => w.code === 'section_missing' || w.code === 'format_invalid');
    return structural.length > 0 ? err(toViolations(structural)) : ok({ markdown, notes });
  };

// 09 7.2.3-4 ⑤ 분할 출력 검증: 텍스트 스키마 → NOTES → H2 금지·범위 번호·항목 형식·④ 떡밥 ID. 위반이면 그 분할만 재요청.
export const outlinePartParser =
  (
    source: DocumentGenerationSource,
    range: EpisodeRange,
    approvedForeshadowingIds: readonly string[] | null,
  ): OutputParser<{ markdown: string; notes: string[] }> =>
  (result) => {
    const parsed = parseTextOutput(result.text);
    if (!parsed.ok) return err(parsed.violations);
    const warnings = checkOutlinePart(parsed.markdown, range, {
      forbiddenElements: source.project.forbiddenElements,
      approvedForeshadowingIds,
    });
    return warnings.length > 0
      ? err(toViolations(warnings))
      : ok({ markdown: parsed.markdown, notes: parsed.notes });
  };

// 09 5.8 J1 최종 실패 코드
export function classifyGenerationError(error: unknown): JobFailure | null {
  if (error instanceof ContextTooLargeError) {
    return { status: 'failed', error: failureOf('CONTEXT_TOO_LARGE') };
  }
  if (error instanceof ExternalError) {
    if (error.reason === 'llm_output_invalid') {
      return { status: 'failed', error: failureOf('OUTPUT_SCHEMA_INVALID') };
    }
    if (error.reason === 'refused') {
      return { status: 'failed', error: failureOf('LLM_REFUSED') };
    }
    return { status: 'failed', error: failureOf('LLM_UNAVAILABLE') };
  }
  return null;
}

export function createDocumentGenerationHandler(deps: DocumentGenerationHandlerDeps): JobHandler {
  const { db, clock, publish, llm, routingEnv, maxInputTokens, checkSettings } = deps;
  const route = resolveRoute('document_generation', routingEnv);

  return (ctx) => {
    const usage = new UsageAccumulator({ logger: ctx.logger });
    let llmCalls = 0;
    return runJob<'document_generation', GenerationOutput>(
      ctx,
      {
        type: 'document_generation',
        timeoutSec: () => JOB_TIMEOUT_SEC.document_generation,
        execute: async ({ row, payload, signal, checkpoint, reportProgress, setDeadline }) => {
          await reportProgress({ stage: 'preparing', percent: 0 });
          const source = await loadDocumentGenerationSource(
            db,
            row.ownerId,
            row.projectId,
            payload,
          );
          if (source === null) throw new Error(`[J1] 생성 원천 없음: ${row.id}`);
          if (payload.planRevision !== null) {
            throw new Error('[J1] ④⑤ 남은 구간 재구성은 아직 지원하지 않음(T-504)');
          }
          const startedAt = row.startedAt?.getTime() ?? clock.now();
          const clientFor = (timeoutSec: number) =>
            withRetry(llm, {
              clock,
              logger: ctx.logger,
              env: routingEnv,
              deadlineAt: startedAt + timeoutSec * 1000,
              ...(deps.random === undefined ? {} : { random: deps.random }),
            });
          const onResult = (result: Parameters<UsageAccumulator['record']>[1]) => {
            llmCalls += 1;
            usage.record('document_generation', result, { promptVersion: PROMPT_VERSION });
          };
          const expected = expectedDocumentChars(source);
          const generatingPercent = (outputChars: number) =>
            10 + Math.floor(75 * Math.min(1, outputChars / expected));
          // 지시문 입력 필터(06 FR-411, 09 1.2). L2 최종 실패면 생성은 계속하고 l2_failed로 남긴다.
          let inputFilterResult: InputFilterResult | null = null;
          const inputFilterStage = async (client: LlmClient) => {
            await reportProgress({ stage: 'input_filter', percent: 5 });
            inputFilterResult = await runInstructionFilter(client, source, payload, {
              db,
              ownerId: row.ownerId,
              projectId: row.projectId,
              jobId: row.id,
              signal,
              now: () => new Date(clock.now()),
              logger: ctx.logger,
              onResult: (result) => {
                llmCalls += 1;
                usage.record('input_filter', result, { promptVersion: PROMPT_VERSION });
              },
            });
            await checkpoint();
            await reportProgress({ stage: 'generating', percent: 10, outputChars: 0 });
          };
          const request = (parts: DocumentPromptParts, maxTokens: number, doneChars: number) => ({
            task: 'document_generation' as const,
            system: parts.system,
            messages: parts.messages,
            maxTokens,
            signal,
            onProgress: ({ outputChars }: { outputChars: number }) => {
              const total = doneChars + outputChars;
              void reportProgress({
                stage: 'generating',
                percent: generatingPercent(total),
                outputChars: total,
              });
            },
            meta: {
              jobId: row.id,
              attempt: 1,
              purpose: 'initial' as const,
              promptVersion: PROMPT_VERSION,
            },
          });

          let markdown: string;
          let notes: string[];
          let model: string;
          if (isSingleCallDocument(source.docType)) {
            const client = clientFor(JOB_TIMEOUT_SEC.document_generation);
            const parts = buildDocumentContext(source, payload, { cacheTtl: route.cacheTtl });
            await measureDocumentContext(client, parts, { maxInputTokens, signal });
            await checkpoint();
            await inputFilterStage(client);
            const generated = await generateValidated(
              client,
              request(parts, DOCUMENT_MAX_OUTPUT_TOKENS, 0),
              documentOutputParser(source),
              { logger: ctx.logger, onResult },
            );
            ({ markdown, notes } = generated.value);
            model = generated.result.model;
          } else {
            // 09 7.2.3 ⑤ 분할 생성: 범위 계산 → 가변 마감 → 범위마다 순차 호출(연결용 앞 항목) → 병합.
            const arc = source.dependencies.find((dep) => dep.docType === 'arc_structure');
            const plan = outlineArcPlanOf(arc?.content ?? '');
            const ranges = planOutlineSplits(plan.arcs, source.project.totalEpisodes);
            const timeoutSec = episodeOutlineTimeoutSec(ranges.length);
            setDeadline(timeoutSec);
            const client = clientFor(timeoutSec);
            const approvedIds = plan.foreshadowing?.map((f) => f.id) ?? null;
            const contextOf = (range: EpisodeRange, prevItems: string | null) =>
              buildOutlineSplitContext(
                source,
                payload,
                { range, prevItems, plan },
                { cacheTtl: route.cacheTtl },
              );
            // 입력 상한은 첫 분할로 준비 단계에서 먼저 재고, 이후 분할은 호출 직전에 잰다(09 7.1-7).
            const [firstRange] = ranges;
            if (firstRange === undefined) throw new Error('[J1] ⑤ 분할 범위가 비어 있음');
            const first = contextOf(firstRange, null);
            await measureDocumentContext(client, first, { maxInputTokens, signal });
            await checkpoint();
            await inputFilterStage(client);

            const parts: string[] = [];
            const partNotes: string[] = [];
            let prevItems: string | null = null;
            let doneChars = 0;
            model = '';
            for (const [index, range] of ranges.entries()) {
              const context = index === 0 ? first : contextOf(range, prevItems);
              if (index > 0) {
                await measureDocumentContext(client, context, { maxInputTokens, signal });
              }
              const generated = await generateValidated(
                client,
                request(context, OUTLINE_MAX_OUTPUT_TOKENS, doneChars),
                outlinePartParser(source, range, approvedIds),
                { logger: ctx.logger, onResult },
              );
              await checkpoint();
              parts.push(generated.value.markdown);
              partNotes.push(...generated.value.notes);
              doneChars += Array.from(generated.value.markdown).length;
              prevItems = lastOutlineItems(
                generated.value.markdown,
                OUTLINE_PREV_ITEMS,
                OUTLINE_PREV_MAX_CHARS,
              );
              // 분할마다 응답 모델이 다르면(대체 모델) 마지막 분할 값을 버전 model로 쓴다(D-728).
              model = generated.result.model;
            }
            markdown = mergeOutlineParts(parts);
            notes = partNotes;
          }
          await checkpoint();

          await reportProgress({ stage: 'validating', percent: 90 });
          await checkpoint();
          await reportProgress({ stage: 'saving', percent: 95 });
          return {
            payload,
            markdown,
            notes: notes.slice(0, 5),
            model,
            genreTemplateVersion: getGenreTemplate(source.project.genreTemplate).version,
            inputFilterResult,
          };
        },
        save: async (tx, row, out, now) => {
          const saved = await saveDocumentGenerationResult(tx, {
            ownerId: row.ownerId,
            jobId: row.id,
            payload: out.payload,
            markdown: out.markdown,
            model: out.model,
            inputFilterResult: out.inputFilterResult,
            checkSettings,
            now,
          });
          if (saved.kind === 'target_changed') return saved;
          const warning = saved.warning === null ? {} : { warning: saved.warning };
          return {
            kind: 'saved',
            result: {
              versionId: saved.versionId,
              ...warning,
              genreTemplateVersion: out.genreTemplateVersion,
              promptVersion: PROMPT_VERSION,
              notes: out.notes,
            },
            published: { versionId: saved.versionId, ...warning },
            entity: saved.entity,
            followUps: saved.followUps,
          };
        },
        recover: (tx, row) =>
          onDocumentGenerationFailed(tx, { ownerId: row.ownerId, documentId: row.targetId }),
        classifyError: classifyGenerationError,
        usage: () => (llmCalls === 0 ? null : usage.toJobUsage()),
      },
      {
        db,
        clock,
        publish,
        ...(deps.queue === undefined ? {} : { queue: deps.queue }),
        ...(deps.cancelPollMs === undefined ? {} : { cancelPollMs: deps.cancelPollMs }),
      },
    );
  };
}

export const createDefaultDocumentGenerationHandler = (): JobHandler =>
  createDocumentGenerationHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    llm: createLlmClient({ env }),
    routingEnv: env,
    maxInputTokens: env.DOCUMENT_CONTEXT_MAX_INPUT_TOKENS,
    checkSettings: {
      properNounMaxSearch: env.COPYRIGHT_PROPER_NOUN_MAX_SEARCH,
      searchCacheDays: env.COPYRIGHT_SEARCH_CACHE_DAYS,
    },
  });
