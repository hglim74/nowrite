import 'server-only';

// 큐 포트(14 2.4, D-180). 등록·제거만 둔다. 테스트는 실패 주입 래퍼(`failingQueue`)나 메모리 구현으로 바꿔 끼운다.
import { Queue } from 'bullmq';

import { logger } from '@/server/infra/logger';
import { createRedis } from '@/server/infra/redis';

import type { QueueName } from './queue-config';

export interface QueueAddOptions {
  jobId: string;
  priority: number;
  attempts: number;
  backoff: { type: 'exponential'; delay: number };
  removeOnComplete: { age: number; count: number };
  removeOnFail: { age: number };
}

export interface QueuePort {
  // 같은 jobId가 이미 있으면 BullMQ가 무시한다(09 5.4-1).
  add(
    queue: QueueName,
    name: string,
    data: { jobId: string },
    opts: QueueAddOptions,
  ): Promise<void>;
  // 없거나 잠긴(실행 중) job이면 아무것도 하지 않는다.
  remove(queue: QueueName, jobId: string): Promise<void>;
  // Redis에 job이 남아 있는지(상태 무관). reconciler가 재등록 대상을 고를 때 쓴다(09 5.9).
  has(queue: QueueName, jobId: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface BullQueuePortOptions {
  // BullMQ 키 접두. 통합 테스트만 fork별 값을 넘긴다(14 2.2-4). 기본은 BullMQ 기본값 `bull`.
  prefix?: string;
}

export function createBullQueuePort(
  connection = createRedis('bullmq'),
  { prefix }: BullQueuePortOptions = {},
): QueuePort {
  const queues = new Map<QueueName, Queue>();
  const queueOf = (name: QueueName): Queue => {
    let queue = queues.get(name);
    if (!queue) {
      queue = new Queue(name, prefix === undefined ? { connection } : { connection, prefix });
      // 리스너가 없으면 BullMQ가 연결 오류를 console.error로 흘리므로 로그로 받는다.
      queue.on('error', (error) => {
        logger.warn({ event: 'worker.error', queue: name, err: error }, 'queue error');
      });
      queues.set(name, queue);
    }
    return queue;
  };
  return {
    async add(queue, name, data, opts) {
      await queueOf(queue).add(name, data, opts);
    },
    async remove(queue, jobId) {
      await queueOf(queue).remove(jobId);
    },
    async has(queue, jobId) {
      return (await queueOf(queue).getJobState(jobId)) !== 'unknown';
    },
    async close() {
      await Promise.all([...queues.values()].map((queue) => queue.close()));
      queues.clear();
      await connection.quit();
    },
  };
}

const globalForQueue = globalThis as typeof globalThis & { __nowriteQueuePort?: QueuePort };

// dev HMR에서 중복 생성을 막으려고 globalThis에 캐시한다. 처음 부를 때 만든다(D-302).
export function getQueuePort(): QueuePort {
  globalForQueue.__nowriteQueuePort ??= createBullQueuePort();
  return globalForQueue.__nowriteQueuePort;
}
