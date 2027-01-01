import 'server-only';

// J5 `copyright_check` 핸들러(09 1.6, 06 FR-402·FR-460·FR-470). preparing(CopyrightTarget 조립) → checking(항목 실행)
// → aggregating(보고서 조립) → saving(보고서 INSERT + TD-08/TD-09). 항목 하나라도 실패하면 보고서 없이
// CHECK_INCOMPLETE로 끝나고 TD-10으로 check_entry에 돌아간다(GWT-402-*). 회차 대상(TE-11~13 합류)은 T-403이 붙인다.
import { uuidv7 } from 'uuidv7';

import { type Db, getDb } from '@/db/client';
import type { CopyrightEngine, CorpusSnapshot } from '@/db/schema/json-types';
import { DISCLAIMER_VERSION } from '@/lib/copyright/disclaimer';
import { charCount } from '@/lib/text';
import { env } from '@/server/config/env';
import {
  buildReport,
  type CopyrightItemRegistry,
  createCopyrightItemRegistry,
  createFakeCopyrightItems,
  type ItemOutcome,
  type ReportDraft,
  runCopyrightItems,
} from '@/server/domain/copyright';
import {
  buildDocumentCheckTarget,
  COPYRIGHT_SPLIT_CHARS,
  onDocumentCheckFailed,
  saveDocumentCheckResult,
} from '@/server/domain/document';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { APP_VERSION } from '@/server/infra/version';
import { type Clock, systemClock } from '@/server/lib/clock';

import { DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC } from '../queue-config';
import type { JobHandler } from '../registry';
import type { PublishJobEvent, RecoveredRef } from '../service';
import { runJob } from './run-job';

// 09 5.3 문서 J5 마감. 분할 수는 글자 수 / 분할 단위로 어림한다(H2 경계 분할은 T-304 이후, D-722): min(1,800, 600 + 120 × (분할 묶음 수 − 1))초
export const documentCheckTimeoutSec = (chars: number, splitChars = COPYRIGHT_SPLIT_CHARS) =>
  Math.min(
    DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC,
    600 + 120 * (Math.max(1, Math.ceil(chars / splitChars)) - 1),
  );

// 보고서 engine 중 항목 실행과 무관한 값(06 FR-470). 항목 모델·프롬프트 버전은 실행 결과로 채운다.
export type EngineBase = Omit<CopyrightEngine, 'models' | 'promptVersions'>;

export interface CopyrightCheckHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  registry: CopyrightItemRegistry;
  engineBase: EngineBase;
  cancelPollMs?: number;
}

// 텍스트 유사도 코퍼스 규모는 텍스트 유사도 항목(T-305)이 채운다. 그 전까지는 빈 코퍼스다(D-722).
const EMPTY_CORPUS: CorpusSnapshot = {
  documents: 0,
  episodes: 0,
  shingleRows: 0,
  indexedUntil: null,
};

const engineOf = (
  base: EngineBase,
  genreTemplateVersion: string,
  outcomes: readonly ItemOutcome[],
): CopyrightEngine => ({
  ...base,
  models: outcomes.flatMap((outcome) =>
    outcome.applicable && outcome.status === 'completed' && outcome.output.model !== null
      ? [
          {
            itemCode: outcome.itemCode,
            model: outcome.output.model,
            calls: 1,
            inputTokens: 0,
            outputTokens: 0,
          },
        ]
      : [],
  ),
  promptVersions: { genreTemplate: genreTemplateVersion },
});

interface CheckOutput {
  documentId: string;
  versionId: string;
  draft: ReportDraft;
}

export function createCopyrightCheckHandler(deps: CopyrightCheckHandlerDeps): JobHandler {
  const { db, clock, publish, registry, engineBase, cancelPollMs } = deps;
  return (ctx) =>
    runJob<'copyright_check', CheckOutput>(
      ctx,
      {
        type: 'copyright_check',
        timeoutSec: () => documentCheckTimeoutSec(0),
        execute: async ({ row, payload, signal, now, checkpoint, reportProgress, setDeadline }) => {
          if (payload.target.targetType !== 'document') {
            throw new Error('[J5] 회차 대상 검사는 아직 지원하지 않음(T-403)');
          }
          await reportProgress({ stage: 'preparing', percent: 0 });
          const target = await buildDocumentCheckTarget(db, row.ownerId, row.projectId, payload);
          if (target === null) throw new Error(`[J5] 검사 대상 버전 없음: ${row.id}`);
          setDeadline(
            documentCheckTimeoutSec(charCount(target.text), payload.settingsSnapshot.splitChars),
          );
          await checkpoint();

          const checkStartedAt = now();
          await reportProgress({ stage: 'checking', percent: 0 });
          const outcomes = await runCopyrightItems(target, {
            registry,
            signal,
            now,
            onItemStart: ({ item, done, total }) =>
              reportProgress({
                stage: 'checking',
                percent: total === 0 ? 100 : Math.floor((100 * done) / total),
                done,
                total,
                item,
              }),
          });
          await checkpoint();

          await reportProgress({ stage: 'aggregating', percent: null });
          const draft = buildReport({
            id: uuidv7(),
            target,
            items: outcomes,
            newFindingId: uuidv7,
            checkStartedAt,
            checkCompletedAt: now(),
            engine: engineOf(engineBase, target.genreTemplateVersion, outcomes),
            corpusSnapshot: EMPTY_CORPUS,
            jobId: row.id,
            disclaimerVersion: DISCLAIMER_VERSION,
          });
          await reportProgress({ stage: 'saving', percent: null });
          return { documentId: target.targetId, versionId: target.versionId, draft };
        },
        save: async (tx, row, out, now) => {
          const saved = await saveDocumentCheckResult(tx, {
            ownerId: row.ownerId,
            documentId: out.documentId,
            versionId: out.versionId,
            draft: out.draft,
            now,
          });
          if (saved.kind === 'target_changed') return saved;
          const reportId = saved.stored.report.id;
          return {
            kind: 'saved',
            result: { reportId, verdict: saved.verdict, notes: [] },
            published: { reportId, verdict: saved.verdict },
            entity: saved.entity,
          };
        },
        recover: async (tx, row, canceled, now): Promise<RecoveredRef | null> => {
          if (row.targetType !== 'document') return null;
          return onDocumentCheckFailed(tx, {
            ownerId: row.ownerId,
            documentId: row.targetId,
            canceled,
            now,
          });
        },
      },
      { db, clock, publish, cancelPollMs },
    );
}

// 운영 기본값. 검사 항목 6종이 들어오기 전까지 레지스트리는 임시 항목(FakeCopyrightItem)이다(D-187, T-307이 교체).
export const defaultEngineBase = (): EngineBase => ({
  appVersion: APP_VERSION,
  webSearch: { provider: env.WEB_SEARCH_PROVIDER, toolVersion: 'web_search_20260209' },
  embedding: { provider: env.EMBEDDING_PROVIDER, model: env.EMBEDDING_MODEL },
  lexiconVersion: 'none',
  normalizerVersion: 'none',
});

export const createDefaultCopyrightCheckHandler = (): JobHandler =>
  createCopyrightCheckHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    registry: createCopyrightItemRegistry(createFakeCopyrightItems()),
    engineBase: defaultEngineBase(),
  });
