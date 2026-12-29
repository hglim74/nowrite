import { describe, expect, it, vi } from 'vitest';

import { checkHealth } from '@/server/infra/health';
import {
  buildHeartbeatValue,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TTL_SECONDS,
  type HeartbeatRedisLike,
  heartbeatValueSchema,
  WORKER_HEARTBEAT_KEY,
  writeHeartbeat,
} from '@/server/infra/heartbeat';

const NOW = new Date('2026-12-29T03:00:00.000Z');

const QUEUES = {
  generation: { active: 1, waiting: 2 },
  check: { active: 0, waiting: 0 },
  maintenance: { active: 0, waiting: 3 },
};

const fakeRedis = (status = 'ready') => {
  const redis = {
    status,
    connect: vi.fn(() => {
      redis.status = 'ready';
      return Promise.resolve();
    }),
    set: vi.fn((): Promise<unknown> => Promise.resolve('OK')),
  } satisfies HeartbeatRedisLike;
  return redis;
};

describe('워커 하트비트(NFR-701, 12-nfr 8.2)', () => {
  it('NFR-701 주기 15초·TTL 45초이고 TTL은 주기의 3배다', () => {
    expect(WORKER_HEARTBEAT_KEY).toBe('nowrite:worker:heartbeat');
    expect(HEARTBEAT_INTERVAL_MS).toBe(15_000);
    expect(HEARTBEAT_TTL_SECONDS).toBe(45);
  });

  it('NFR-701 T-006② writeHeartbeat는 SET key value EX 45를 보낸다', async () => {
    const redis = fakeRedis();
    const value = buildHeartbeatValue({ now: NOW, version: '0.1.0', queues: QUEUES });

    await writeHeartbeat(redis, value);

    expect(redis.set).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledWith(
      WORKER_HEARTBEAT_KEY,
      JSON.stringify(value),
      'EX',
      HEARTBEAT_TTL_SECONDS,
    );
    expect(redis.connect).not.toHaveBeenCalled();
  });

  it('NFR-701 wait 상태면 먼저 connect한다', async () => {
    const redis = fakeRedis('wait');

    await writeHeartbeat(
      redis,
      buildHeartbeatValue({ now: NOW, version: '0.1.0', queues: QUEUES }),
    );

    expect(redis.connect).toHaveBeenCalledTimes(1);
    expect(redis.set).toHaveBeenCalledTimes(1);
  });

  it('NFR-701 하트비트 값은 at·version·queues를 담고 health 파서가 at을 읽는다', async () => {
    const value = buildHeartbeatValue({ now: NOW, version: '0.1.0', queues: QUEUES });
    expect(value).toEqual({ at: NOW.toISOString(), version: '0.1.0', queues: QUEUES });

    const raw = JSON.stringify(value);
    expect(heartbeatValueSchema.parse(JSON.parse(raw))).toEqual(value);

    const result = await checkHealth({
      pingDb: () => Promise.resolve(true),
      pingRedis: () => Promise.resolve(true),
      readHeartbeat: () => Promise.resolve(raw),
    });
    expect(result).toMatchObject({ worker: 'ok', workerHeartbeatAt: NOW.toISOString() });
  });

  it('NFR-701 큐 카운트가 음수거나 정수가 아니면 값을 만들지 않는다', () => {
    expect(() =>
      buildHeartbeatValue({
        now: NOW,
        version: '0.1.0',
        queues: { generation: { active: -1, waiting: 0 } },
      }),
    ).toThrow();
    expect(() =>
      buildHeartbeatValue({
        now: NOW,
        version: '0.1.0',
        queues: { generation: { active: 0, waiting: 1.5 } },
      }),
    ).toThrow();
  });
});
