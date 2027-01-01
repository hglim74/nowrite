// 워커 진입점(01 4장, 01 5.3, D-287). 연결 생성·신호 처리·종료 코드만 맡고 나머지는 런타임에 맡긴다.
// reconciler(09 5.9)는 Worker가 준비된 뒤 시작하고, 종료 신호를 받으면 Worker보다 먼저 멈춘다.
import { Queue, Worker } from 'bullmq';

import { getDb } from '@/db/client';
import { assertEmbeddingDimensions, createEmbeddingProvider } from '@/server/adapters/embedding';
import { env } from '@/server/config/env';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { logger } from '@/server/infra/logger';
import { createRedis, getRedis } from '@/server/infra/redis';
import { APP_VERSION } from '@/server/infra/version';
import { systemClock } from '@/server/lib/clock';
import { createJobHandlers, JOB_RECOVERIES } from '@/server/jobs/handlers';
import { createBullQueuePort } from '@/server/jobs/queue-port';
import { registerJobRecoveries } from '@/server/jobs/service';
import { type Reconciler, startReconciler } from '@/server/jobs/reconciler';
import { SHUTDOWN_GRACE_MS, startWorkerRuntime, type WorkerRuntime } from '@/server/jobs/runtime';

// 런타임 제한(30초)을 넘겨도 프로세스가 남지 않게 하는 안전장치의 여유 시간이다.
const FORCE_EXIT_MARGIN_MS = 2_000;

// EC-DOC-04: 의존 그래프에 순환이 있으면 연결을 만들기 전에 끝낸다(D-616). document 모듈은 불러올 때
// 위상 순서를 계산하므로 정적 import면 로그 없이 죽는다. 그래서 여기서 동적으로 불러 실패를 기록한다.
async function checkDocumentGraph(): Promise<void> {
  try {
    const { assertDocumentGraph } = await import('@/server/domain/document');
    assertDocumentGraph();
  } catch (error: unknown) {
    logger.fatal({ event: 'worker.error', err: error }, 'document dependency graph check failed');
    process.exit(1);
  }
}

// 09 12.3·01 9장: 임베딩 모델 차원이 pgvector 컬럼(384)과 다르면 연결을 만들기 전에 끝낸다.
async function startEmbedding() {
  try {
    const embedding = await createEmbeddingProvider({ env });
    assertEmbeddingDimensions(embedding);
    return embedding;
  } catch (error: unknown) {
    logger.fatal({ event: 'worker.error', err: error }, 'embedding provider check failed');
    process.exit(1);
  }
}

let stopping = false;

function onSignal(
  reconciler: Reconciler,
  runtime: WorkerRuntime,
  closeRedis: () => Promise<void>,
  signal: NodeJS.Signals,
): void {
  // 두 번째 신호는 무시한다. 기본 동작(즉시 종료)을 막으려고 리스너는 계속 남겨 둔다.
  if (stopping) return;
  stopping = true;
  setTimeout(() => {
    process.exit(0);
  }, SHUTDOWN_GRACE_MS + FORCE_EXIT_MARGIN_MS).unref();
  reconciler
    .stop()
    .then(() => runtime.shutdown(signal))
    .then(closeRedis)
    .then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error({ event: 'worker.error', err: error }, 'worker shutdown failed');
        process.exit(1);
      },
    );
}

async function main(): Promise<void> {
  // 신호 리스너는 기동 전에 단다. 준비 전에 온 신호는 기억했다가 준비가 끝나면 정상 종료로 처리한다.
  // 늦게 달면 하트비트가 보인 직후의 SIGTERM이 기본 동작(즉시 종료)으로 끝나 worker.stopped가 없다(D-726).
  let handleSignal: ((signal: NodeJS.Signals) => void) | undefined = undefined;
  let pendingSignal: NodeJS.Signals | undefined;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      if (handleSignal) handleSignal(signal);
      else pendingSignal ??= signal;
    });
  }

  await checkDocumentGraph();
  const embedding = await startEmbedding();

  // Worker·Queue가 함께 쓰는 연결이다. Worker는 blocking 연결을 따로 복제한다(D-292).
  const connection = createRedis('bullmq');
  const heartbeatRedis = getRedis();
  // reconciler 재등록·제거용 큐 포트. close()가 자기 연결을 닫는다.
  const queuePort = createBullQueuePort();
  const closeRedis = async (): Promise<void> => {
    await Promise.all([connection.quit(), heartbeatRedis.quit(), queuePort.close()]);
  };

  registerJobRecoveries(JOB_RECOVERIES);
  const runtime = await startWorkerRuntime({
    concurrency: {
      generation: env.WORKER_CONCURRENCY_GENERATION,
      check: env.WORKER_CONCURRENCY_CHECK,
      maintenance: env.WORKER_CONCURRENCY_MAINTENANCE,
    },
    createWorker: (queue, processor, opts) => new Worker(queue, processor, { connection, ...opts }),
    createQueue: (queue) => {
      // 리스너가 없으면 BullMQ가 연결 오류를 console.error로 흘리므로 로그로 받는다.
      const counts = new Queue(queue, { connection });
      counts.on('error', (error) => {
        logger.warn({ event: 'worker.error', queue, err: error }, 'queue error');
      });
      return counts;
    },
    heartbeatRedis,
    logger,
    version: APP_VERSION,
    handlers: createJobHandlers({ embedding }),
  });

  const reconciler = startReconciler({
    db: getDb(),
    queue: queuePort,
    clock: systemClock,
    logger,
    publish: createProjectEventPublisher({ redis: heartbeatRedis }),
    intervalMs: env.WORKER_RECONCILE_INTERVAL_MS,
    recoveries: JOB_RECOVERIES,
  });

  handleSignal = (signal) => {
    onSignal(reconciler, runtime, closeRedis, signal);
  };
  if (pendingSignal) handleSignal(pendingSignal);
}

main().catch((error: unknown) => {
  logger.error({ event: 'worker.error', err: error }, 'worker start failed');
  // 만들다 만 Worker·Redis 연결이 프로세스를 붙잡지 않도록 바로 끝낸다(pino 기본 출력은 동기).
  process.exit(1);
});
