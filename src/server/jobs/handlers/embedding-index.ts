import 'server-only';

// J11 `embedding_index` 핸들러(09 1.11, 07 5.7, D-100). 승인본 청크 분할(600자) → 32개 단위 배치 임베딩
// (배치당 30초, 일시 오류 2회 재시도) → 그 문서의 청크 교체. 대체된 버전은 저장 없이 succeeded(skipped).
// 실패해도 문서 상태는 바뀌지 않는다. 회차 소스(episode_chunks, TE-17)는 회차 확정 작업이 붙인다.
import { getDb, type Db } from '@/db/client';
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_BATCH_TIMEOUT_MS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MAX_RETRIES,
  type EmbeddingProvider,
} from '@/server/adapters/embedding';
import {
  type DocumentIndexSource,
  type EmbeddedChunk,
  loadDocumentIndexSource,
  replaceDocumentChunks,
} from '@/server/domain/document';
import { RetryableExternalError } from '@/server/errors';
import { createProjectEventPublisher } from '@/server/events/publisher';
import type { Logger } from '@/server/infra/logger';
import { type Clock, systemClock } from '@/server/lib/clock';
import { retryTransient } from '@/server/llm/retry';

import { JOB_TIMEOUT_SEC } from '../queue-config';
import type { JobHandler } from '../registry';
import type { PublishJobEvent } from '../service';
import { runJob } from './run-job';

export interface EmbeddingIndexHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  embedding: EmbeddingProvider;
  cancelPollMs?: number;
  // 재시도 지터 난수(테스트 고정값)
  random?: () => number;
}

type IndexOutput =
  | { kind: 'superseded' }
  | { kind: 'embedded'; source: DocumentIndexSource; chunks: EmbeddedChunk[] };

// 배치 1개. 배치 타임아웃은 일시 오류로 바꿔 재시도 대상으로 둔다(09 5.1 "호출 타임아웃").
async function embedBatch(
  embedding: EmbeddingProvider,
  texts: string[],
  signal: AbortSignal,
): Promise<number[][]> {
  const timeout = AbortSignal.timeout(EMBEDDING_BATCH_TIMEOUT_MS);
  try {
    return await embedding.embed(texts, 'passage', AbortSignal.any([signal, timeout]));
  } catch (error) {
    if (timeout.aborted && !signal.aborted) {
      throw new RetryableExternalError('timeout', { original: error });
    }
    throw error;
  }
}

export function createEmbeddingIndexHandler(deps: EmbeddingIndexHandlerDeps): JobHandler {
  const { db, clock, publish, embedding, cancelPollMs, random } = deps;
  return (ctx) => {
    const logger: Logger = ctx.logger;
    return runJob<'embedding_index', IndexOutput>(
      ctx,
      {
        type: 'embedding_index',
        timeoutSec: () => JOB_TIMEOUT_SEC.embedding_index,
        execute: async ({ row, payload, signal, reportProgress }) => {
          if (payload.sourceType !== 'document') {
            throw new Error('[J11] 회차 소스 색인은 아직 지원하지 않음(TE-17)');
          }
          await reportProgress({ stage: 'indexing', percent: 0 });
          const source = await loadDocumentIndexSource(db, row.ownerId, payload);
          if (source === null) throw new Error(`[J11] 색인 대상 버전 없음: ${row.id}`);
          if (source.superseded) return { kind: 'superseded' };

          const chunks: EmbeddedChunk[] = [];
          const total = source.chunks.length;
          for (let start = 0; start < total; start += EMBEDDING_BATCH_SIZE) {
            const batch = source.chunks.slice(start, start + EMBEDDING_BATCH_SIZE);
            const vectors = await retryTransient(
              () =>
                embedBatch(
                  embedding,
                  batch.map((chunk) => chunk.content),
                  signal,
                ),
              {
                clock,
                logger,
                signal,
                maxRetries: EMBEDDING_MAX_RETRIES,
                event: 'embedding.retry',
                logContext: { jobId: row.id, provider: embedding.name, model: embedding.model },
                ...(random === undefined ? {} : { random }),
              },
            );
            batch.forEach((chunk, i) => {
              const vector = vectors[i];
              if (vector?.length !== EMBEDDING_DIMENSIONS) {
                throw new Error(`[J11] 임베딩 차원이 ${String(EMBEDDING_DIMENSIONS)}이 아님`);
              }
              chunks.push({ ...chunk, embedding: vector });
            });
            await reportProgress({
              stage: 'indexing',
              percent: Math.floor((100 * chunks.length) / total),
              done: chunks.length,
              total,
            });
          }
          return { kind: 'embedded', source, chunks };
        },
        save: async (tx, row, out, now) => {
          const saved =
            out.kind === 'superseded'
              ? out
              : await replaceDocumentChunks(tx, {
                  ownerId: row.ownerId,
                  source: out.source,
                  chunks: out.chunks,
                  embeddingModel: embedding.model,
                  now,
                });
          if (saved.kind === 'superseded') {
            return {
              kind: 'saved',
              result: { skipped: 'superseded', notes: [] },
              published: { skipped: 'superseded' },
              entity: null,
            };
          }
          return {
            kind: 'saved',
            result: { indexedRows: saved.chunks, notes: [] },
            entity: null,
          };
        },
        // 09 1.11 실패 시 상태 변화 없음
        recover: () => Promise.resolve(null),
      },
      { db, clock, publish, ...(cancelPollMs === undefined ? {} : { cancelPollMs }) },
    );
  };
}

export const createDefaultEmbeddingIndexHandler = (embedding: EmbeddingProvider): JobHandler =>
  createEmbeddingIndexHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    embedding,
  });
