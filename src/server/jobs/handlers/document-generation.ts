import 'server-only';

// J1 `document_generation` 핸들러(09 1.2, 03 FR-121~123). preparing(맥락 조립·토큰 측정, 09 7.2) → input_filter
// → generating(LLM 1회 + 출력 검증 재요청 2회) → validating → saving(새 AI 버전 + TD-02/TD-03, J5 등록).
// 실패·취소는 TD-04(문서 상태·현재 버전 불변). ⑤ 분할 생성은 T-206 B가 붙인다.
import { type Db, getDb } from '@/db/client';
import type { InputFilterResult } from '@/db/schema/json-types';
import { err, ok } from '@/lib/result';
import { env } from '@/server/config/env';
import {
  type CheckSearchSettings,
  type DocumentGenerationPayload,
  type DocumentGenerationSource,
  loadDocumentGenerationSource,
  onDocumentGenerationFailed,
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
  ContextTooLargeError,
  DOCUMENT_MAX_OUTPUT_TOKENS,
  expectedDocumentChars,
  isSingleCallDocument,
  measureDocumentContext,
} from '../context/document-context';
import { JOB_TIMEOUT_SEC } from '../queue-config';
import type { QueuePort } from '../queue-port';
import type { JobHandler } from '../registry';
import type { PublishJobEvent } from '../service';
import { failureOf, type JobFailure, runJob } from './run-job';

// 10 1.4.1 NOTES 합계 상한
export const NOTES_MAX_TOTAL_CHARS = 300;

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

// 09 1.2 출력 검증: 텍스트 스키마 → NOTES 300자 → 구조 검사 section_missing·format_invalid(03 FR-110-5).
export const documentOutputParser =
  (source: DocumentGenerationSource): OutputParser<{ markdown: string; notes: string[] }> =>
  (result) => {
    const parsed = toDocumentTextOutput(result.text).result;
    if (!parsed.success) {
      return err(
        parsed.error.issues.map((issue): OutputViolation => ({
          code: 'schema',
          path: issue.path.join('.'),
          message:
            issue.path[0] === 'markdown'
              ? '문서 본문이 비어 있거나 200,000자를 넘습니다.'
              : '<<<NOTES>>> 메모는 5줄 이하로 쓰세요.',
        })),
      );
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
    const structural = validateDocumentStructure(source.docType, markdown, {
      totalEpisodes: source.project.totalEpisodes,
      forbiddenElements: source.project.forbiddenElements,
      approvedForeshadowingIds: null,
    }).filter((w) => w.code === 'section_missing' || w.code === 'format_invalid');
    for (const warning of structural) {
      violations.push({ code: 'domain', path: warning.section, message: warning.message });
    }
    return violations.length > 0 ? err(violations) : ok({ markdown, notes });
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
        execute: async ({ row, payload, signal, checkpoint, reportProgress }) => {
          await reportProgress({ stage: 'preparing', percent: 0 });
          const source = await loadDocumentGenerationSource(
            db,
            row.ownerId,
            row.projectId,
            payload,
          );
          if (source === null) throw new Error(`[J1] 생성 원천 없음: ${row.id}`);
          if (!isSingleCallDocument(source.docType) || payload.planRevision !== null) {
            throw new Error('[J1] ⑤ 분할 생성·재구성은 아직 지원하지 않음(T-206 B·T-504)');
          }
          const client = withRetry(llm, {
            clock,
            logger: ctx.logger,
            env: routingEnv,
            deadlineAt:
              (row.startedAt?.getTime() ?? clock.now()) +
              JOB_TIMEOUT_SEC.document_generation * 1000,
            ...(deps.random === undefined ? {} : { random: deps.random }),
          });
          const parts = buildDocumentContext(source, payload, { cacheTtl: route.cacheTtl });
          await measureDocumentContext(client, parts, { maxInputTokens, signal });
          await checkpoint();

          // 지시문 입력 필터(06 FR-411)는 T-301이 붙인다. 그 전까지 결과는 null이다(D-727).
          await reportProgress({ stage: 'input_filter', percent: 5 });
          await checkpoint();

          await reportProgress({ stage: 'generating', percent: 10, outputChars: 0 });
          const expected = expectedDocumentChars(source);
          const generated = await generateValidated(
            client,
            {
              task: 'document_generation',
              system: parts.system,
              messages: parts.messages,
              maxTokens: DOCUMENT_MAX_OUTPUT_TOKENS,
              signal,
              onProgress: ({ outputChars }) => {
                void reportProgress({
                  stage: 'generating',
                  percent: 10 + Math.floor(75 * Math.min(1, outputChars / expected)),
                  outputChars,
                });
              },
              meta: {
                jobId: row.id,
                attempt: 1,
                purpose: 'initial',
                promptVersion: PROMPT_VERSION,
              },
            },
            documentOutputParser(source),
            {
              logger: ctx.logger,
              onResult: (result) => {
                llmCalls += 1;
                usage.record('document_generation', result, { promptVersion: PROMPT_VERSION });
              },
            },
          );
          await checkpoint();

          await reportProgress({ stage: 'validating', percent: 90 });
          await checkpoint();
          await reportProgress({ stage: 'saving', percent: 95 });
          return {
            payload,
            markdown: generated.value.markdown,
            notes: generated.value.notes.slice(0, 5),
            model: generated.result.model,
            genreTemplateVersion: getGenreTemplate(source.project.genreTemplate).version,
            inputFilterResult: null,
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
