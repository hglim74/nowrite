// 커밋 후 큐 등록(09 2.1~2.3, 5.2, T-109). 메모리 QueuePort로 BullMQ 옵션과 실패 시 warn을 확인한다.
import { describe, expect, it } from 'vitest';

import { JOB_TYPES } from '@/db/schema/enums';
import { dispatchJobs, type DispatchRef, type QueuePort } from '@/server/jobs/queue';
import { ATTEMPTS_OF, priorityOf, QUEUE_OF } from '@/server/jobs/queue-config';

import { createMemoryLogger } from '../../../helpers/memory-logger';

interface Added {
  queue: string;
  name: string;
  data: { jobId: string };
  opts: Parameters<QueuePort['add']>[3];
}

const memoryQueue = (failFor: ReadonlySet<string> = new Set()) => {
  const added: Added[] = [];
  const port: QueuePort = {
    add(queue, name, data, opts) {
      if (failFor.has(data.jobId)) return Promise.reject(new Error('redis down'));
      added.push({ queue, name, data, opts });
      return Promise.resolve();
    },
    remove: () => Promise.resolve(),
    has: () => Promise.resolve(false),
    close: () => Promise.resolve(),
  };
  return { port, added };
};

describe('dispatchJobs(09 2.3)', () => {
  it('T-109 09 2.3 jobId = jobs.id, 데이터는 { jobId }만, 큐·우선순위·시도·보존 옵션', async () => {
    const { port, added } = memoryQueue();
    const ref: DispatchRef = { jobId: 'j-1', type: 'copyright_check', targetType: 'episode' };
    await dispatchJobs([ref], { queue: port });
    expect(added).toEqual([
      {
        queue: 'check',
        name: 'copyright_check',
        data: { jobId: 'j-1' },
        opts: {
          jobId: 'j-1',
          priority: 1,
          attempts: 1,
          backoff: { type: 'exponential', delay: 10_000 },
          removeOnComplete: { age: 86_400, count: 1000 },
          removeOnFail: { age: 604_800 },
        },
      },
    ]);
  });

  it('T-109 09 2.2 우선순위 표: J5 회차 1·문서 2, J7 5, J12 4', () => {
    expect(priorityOf('copyright_check', 'episode')).toBe(1);
    expect(priorityOf('copyright_check', 'document')).toBe(2);
    expect(priorityOf('input_filter', 'project')).toBe(5);
    expect(priorityOf('review_log_export', 'project')).toBe(4);
    expect(priorityOf('episode_generation', 'episode')).toBe(1);
  });

  it('T-109 09 5.2 결정적 작업(J9·J10·J11)만 3회, 나머지 1회', () => {
    const three = JOB_TYPES.filter((type) => ATTEMPTS_OF[type] === 3);
    expect(three.sort()).toEqual(['embedding_index', 'state_extraction', 'text_index']);
  });

  it('T-109 EC-SYS-09 등록 실패는 throw하지 않고 job.dispatch_failed warn 후 나머지를 계속 등록', async () => {
    const { port, added } = memoryQueue(new Set(['j-1']));
    const log = createMemoryLogger();
    await expect(
      dispatchJobs(
        [
          { jobId: 'j-1', type: 'text_index', targetType: 'document_version' },
          { jobId: 'j-2', type: 'document_generation', targetType: 'document' },
        ],
        { queue: port, logger: log.logger },
      ),
    ).resolves.toBeUndefined();
    expect(added.map((a) => [a.queue, a.data.jobId])).toEqual([['generation', 'j-2']]);
    expect(log.lines('job.dispatch_failed')).toMatchObject([
      { level: 40, jobId: 'j-1', jobType: 'text_index' },
    ]);
    expect(QUEUE_OF.text_index).toBe('maintenance');
  });
});
