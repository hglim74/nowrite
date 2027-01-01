import 'server-only';

// J10 `text_index` 핸들러(09 1.11, 06 FR-440, D-84·D-99). 승인본·확정본 정규화 → 20자 shingle xxHash64 →
// 그 소스의 `text_index_sources`·`text_shingles` 교체(한 트랜잭션). 대체된 버전은 저장 없이 succeeded(skipped).
// 실패해도 대상 상태는 바뀌지 않는다. 같은 소스 색인끼리는 J11과 같은 advisory lock으로 직렬화한다(09 4장 C9).
import { getDb, type Db } from '@/db/client';
import type { TextSourceType } from '@/db/schema/enums';
import { buildTextShingles, replaceTextIndex, type Shingle } from '@/server/domain/copyright';
import {
  isApprovedDocumentVersion,
  loadDocumentTextSource,
  lockIndexSource,
} from '@/server/domain/document';
import { loadEpisodeTextSource } from '@/server/domain/episode';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { type Clock, systemClock } from '@/server/lib/clock';

import { JOB_TIMEOUT_SEC } from '../queue-config';
import type { JobHandler } from '../registry';
import type { PublishJobEvent } from '../service';
import { type JobSaveOutcome, runJob } from './run-job';

export interface TextIndexHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  cancelPollMs?: number;
}

type IndexOutput =
  | { kind: 'superseded' }
  | {
      kind: 'indexed';
      projectId: string;
      sourceType: TextSourceType;
      sourceId: string;
      versionId: string;
      shingles: Shingle[];
    };

const skipped = (): JobSaveOutcome => ({
  kind: 'saved',
  result: { skipped: 'superseded', notes: [] },
  published: { skipped: 'superseded' },
  entity: null,
});

export function createTextIndexHandler(deps: TextIndexHandlerDeps): JobHandler {
  const { db, clock, publish, cancelPollMs } = deps;
  return (ctx) =>
    runJob<'text_index', IndexOutput>(
      ctx,
      {
        type: 'text_index',
        timeoutSec: () => JOB_TIMEOUT_SEC.text_index,
        execute: async ({ row, payload, reportProgress }) => {
          await reportProgress({ stage: 'indexing', percent: 0 });
          const source =
            payload.sourceType === 'document'
              ? await loadDocumentTextSource(db, row.ownerId, payload).then(
                  (doc) => doc && { ...doc, text: doc.content },
                )
              : await loadEpisodeTextSource(db, row.ownerId, payload).then(
                  (episode) => episode && { ...episode, text: episode.body },
                );
          if (source === null) throw new Error(`[J10] 색인 대상 버전 없음: ${row.id}`);
          if (source.superseded) return { kind: 'superseded' };
          return {
            kind: 'indexed',
            projectId: source.projectId,
            sourceType: payload.sourceType,
            sourceId: payload.sourceId,
            versionId: payload.versionId,
            shingles: buildTextShingles(source.text, payload.sourceType),
          };
        },
        save: async (tx, row, out, now) => {
          if (out.kind === 'superseded') return skipped();
          await lockIndexSource(tx, out.sourceId);
          if (
            out.sourceType === 'document' &&
            !(await isApprovedDocumentVersion(tx, row.ownerId, out.sourceId, out.versionId))
          ) {
            return skipped();
          }
          const { shingleCount } = await replaceTextIndex(tx, {
            ownerId: row.ownerId,
            projectId: out.projectId,
            sourceType: out.sourceType,
            sourceId: out.sourceId,
            versionId: out.versionId,
            shingles: out.shingles,
            now,
          });
          return { kind: 'saved', result: { indexedRows: shingleCount, notes: [] }, entity: null };
        },
        // 09 1.11 실패 시 상태 변화 없음
        recover: () => Promise.resolve(null),
      },
      { db, clock, publish, ...(cancelPollMs === undefined ? {} : { cancelPollMs }) },
    );
}

export const createDefaultTextIndexHandler = (): JobHandler =>
  createTextIndexHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
  });
