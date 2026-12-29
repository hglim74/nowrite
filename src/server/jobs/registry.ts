// 작업 종류 → 큐·핸들러 매핑(09 1.1, 09 2.1, D-288). BullMQ `job.name`은 `jobs.type`과 같다.
import { type Job, UnrecoverableError } from 'bullmq';

import type { Logger } from '@/server/infra/logger';

import type { QueueName } from './queue';

// 07 4.2 `job_type` 12종(J1~J12). T-101 `enums.ts`가 생기면 그쪽에서 가져온다.
export const JOB_TYPES = [
  'document_generation',
  'beat_generation',
  'episode_generation',
  'plan_revision',
  'copyright_check',
  'consistency_check',
  'input_filter',
  'episode_summary',
  'state_extraction',
  'text_index',
  'embedding_index',
  'review_log_export',
] as const;
export type JobType = (typeof JOB_TYPES)[number];

// 09 1.1 큐 열(07 5.24 `jobs` CHECK와 같다).
export const QUEUE_OF: Readonly<Record<JobType, QueueName>> = {
  document_generation: 'generation',
  beat_generation: 'generation',
  episode_generation: 'generation',
  plan_revision: 'generation',
  copyright_check: 'check',
  consistency_check: 'check',
  input_filter: 'check',
  episode_summary: 'maintenance',
  state_extraction: 'maintenance',
  text_index: 'maintenance',
  embedding_index: 'maintenance',
  review_log_export: 'maintenance',
};

// BullMQ job 데이터는 `jobs.id`만 담는다(01 5.3). payload 스키마는 T-109.
export interface JobData {
  jobId: string;
}

export interface JobHandlerContext {
  job: Job<JobData>;
  logger: Logger;
}

export type JobHandler = (ctx: JobHandlerContext) => Promise<unknown>;
export type JobHandlers = Partial<Record<JobType, JobHandler>>;

// 핸들러는 M2 이후 작업이 등록한다.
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
