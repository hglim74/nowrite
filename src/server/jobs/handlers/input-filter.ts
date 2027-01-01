import 'server-only';

// J7 `input_filter` 핸들러(09 1.8, 06 FR-411). checking(설정 리비전 입력 4필드 L1 + L2 P-IF) → saving(project_input
// 보고서 1행, input_filter만 applicable). 실패해도 프로젝트 상태는 그대로다(D-56). 보고서 없이 작업만 failed로 끝나고
// 보드가 "입력 검사 다시 실행"을 보인다(CF-IF-05).
import { uuidv7 } from 'uuidv7';

import { type Db, getDb } from '@/db/client';
import { DISCLAIMER_VERSION } from '@/lib/copyright/disclaimer';
import { env } from '@/server/config/env';
import {
  buildInputFilterResult,
  buildProjectInputTarget,
  buildReport,
  insertCopyrightReport,
  loadProjectInputSource,
  projectInputOutcomes,
} from '@/server/domain/copyright';
import {
  type CheckSearchSettings,
  COPYRIGHT_SELF_SIMILARITY_MIN,
  COPYRIGHT_SPLIT_CHARS,
} from '@/server/domain/document';
import { ExternalError } from '@/server/errors';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { type Clock, systemClock } from '@/server/lib/clock';
import { createLlmClient, PROMPT_VERSION, UsageAccumulator, withRetry } from '@/server/llm';
import type { LlmClient } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';

import { JOB_TIMEOUT_SEC } from '../queue-config';
import type { JobHandler } from '../registry';
import type { PublishJobEvent } from '../service';
import { type EngineBase, defaultEngineBase } from './copyright-check';
import { checkInputFilter } from './input-filter-check';
import { failureOf, type JobFailure, runJob } from './run-job';

export interface InputFilterHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  // 1회 호출 클라이언트. 재시도(withRetry)는 작업 마감을 넣어 핸들러가 감싼다(09 5.1).
  llm: LlmClient;
  routingEnv: RoutingEnv;
  checkSettings: CheckSearchSettings;
  engineBase: EngineBase;
  cancelPollMs?: number;
  // 재시도 지터 난수(테스트는 () => 0.5)
  random?: () => number;
}

// 09 5.8: L2 최종 실패는 LLM 작업 공통 코드로 끝낸다(출력 검증 2회 재요청 실패 포함).
export function classifyInputFilterError(error: unknown): JobFailure | null {
  if (!(error instanceof ExternalError)) return null;
  if (error.reason === 'refused') return { status: 'failed', error: failureOf('LLM_REFUSED') };
  if (error.reason === 'llm_output_invalid') {
    return { status: 'failed', error: failureOf('OUTPUT_SCHEMA_INVALID') };
  }
  return { status: 'failed', error: failureOf('LLM_UNAVAILABLE') };
}

type Draft = ReturnType<typeof buildReport>;

export function createInputFilterHandler(deps: InputFilterHandlerDeps): JobHandler {
  const { db, clock, publish, llm, routingEnv, checkSettings, engineBase } = deps;
  return (ctx) => {
    const usage = new UsageAccumulator({ logger: ctx.logger });
    let llmCalls = 0;
    return runJob<'input_filter', { projectId: string; draft: Draft }>(
      ctx,
      {
        type: 'input_filter',
        timeoutSec: () => JOB_TIMEOUT_SEC.input_filter,
        execute: async ({ row, payload, signal, now, checkpoint, reportProgress }) => {
          await reportProgress({ stage: 'checking', percent: 0 });
          const source = await loadProjectInputSource(
            db,
            row.ownerId,
            payload.projectId,
            payload.settingsRevisionId,
          );
          if (source === null) throw new Error(`[J7] 설정 리비전 없음: ${row.id}`);
          const startedAt = now();
          const client = withRetry(llm, {
            clock,
            logger: ctx.logger,
            env: routingEnv,
            deadlineAt:
              (row.startedAt?.getTime() ?? clock.now()) + JOB_TIMEOUT_SEC.input_filter * 1000,
            ...(deps.random === undefined ? {} : { random: deps.random }),
          });
          const checked = await checkInputFilter(source.inputs, {
            client,
            signal,
            jobId: row.id,
            logger: ctx.logger,
            onResult: (result) => {
              llmCalls += 1;
              usage.record('input_filter', result, { promptVersion: PROMPT_VERSION });
            },
          });
          await checkpoint();

          await reportProgress({ stage: 'saving', percent: null });
          const completedAt = now();
          const result = buildInputFilterResult({
            findings: checked.findings,
            status: 'completed',
            model: checked.model,
            checkedAt: completedAt,
            origin: 'project_input',
            promptVersion: PROMPT_VERSION,
          });
          const genreTemplateVersion = `${source.genreTemplate}@1`;
          const target = buildProjectInputTarget(row.ownerId, source, result, {
            genreTemplateVersion,
            settingsSnapshot: {
              textWarnChars: source.textWarnChars,
              textBlockChars: source.textBlockChars,
              properNounMaxSearch: checkSettings.properNounMaxSearch,
              searchCacheDays: checkSettings.searchCacheDays,
              selfSimilarityMin: COPYRIGHT_SELF_SIMILARITY_MIN,
              llmChunkChars: COPYRIGHT_SPLIT_CHARS,
            },
          });
          const draft = buildReport({
            id: uuidv7(),
            target,
            items: projectInputOutcomes(source, result, startedAt, completedAt),
            newFindingId: uuidv7,
            checkStartedAt: startedAt,
            checkCompletedAt: completedAt,
            engine: {
              ...engineBase,
              models:
                checked.model === null
                  ? []
                  : [
                      {
                        itemCode: 'input_filter',
                        model: checked.model,
                        calls: llmCalls,
                        inputTokens: 0,
                        outputTokens: 0,
                      },
                    ],
              promptVersions: { genreTemplate: genreTemplateVersion, input_filter: PROMPT_VERSION },
            },
            corpusSnapshot: { documents: 0, episodes: 0, shingleRows: 0, indexedUntil: null },
            jobId: row.id,
            disclaimerVersion: DISCLAIMER_VERSION,
          });
          return { projectId: source.projectId, draft };
        },
        // 입력이 그 사이 바뀌어도 이 리비전의 보고서로 남긴다(새 리비전은 새 J7이 검사한다, 07 5.4).
        save: async (tx, _row, out, now) => {
          const stored = await insertCopyrightReport(tx, out.draft, now);
          const { id: reportId, verdict } = stored.report;
          return {
            kind: 'saved',
            result: { reportId, verdict, promptVersion: PROMPT_VERSION, notes: [] },
            published: { reportId, verdict },
            entity: { entityType: 'project', entityId: out.projectId },
          };
        },
        // D-56: 상태 변화 없음
        recover: () => Promise.resolve(null),
        classifyError: classifyInputFilterError,
        usage: () => (llmCalls === 0 ? null : usage.toJobUsage()),
      },
      {
        db,
        clock,
        publish,
        ...(deps.cancelPollMs === undefined ? {} : { cancelPollMs: deps.cancelPollMs }),
      },
    );
  };
}

export const createDefaultInputFilterHandler = (): JobHandler =>
  createInputFilterHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    llm: createLlmClient({ env }),
    routingEnv: env,
    checkSettings: {
      properNounMaxSearch: env.COPYRIGHT_PROPER_NOUN_MAX_SEARCH,
      searchCacheDays: env.COPYRIGHT_SEARCH_CACHE_DAYS,
    },
    engineBase: defaultEngineBase(),
  });
