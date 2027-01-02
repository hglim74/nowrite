// 워커 SIGKILL 통합 테스트용 자식 프로세스(12 4.2 NFR-303, T-109). 실제 BullMQ Worker로 큐 하나를 받고,
// 그 큐의 핸들러(episode_generation 또는 copyright_check)는 시작 규칙(09 5.4-2)으로 행을 running으로 바꾼 뒤 끝나지 않는다.
// 인자: BullMQ 키 접두(fork별), 큐 이름(generation 기본, check는 R-EX-CR-1 워커 종료). DATABASE_URL·REDIS_URL은 부모의 fork 값을 물려받는다.
import { Worker } from 'bullmq';

import { getDb } from '@/db/client';
import { createLogger } from '@/server/infra/logger';
import { createRedis } from '@/server/infra/redis';
import { markJobRunning } from '@/server/jobs/job-rows';
import { createProcessor } from '@/server/jobs/registry';
import {
  WORKER_LOCK_DURATION_MS,
  WORKER_MAX_STALLED_COUNT,
  WORKER_STALLED_INTERVAL_MS,
} from '@/server/jobs/runtime';

const prefix = process.argv[2];
if (prefix === undefined)
  throw new Error('usage: hang-worker.ts <bullmq-prefix> [generation|check]');
const queueName = process.argv[3] === 'check' ? 'check' : 'generation';

const logger = createLogger({ service: 'worker', level: 'warn' });

const hang = async (jobId: string) => {
  await markJobRunning(getDb(), jobId, new Date());
  await new Promise<never>(() => undefined);
};

const processor = createProcessor(queueName, {
  logger,
  handlers: {
    episode_generation: ({ job }) => hang(job.data.jobId),
    copyright_check: ({ job }) => hang(job.data.jobId),
  },
});

const worker = new Worker(queueName, processor, {
  connection: createRedis('bullmq'),
  prefix,
  concurrency: 1,
  lockDuration: WORKER_LOCK_DURATION_MS,
  stalledInterval: WORKER_STALLED_INTERVAL_MS,
  maxStalledCount: WORKER_MAX_STALLED_COUNT,
});
worker.on('error', (error) => {
  logger.warn({ event: 'worker.error', err: error }, 'worker error');
});
