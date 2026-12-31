import 'server-only';

// 워커 런타임(01 2.4, 01 5.3, 09 2.1, D-289·D-290). 큐별 Worker 생성, 하트비트, 정상 종료를 맡는다.
// BullMQ·Redis 연결과 신호 처리, 종료 코드는 진입점(`worker/index.ts`)이 주입·처리한다.
import {
  buildHeartbeatValue,
  HEARTBEAT_INTERVAL_MS,
  type HeartbeatQueueCounts,
  type HeartbeatRedisLike,
  writeHeartbeat,
} from '@/server/infra/heartbeat';
import type { Logger } from '@/server/infra/logger';

import { QUEUE_NAMES, type QueueName } from './queue-config';
import { createProcessor, type JobHandlers, type JobProcessor } from './registry';

export const SHUTDOWN_GRACE_MS = 30_000;
export const WORKER_LOCK_DURATION_MS = 60_000;
export const WORKER_STALLED_INTERVAL_MS = 30_000;
export const WORKER_MAX_STALLED_COUNT = 1;

export interface RuntimeWorkerOptions {
  concurrency: number;
  lockDuration: number;
  stalledInterval: number;
  maxStalledCount: number;
}

// BullMQ `Worker`에서 런타임이 쓰는 부분만 둔다.
export interface WorkerLike {
  waitUntilReady(): Promise<unknown>;
  close(): Promise<void>;
  disconnect(): Promise<void>;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

// BullMQ `Queue`에서 하트비트 카운트와 종료에 쓰는 부분만 둔다.
export interface QueueCountsLike {
  getJobCounts(...types: ('active' | 'waiting')[]): Promise<Record<string, number | undefined>>;
  close(): Promise<void>;
}

export interface RuntimeDeps {
  concurrency: Record<QueueName, number>;
  createWorker: (
    queue: QueueName,
    processor: JobProcessor,
    opts: RuntimeWorkerOptions,
  ) => WorkerLike;
  createQueue: (queue: QueueName) => QueueCountsLike;
  heartbeatRedis: HeartbeatRedisLike;
  logger: Logger;
  version: string;
  handlers?: JobHandlers;
  now?: () => Date;
  graceMs?: number;
}

export interface WorkerRuntime {
  shutdown(signal: string): Promise<void>;
}

export async function startWorkerRuntime({
  concurrency,
  createWorker,
  createQueue,
  heartbeatRedis,
  logger,
  version,
  handlers,
  now = () => new Date(),
  graceMs = SHUTDOWN_GRACE_MS,
}: RuntimeDeps): Promise<WorkerRuntime> {
  const entries = QUEUE_NAMES.map((queue) => {
    const worker = createWorker(queue, createProcessor(queue, { logger, handlers }), {
      concurrency: concurrency[queue],
      lockDuration: WORKER_LOCK_DURATION_MS,
      stalledInterval: WORKER_STALLED_INTERVAL_MS,
      maxStalledCount: WORKER_MAX_STALLED_COUNT,
    });
    worker.on('error', (error) => {
      logger.warn({ event: 'worker.error', queue, err: error }, 'worker error');
    });
    return { queue, worker, counts: createQueue(queue) };
  });

  for (const { queue, worker } of entries) {
    await worker.waitUntilReady();
    logger.info(
      { event: 'worker.started', queue, concurrency: concurrency[queue] },
      'worker started',
    );
  }

  let stopping = false;

  const beat = async () => {
    try {
      const queues: Record<string, HeartbeatQueueCounts> = {};
      for (const { queue, counts } of entries) {
        const result = await counts.getJobCounts('active', 'waiting');
        queues[queue] = { active: result.active ?? 0, waiting: result.waiting ?? 0 };
      }
      if (stopping) return;
      await writeHeartbeat(heartbeatRedis, buildHeartbeatValue({ now: now(), version, queues }));
    } catch (error) {
      // 하트비트 실패로 프로세스를 죽이지 않는다. 다음 주기에 다시 쓴다(D-290).
      logger.warn({ event: 'worker.heartbeat_failed', err: error }, 'heartbeat write failed');
    }
  };

  await beat();
  const heartbeatTimer = setInterval(() => {
    void beat();
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();

  let shutdownPromise: Promise<void> | undefined;

  const shutdown = async (signal: string) => {
    const startedAt = now().getTime();
    stopping = true;
    clearInterval(heartbeatTimer);
    logger.info({ event: 'worker.stopping', signal }, 'worker stopping');

    // close()는 새 작업 수신을 멈추고 진행 중 작업을 기다린다.
    const pending = new Set<QueueName>(QUEUE_NAMES);
    const closeAll = Promise.all(
      entries.map(async ({ queue, worker }) => {
        await worker.close();
        pending.delete(queue);
      }),
    ).then(() => true as const);
    let graceTimer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<false>((resolve) => {
      graceTimer = setTimeout(() => {
        resolve(false);
      }, graceMs);
    });
    const closed = await Promise.race([closeAll, timedOut]);
    clearTimeout(graceTimer);

    if (!closed) {
      // BullMQ는 close()가 시작된 뒤 close(true)를 무시하므로 연결을 끊어 강제 종료한다.
      // 남은 작업은 락 만료 후 stall 경로로 넘어간다(12-nfr 4.2, D-295).
      const remaining = [...pending];
      logger.warn(
        { event: 'worker.shutdown_timeout', queues: remaining, graceMs },
        'worker shutdown timed out',
      );
      await Promise.all(
        entries.filter(({ queue }) => pending.has(queue)).map(({ worker }) => worker.disconnect()),
      );
    }

    await Promise.all(entries.map(({ counts }) => counts.close()));
    logger.info(
      { event: 'worker.stopped', signal, durationMs: now().getTime() - startedAt },
      'worker stopped',
    );
  };

  return {
    shutdown(signal) {
      // 두 번째 신호는 진행 중인 종료를 그대로 기다린다(멱등).
      shutdownPromise ??= shutdown(signal);
      return shutdownPromise;
    },
  };
}
