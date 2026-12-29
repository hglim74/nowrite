// 워커 진입점(01 4장, 01 5.3, D-287). 연결 생성·신호 처리·종료 코드만 맡고 나머지는 런타임에 맡긴다.
// reconciler 시작은 T-109가 더한다.
import { Queue, Worker } from 'bullmq';

import { env } from '@/server/config/env';
import { logger } from '@/server/infra/logger';
import { createRedis, getRedis } from '@/server/infra/redis';
import { APP_VERSION } from '@/server/infra/version';
import { SHUTDOWN_GRACE_MS, startWorkerRuntime, type WorkerRuntime } from '@/server/jobs/runtime';

// 런타임 제한(30초)을 넘겨도 프로세스가 남지 않게 하는 안전장치의 여유 시간이다.
const FORCE_EXIT_MARGIN_MS = 2_000;

// Worker·Queue가 함께 쓰는 연결이다. Worker는 blocking 연결을 따로 복제한다(D-292).
const connection = createRedis('bullmq');
const heartbeatRedis = getRedis();

async function closeRedis(): Promise<void> {
  await Promise.all([connection.quit(), heartbeatRedis.quit()]);
}

let stopping = false;

function onSignal(runtime: WorkerRuntime, signal: NodeJS.Signals): void {
  // 두 번째 신호는 무시한다. 기본 동작(즉시 종료)을 막으려고 리스너는 계속 남겨 둔다.
  if (stopping) return;
  stopping = true;
  setTimeout(() => {
    process.exit(0);
  }, SHUTDOWN_GRACE_MS + FORCE_EXIT_MARGIN_MS).unref();
  runtime
    .shutdown(signal)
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
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      onSignal(runtime, signal);
    });
  }
}

main().catch((error: unknown) => {
  logger.error({ event: 'worker.error', err: error }, 'worker start failed');
  // 만들다 만 Worker·Redis 연결이 프로세스를 붙잡지 않도록 바로 끝낸다(pino 기본 출력은 동기).
  process.exit(1);
});
