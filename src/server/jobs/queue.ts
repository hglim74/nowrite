import 'server-only';

// 작업 등록 공개 API(01 3.3·4장, 09 2.3). 도메인이 import할 수 있는 유일한 jobs 파일이다.
// 트랜잭션 안에서 createJobRow로 jobs 행을 만들고, 커밋 뒤 dispatchJobs로 BullMQ에 넣는다(01 2.3-2).
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';

import type { DispatchRef } from './job-rows';
import { getQueuePort, type QueuePort } from './queue-port';
import {
  ATTEMPTS_OF,
  JOB_BACKOFF_DELAY_MS,
  priorityOf,
  QUEUE_OF,
  REMOVE_ON_COMPLETE,
  REMOVE_ON_FAIL,
} from './queue-config';

export { QUEUE_NAMES, type QueueName } from './queue-config';
export {
  createJobRow,
  type CreateJobRowInput,
  type DispatchRef,
  finishJobRow,
  markCancelRequested,
  markJobRunning,
} from './job-rows';
export { type JobPayload, type JobPayloadOf, jobPayloadSchema } from './payloads';
export { getQueuePort, type QueuePort } from './queue-port';

export interface DispatchDeps {
  queue?: QueuePort;
  logger?: Logger;
}

// 커밋 후 호출한다. 실패해도 throw하지 않는다. 남은 queued 행은 reconciler가 60초 뒤 재등록한다(09 2.3·5.4-4).
export async function dispatchJobs(
  refs: readonly DispatchRef[],
  { queue = getQueuePort(), logger = defaultLogger }: DispatchDeps = {},
): Promise<void> {
  for (const ref of refs) {
    try {
      await queue.add(
        QUEUE_OF[ref.type],
        ref.type,
        { jobId: ref.jobId },
        {
          jobId: ref.jobId,
          priority: priorityOf(ref.type, ref.targetType),
          attempts: ATTEMPTS_OF[ref.type],
          backoff: { type: 'exponential', delay: JOB_BACKOFF_DELAY_MS },
          removeOnComplete: { ...REMOVE_ON_COMPLETE },
          removeOnFail: { ...REMOVE_ON_FAIL },
        },
      );
    } catch (error) {
      logger.warn(
        { event: 'job.dispatch_failed', jobId: ref.jobId, jobType: ref.type, err: error },
        'job dispatch failed; reconciler will retry',
      );
    }
  }
}

export {
  cancelJob,
  getJob,
  getJobService,
  listProjectJobs,
  type JobService,
  type JobSummary,
} from './service';
