import { Writable } from 'node:stream';

import { type Job, UnrecoverableError } from 'bullmq';
import { describe, expect, it, vi } from 'vitest';

import { JOB_QUEUES, JOB_TYPES as ENUM_JOB_TYPES, jobTypeEnum } from '@/db/schema/enums';
import { QUEUE_NAMES } from '@/server/jobs/queue';
import {
  createProcessor,
  type JobData,
  type JobHandler,
  JOB_HANDLERS,
  JOB_TYPES,
  jobTypesOf,
  QUEUE_OF,
} from '@/server/jobs/registry';
import { createLogger } from '@/server/infra/logger';

const createMemoryLogger = () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'info', destination: stream });
  const lines = () =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines };
};

const fakeJob = (name: string, attemptsMade = 0) =>
  ({ name, data: { jobId: 'job-1' }, attemptsMade }) as unknown as Job<JobData>;

describe('작업 레지스트리(09 1.1, 09 2.1)', () => {
  it('T-006 QUEUE_OF는 09 1.1 큐 배정과 같다', () => {
    expect(QUEUE_OF).toEqual({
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
    });
    expect(JOB_TYPES).toHaveLength(12);
    expect(QUEUE_NAMES).toEqual(['generation', 'check', 'maintenance']);
  });

  it('T-006 모든 큐에 배정된 작업 종류가 1개 이상이고 합집합이 JOB_TYPES다', () => {
    const all = QUEUE_NAMES.flatMap((queue) => {
      const types = jobTypesOf(queue);
      expect(types.length).toBeGreaterThan(0);
      return types;
    });
    expect([...all].sort()).toEqual([...JOB_TYPES].sort());
    expect(JOB_HANDLERS).toEqual({});
  });

  it('T-101 QUEUE_NAMES는 07 4.2 job_queue와 같다', () => {
    expect(QUEUE_NAMES).toEqual(JOB_QUEUES);
  });

  it('T-101 레지스트리 JOB_TYPES는 07 4.2 job_type pgEnum 값을 그대로 다시 내보낸다', () => {
    expect(JOB_TYPES).toBe(ENUM_JOB_TYPES);
    expect(JOB_TYPES).toEqual(jobTypeEnum.enumValues);
    expect(Object.keys(QUEUE_OF)).toEqual([...JOB_TYPES]);
  });

  it('NFR-305 핸들러가 없는 작업은 UnrecoverableError로 재시도 없이 실패한다', async () => {
    const { logger, lines } = createMemoryLogger();
    const processor = createProcessor('generation', { logger, handlers: {} });

    await expect(processor(fakeJob('document_generation'))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    await expect(processor(fakeJob('unknown_type'))).rejects.toBeInstanceOf(UnrecoverableError);

    const failed = lines().filter((line) => line.event === 'job.failed');
    expect(failed).toHaveLength(2);
    expect(failed[0]).toMatchObject({
      level: 50,
      jobId: 'job-1',
      jobType: 'document_generation',
      queue: 'generation',
      attempt: 1,
      code: 'INTERNAL_ERROR',
    });
  });

  it('T-006 다른 큐에 배정된 작업 이름은 거부한다', async () => {
    const { logger } = createMemoryLogger();
    const handler = vi.fn<JobHandler>(() => Promise.resolve());
    const processor = createProcessor('check', {
      logger,
      handlers: { document_generation: handler },
    });

    await expect(processor(fakeJob('document_generation'))).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it('T-006 등록된 핸들러는 호출되고 job.started·job.finished 로그를 남긴다', async () => {
    const { logger, lines } = createMemoryLogger();
    const handler = vi.fn<JobHandler>(() => Promise.resolve({ ok: true }));
    const now = vi.fn().mockReturnValueOnce(1_000).mockReturnValueOnce(1_250);
    const processor = createProcessor('maintenance', {
      logger,
      handlers: { text_index: handler },
      now,
    });
    const job = fakeJob('text_index', 1);

    await expect(processor(job)).resolves.toEqual({ ok: true });

    expect(handler).toHaveBeenCalledWith({ job, logger });
    const events = lines().map((line) => line.event);
    expect(events).toEqual(['job.started', 'job.finished']);
    expect(lines()[1]).toMatchObject({
      jobId: 'job-1',
      jobType: 'text_index',
      queue: 'maintenance',
      attempt: 2,
      durationMs: 250,
    });
  });
});
