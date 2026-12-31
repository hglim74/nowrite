// 통합 테스트 워커 실행 헬퍼(14 2.3, T-111). 인프로세스 드레인(`drainJobs`)과 단계 실행(`runJobStep`)을 둔다.
// BullMQ 키는 fork 접두(`nowrite:test:<id>:bull`) 아래에만 쓴다(14 2.2-4). 자식 프로세스 방식은 spawn-worker.ts다.
import { Job, Queue, Worker } from 'bullmq';
import { eq, inArray } from 'drizzle-orm';

import { getDb } from '@/db/client';
import { jobs } from '@/db/schema';
import type { JobStatus, JobType } from '@/db/schema/enums';
import type { Logger } from '@/server/infra/logger';
import { createRedis } from '@/server/infra/redis';
import type { JobRow } from '@/server/jobs/job-rows';
import { QUEUE_NAMES, QUEUE_OF } from '@/server/jobs/queue-config';
import { createBullQueuePort, type QueuePort } from '@/server/jobs/queue-port';
import {
  createProcessor,
  type JobData,
  JOB_HANDLERS,
  type JobHandlers,
} from '@/server/jobs/registry';
import {
  WORKER_LOCK_DURATION_MS,
  WORKER_MAX_STALLED_COUNT,
  WORKER_STALLED_INTERVAL_MS,
} from '@/server/jobs/runtime';

import { sharedTestHooks } from './hooks';
import { createMemoryLogger } from './memory-logger';
import { testRedisPrefix } from './redis';

export const DRAIN_TIMEOUT_MS = 20_000;
const POLL_MS = 50;
const FINAL_STATUSES: readonly JobStatus[] = ['succeeded', 'failed', 'canceled'];
// BullMQ에 아직 처리할 job이 남아 있는 상태들. 우선순위가 있는 job은 `prioritized`에 들어간다.
const PENDING_STATES = ['waiting', 'active', 'delayed', 'prioritized', 'waiting-children'] as const;

export const testBullPrefix = (): string => `${testRedisPrefix()}bull`;

// dispatchJobs({ queue })에 넘길 fork 접두 큐 포트. 테스트가 close()한다.
export const createTestQueuePort = (): QueuePort =>
  createBullQueuePort(createRedis('bullmq'), { prefix: testBullPrefix() });

export interface DrainUntil {
  // 이 종류의 작업만 본다. 없으면 전부.
  type?: JobType;
  // 대상 작업이 모두 이 상태가 되면 멈춘다. 기본은 종료 상태(succeeded·failed·canceled).
  status?: JobStatus | readonly JobStatus[];
  // 이 작업들만 본다. 없으면 DB의 jobs 행 전부(fork DB는 파일마다 비워진다).
  jobIds?: readonly string[];
}

export interface DrainOptions {
  until?: DrainUntil | ((rows: JobRow[]) => boolean);
  handlers?: JobHandlers;
  timeoutMs?: number;
  logger?: Logger;
}

export interface DrainResult {
  // 멈춘 시점의 jobs 행(until.jobIds가 있으면 그 행만)
  jobs: JobRow[];
}

const matches = (until: DrainUntil, rows: JobRow[]): boolean => {
  const statuses: readonly JobStatus[] =
    until.status === undefined
      ? FINAL_STATUSES
      : typeof until.status === 'string'
        ? [until.status]
        : until.status;
  const target = rows.filter((row) => until.type === undefined || row.type === until.type);
  return target.length > 0 && target.every((row) => statuses.includes(row.status));
};

const describeRows = (rows: JobRow[]): string =>
  rows.map((row) => `${row.type}:${row.status}`).join(', ') || '(jobs 행 없음)';

// 테스트 프로세스 안에서 큐별 BullMQ Worker를 띄우고, until 조건이 맞고 큐가 빌 때까지 처리한다(14 2.3 인프로세스 드레인).
export async function drainJobs({
  until = {},
  handlers = JOB_HANDLERS,
  timeoutMs = DRAIN_TIMEOUT_MS,
  logger = createMemoryLogger().logger,
}: DrainOptions = {}): Promise<DrainResult> {
  const prefix = testBullPrefix();
  const connection = createRedis('bullmq');
  const workers = QUEUE_NAMES.map(
    (queue) =>
      new Worker<JobData>(queue, createProcessor(queue, { logger, handlers }), {
        connection,
        prefix,
        concurrency: 1,
        lockDuration: WORKER_LOCK_DURATION_MS,
        stalledInterval: WORKER_STALLED_INTERVAL_MS,
        maxStalledCount: WORKER_MAX_STALLED_COUNT,
      }),
  );
  const queues = QUEUE_NAMES.map((queue) => new Queue(queue, { connection, prefix }));
  const onError = (error: Error) => {
    logger.warn({ event: 'worker.error', err: error }, 'drain worker error');
  };
  for (const worker of workers) worker.on('error', onError);
  for (const queue of queues) queue.on('error', onError);
  const jobIds = typeof until === 'function' ? undefined : until.jobIds;
  const readRows = () =>
    jobIds === undefined
      ? getDb().select().from(jobs)
      : getDb()
          .select()
          .from(jobs)
          .where(inArray(jobs.id, [...jobIds]));
  const queuesIdle = async () => {
    for (const queue of queues) {
      const counts = await queue.getJobCounts(...PENDING_STATES);
      if (Object.values(counts).some((count) => count > 0)) return false;
    }
    return true;
  };

  try {
    await Promise.all(workers.map((worker) => worker.waitUntilReady()));
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const rows = await readRows();
      const done = typeof until === 'function' ? until(rows) : matches(until, rows);
      if (done && (await queuesIdle())) return { jobs: rows };
      if (Date.now() > deadline) {
        throw new Error(
          `[drainJobs] ${String(timeoutMs)}ms 안에 조건을 채우지 못했습니다: ${describeRows(rows)}`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  } finally {
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all(queues.map((queue) => queue.close()));
    await connection.quit();
  }
}

export interface RunJobStepOptions {
  // 'before_save'면 핸들러가 `testHooks.beforeSave(jobId)`에 도착했을 때 멈춘다.
  pauseAt?: 'before_save';
  handlers?: JobHandlers;
  logger?: Logger;
}

export interface JobStep {
  // 저장 직전에 도착하면 resolve한다. pauseAt이 없으면 처리 시작과 함께 resolve한다.
  readonly reached: Promise<void>;
  // 멈춘 핸들러를 저장 단계로 보내고 처리 결과를 기다린다.
  resume(): Promise<unknown>;
  // 핸들러 반환값. 실패하면 reject한다.
  readonly done: Promise<unknown>;
}

// jobs 행 하나를 BullMQ 큐를 거치지 않고 그 종류의 프로세서로 바로 처리한다(14 2.3 단계 실행).
// 두 작업에 각각 걸고 resume 순서를 정하면 결과 저장 순서를 테스트가 정한다(C1~C12, 합류 경합 09 3.3).
export async function runJobStep(
  jobId: string,
  {
    pauseAt,
    handlers = JOB_HANDLERS,
    logger = createMemoryLogger().logger,
  }: RunJobStepOptions = {},
): Promise<JobStep> {
  const [row] = await getDb()
    .select({ type: jobs.type, attemptsMade: jobs.attemptsMade })
    .from(jobs)
    .where(eq(jobs.id, jobId));
  if (row === undefined) throw new Error(`[runJobStep] jobs 행이 없습니다: ${jobId}`);

  const queueName = QUEUE_OF[row.type];
  const gate = pauseAt === 'before_save' ? sharedTestHooks().pauseBeforeSave(jobId) : undefined;
  // Job 객체만 만들고 Redis에는 넣지 않는다. 핸들러가 쓰는 name·data·attemptsMade만 의미가 있다.
  const connection = createRedis('bullmq');
  const queue = new Queue<JobData>(queueName, { connection, prefix: testBullPrefix() });
  const job = new Job<JobData>(queue, row.type, { jobId }, {}, jobId);
  job.attemptsMade = row.attemptsMade;

  const done = createProcessor(queueName, { logger, handlers })(job).finally(async () => {
    await queue.close();
    await connection.quit();
  });
  // 테스트가 done을 기다리기 전에 실패해도 처리되지 않은 거부로 보지 않게 한다.
  done.catch(() => undefined);
  return {
    reached: gate?.reached ?? Promise.resolve(),
    resume: () => {
      gate?.release();
      return done;
    },
    done,
  };
}
