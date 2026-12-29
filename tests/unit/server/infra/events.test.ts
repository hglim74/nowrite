import { describe, expect, it, vi } from 'vitest';

import {
  EVENT_MAX_BYTES,
  EVENT_STREAM_MAXLEN,
  eventStreamKey,
  type EventRedisLike,
  publishEvent,
  readEvents,
} from '@/server/infra/events';

const PROJECT_ID = '0194d6f2-0000-7000-8000-000000000001';

const fakeRedis = (overrides: Partial<EventRedisLike> = {}) => {
  const xadd = vi.fn<EventRedisLike['xadd']>(() => Promise.resolve('1735362300000-0'));
  const xread = vi.fn<EventRedisLike['xread']>(() => Promise.resolve(null));
  const redis: EventRedisLike = {
    status: 'ready',
    connect: vi.fn(() => Promise.resolve()),
    ping: vi.fn(() => Promise.resolve('PONG')),
    xadd,
    xread,
    ...overrides,
  };
  return { redis, xadd, xread };
};

describe('publishEvent', () => {
  it('08 5.2 봉투 v·projectId·occurredAt·data와 XADD 키·MAXLEN 인자', async () => {
    const { redis, xadd } = fakeRedis();
    const now = new Date('2026-12-28T05:05:00.000Z');
    const data = { jobId: 'j1', percent: 40 };

    const id = await publishEvent(PROJECT_ID, 'job.progress', data, { redis, now });

    expect(id).toBe('1735362300000-0');
    expect(xadd).toHaveBeenCalledTimes(1);
    const args = xadd.mock.calls[0]!;
    expect(args.slice(0, 7)).toEqual([
      `nowrite:events:${PROJECT_ID}`,
      'MAXLEN',
      '~',
      EVENT_STREAM_MAXLEN,
      '*',
      'type',
      'job.progress',
    ]);
    expect(EVENT_STREAM_MAXLEN).toBe(1000);
    expect(args[7]).toBe('envelope');
    expect(JSON.parse(String(args[8]))).toEqual({
      v: 1,
      projectId: PROJECT_ID,
      occurredAt: '2026-12-28T05:05:00.000Z',
      data,
    });
  });

  it('08 5.2 4KB 초과 이벤트 거절', async () => {
    const { redis, xadd } = fakeRedis();
    // 한글은 UTF-8 3바이트라 글자 수가 4096 미만이어도 바이트 기준으로 넘는다.
    const data = { note: '가'.repeat(1400) };

    await expect(publishEvent(PROJECT_ID, 'entity.updated', data, { redis })).rejects.toThrow(
      String(EVENT_MAX_BYTES),
    );
    expect(xadd).not.toHaveBeenCalled();
  });

  it('08 5.2 lazyConnect 대기(wait) 상태면 먼저 연결한 뒤 XADD', async () => {
    const connect = vi.fn(() => Promise.resolve());
    const { redis, xadd } = fakeRedis({ status: 'wait', connect });

    await publishEvent(PROJECT_ID, 'job.started', {}, { redis });

    expect(connect).toHaveBeenCalledTimes(1);
    expect(xadd).toHaveBeenCalledTimes(1);
  });
});

describe('readEvents', () => {
  it('08 5.2 readEvents가 XREAD 응답을 id·type·envelope로 파싱', async () => {
    const envelope = {
      v: 1,
      projectId: PROJECT_ID,
      occurredAt: '2026-12-28T05:05:00.000Z',
      data: { a: 1 },
    };
    const xread = vi.fn(() =>
      Promise.resolve<Awaited<ReturnType<EventRedisLike['xread']>>>([
        [
          eventStreamKey(PROJECT_ID),
          [
            ['1-0', ['type', 'job.started', 'envelope', JSON.stringify(envelope)]],
            ['2-0', ['envelope', JSON.stringify(envelope), 'type', 'job.succeeded']],
          ],
        ],
      ]),
    );
    const { redis } = fakeRedis({ xread });

    const events = await readEvents(PROJECT_ID, '0-0', { redis, blockMs: 15000, count: 10 });

    expect(xread).toHaveBeenCalledWith(
      'COUNT',
      10,
      'BLOCK',
      15000,
      'STREAMS',
      `nowrite:events:${PROJECT_ID}`,
      '0-0',
    );
    expect(events).toEqual([
      { id: '1-0', type: 'job.started', envelope },
      { id: '2-0', type: 'job.succeeded', envelope },
    ]);
  });

  it('08 5.2 readEvents: BLOCK 시간 초과(null) → 빈 배열, 옵션 없으면 BLOCK·COUNT 생략', async () => {
    const { redis, xread } = fakeRedis();

    await expect(readEvents(PROJECT_ID, '$', { redis })).resolves.toEqual([]);
    expect(xread).toHaveBeenCalledWith('STREAMS', `nowrite:events:${PROJECT_ID}`, '$');
  });
});
