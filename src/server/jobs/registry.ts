import 'server-only';

// 작업 종류 → 큐·핸들러 매핑(09 1.1, 09 2.1, D-288). BullMQ `job.name`은 `jobs.type`과 같다.
import { type Job, UnrecoverableError } from 'bullmq';

import { JOB_TYPES, type JobType } from '@/db/schema/enums';
import type { Logger } from '@/server/infra/logger';

import { QUEUE_OF, type QueueName } from './queue-config';

// 07 4.2 `job_type` 12종(J1~J12). 값의 원본은 `enums.ts`이고, 기존 import 경로를 위해 다시 내보낸다(D-372).
export { JOB_TYPES, type JobType };
// 큐 배정의 원본은 queue-config.ts다(T-109). 기존 import 경로를 위해 다시 내보낸다.
export { QUEUE_OF };

// BullMQ job 데이터는 `jobs.id`만 담는다(01 5.3). payload는 jobs.payload에서 읽는다(payloads.ts).
export interface JobData {
  jobId: string;
}

export interface JobHandlerContext {
  job: Job<JobData>;
  logger: Logger;
}

export type JobHandler = (ctx: JobHandlerContext) => Promise<unknown>;
export type JobHandlers = Partial<Record<JobType, JobHandler>>;

// 기본값은 비어 있다. 운영 핸들러는 handlers/index.ts의 createJobHandlers()를 워커 진입점이 넘긴다.
export const JOB_HANDLERS: JobHandlers = {};

export function jobTypesOf(queue: QueueName): JobType[] {
  return JOB_TYPES.filter((type) => QUEUE_OF[type] === queue);
}

function isJobType(name: string): name is JobType {
  return (JOB_TYPES as readonly string[]).includes(name);
}

export interface CreateProcessorOptions {
  logger: Logger;
  handlers?: JobHandlers;
  now?: () => number;
}

export type JobProcessor = (job: Job<JobData>) => Promise<unknown>;

export function createProcessor(
  queue: QueueName,
  { logger, handlers = JOB_HANDLERS, now = Date.now }: CreateProcessorOptions,
): JobProcessor {
  return async (job) => {
    const fields = {
      jobId: job.data.jobId,
      jobType: job.name,
      queue,
      attempt: job.attemptsMade + 1,
    };
    const handler =
      isJobType(job.name) && QUEUE_OF[job.name] === queue ? handlers[job.name] : undefined;
    if (!handler) {
      // 등록되지 않은 작업은 프로그래머 오류라 재시도하지 않는다(09 1.13과 같은 원칙).
      logger.error(
        { event: 'job.failed', ...fields, code: 'INTERNAL_ERROR' },
        'no handler for job type on this queue',
      );
      throw new UnrecoverableError(`no handler for job type "${job.name}" on queue "${queue}"`);
    }

    const startedAt = now();
    logger.info({ event: 'job.started', ...fields }, 'job started');
    const result = await handler({ job, logger });
    logger.info(
      { event: 'job.finished', ...fields, durationMs: now() - startedAt },
      'job finished',
    );
    return result;
  };
}
