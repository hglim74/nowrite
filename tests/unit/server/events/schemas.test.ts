// 08 5.2·5.3 이벤트 스키마·프레임 해석과 발행 순서(T-110, 14 5.4).
import { describe, expect, it, vi } from 'vitest';

import type { JobRow } from '@/server/jobs/job-rows';
import {
  compareStreamIds,
  EVENT_TYPES,
  isStreamId,
  parseEventFrame,
  parseStreamId,
} from '@/server/events/schemas';
import { publishJobFailed, type PublishJobEvent } from '@/server/jobs/service';

const PID = '01900000-0000-7000-8000-000000000001';
const JOB_ID = '01900000-0000-7000-8000-000000000002';
const DOC_ID = '01900000-0000-7000-8000-000000000003';

const envelope = (data: unknown, v = 1) =>
  JSON.stringify({ v, projectId: PID, occurredAt: '2027-01-01T00:00:00.000Z', data });

describe('parseEventFrame(08 5.2, 11 9.1)', () => {
  it('S-01 08 5.3 이벤트 이름 6종 확정 목록(D-110)', () => {
    expect(EVENT_TYPES).toEqual([
      'job.started',
      'job.progress',
      'job.succeeded',
      'job.failed',
      'entity.updated',
      'resync',
    ]);
  });

  it('S-01 08 5.2 v1 봉투를 해석한다', () => {
    expect(parseEventFrame('resync', envelope({ reason: 'stream_trimmed' }))).toEqual({
      type: 'resync',
      projectId: PID,
      occurredAt: '2027-01-01T00:00:00.000Z',
      data: { reason: 'stream_trimmed' },
    });
  });

  it('S-01 08 5.2 모르는 event·v ≠ 1·깨진 JSON·스키마 위반은 null(무시)', () => {
    expect(parseEventFrame('document.status_changed', envelope({}))).toBeNull();
    expect(parseEventFrame('resync', envelope({ reason: 'stream_trimmed' }, 2))).toBeNull();
    expect(parseEventFrame('resync', '{not json')).toBeNull();
    expect(parseEventFrame('resync', envelope({ reason: 'other' }))).toBeNull();
  });
});

describe('Stream ID(08 5.5-7)', () => {
  it('S-01 08 5.5-7 `{ms}-{seq}`를 숫자 쌍으로 비교한다(자릿수가 달라도)', () => {
    expect(parseStreamId('1735362300000-12')).toEqual([1735362300000n, 12n]);
    expect(isStreamId('abc')).toBe(false);
    expect(isStreamId('1-')).toBe(false);
    expect(compareStreamIds('9-0', '10-0')).toBe(-1);
    expect(compareStreamIds('10-2', '10-10')).toBe(-1);
    expect(compareStreamIds('10-10', '10-10')).toBe(0);
    expect(() => compareStreamIds('x', '1-0')).toThrow();
  });
});

describe('publishJobFailed(08 5.3 발행 규칙, D-703)', () => {
  const row = { id: JOB_ID, projectId: PID, type: 'document_generation' } as JobRow;
  const target = { type: 'document' as const, id: DOC_ID, docType: 'worldbuilding' as const };
  const now = new Date('2027-01-01T00:00:00.000Z');

  it('J-03 TD-04 복구 전이가 있으면 entity.updated를 먼저, 그 뒤 job.failed.recovered를 발행한다', async () => {
    const publish = vi.fn<PublishJobEvent>(() => Promise.resolve('1-0'));
    await publishJobFailed(
      publish,
      {
        row,
        target,
        status: 'canceled',
        error: { code: 'JOB_CANCELED', message: '취소' },
        recovered: {
          entityType: 'document',
          entityId: DOC_ID,
          status: 'draft',
          prevStatus: 'draft',
          transition: 'TD-04',
          docType: 'worldbuilding',
        },
      },
      now,
    );
    expect(publish.mock.calls).toEqual([
      [
        PID,
        'entity.updated',
        {
          entityType: 'document',
          entityId: DOC_ID,
          status: 'draft',
          prevStatus: 'draft',
          transition: 'TD-04',
          docType: 'worldbuilding',
          cause: { kind: 'job', jobId: JOB_ID },
        },
        now,
      ],
      [
        PID,
        'job.failed',
        {
          jobId: JOB_ID,
          jobType: 'document_generation',
          target,
          status: 'canceled',
          error: { code: 'JOB_CANCELED', message: '취소' },
          recovered: { entityType: 'document', status: 'draft' },
        },
        now,
      ],
    ]);
  });

  it('09 5.7 J1 TD-04: 상태를 바꾸지 않은 복구(transition 없음)는 entity.updated 없이 job.failed.recovered만', async () => {
    const publish = vi.fn<PublishJobEvent>(() => Promise.resolve('1-0'));
    await publishJobFailed(
      publish,
      {
        row,
        target,
        status: 'canceled',
        error: { code: 'JOB_CANCELED', message: '취소' },
        recovered: { entityType: 'document', entityId: DOC_ID, status: 'approved' },
      },
      now,
    );
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]?.[1]).toBe('job.failed');
    expect(publish.mock.calls[0]?.[2]).toMatchObject({
      recovered: { entityType: 'document', status: 'approved' },
    });
  });

  it('J-03 복구 전이가 없으면 job.failed 1건(recovered: null)', async () => {
    const publish = vi.fn<PublishJobEvent>(() => Promise.resolve('1-0'));
    await publishJobFailed(
      publish,
      {
        row,
        target,
        status: 'failed',
        error: { code: 'JOB_TIMEOUT', message: 't' },
        recovered: null,
      },
      now,
    );
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0]?.[1]).toBe('job.failed');
  });
});
