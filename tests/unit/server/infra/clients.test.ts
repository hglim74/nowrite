import { describe, expect, it, vi } from 'vitest';

import type { RedisLike } from '@/server/infra/redis';
import { withTimeout } from '@/server/infra/timeout';

// no-io가 실제 생성자를 막으므로 생성 시점·옵션만 기록하는 가짜 클래스로 바꾼다(D-301).
const clients = vi.hoisted(() => ({
  pools: [] as unknown[],
  redis: [] as { options: unknown }[],
}));

vi.mock('pg', () => {
  class Pool {
    constructor() {
      clients.pools.push(this);
    }
    on() {
      return this;
    }
  }
  return { Pool, default: { Pool } };
});

vi.mock('ioredis', () => {
  class Redis {
    status = 'wait';
    constructor(
      _url: string,
      readonly options: unknown,
    ) {
      clients.redis.push(this);
    }
    on() {
      return this;
    }
  }
  return { Redis, default: Redis };
});

const never = () => new Promise<never>(() => undefined);

const fakeRedis = (overrides: Partial<RedisLike> = {}): RedisLike => ({
  status: 'ready',
  connect: vi.fn(() => Promise.resolve()),
  ping: vi.fn(() => Promise.resolve('PONG')),
  ...overrides,
});

describe('withTimeout', () => {
  it('A-04 withTimeout 시간 초과 → false', async () => {
    await expect(withTimeout(never(), 10)).resolves.toBe(false);
  });

  it('A-04 withTimeout 성공 → true, 실패 → false', async () => {
    await expect(withTimeout(Promise.resolve(1), 100)).resolves.toBe(true);
    await expect(withTimeout(Promise.reject(new Error('down')), 100)).resolves.toBe(false);
  });
});

describe('pingRedis', () => {
  it('A-04 pingRedis: 주입한 가짜 클라이언트 ping 실패·지연 → false, 성공 → true', async () => {
    const { pingRedis } = await import('@/server/infra/redis');
    const failing = fakeRedis({ ping: vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))) });
    const slow = fakeRedis({ ping: vi.fn(never) });

    await expect(pingRedis(failing, 50)).resolves.toBe(false);
    await expect(pingRedis(slow, 20)).resolves.toBe(false);
    await expect(pingRedis(fakeRedis(), 50)).resolves.toBe(true);
  });

  it('A-04 pingRedis: lazyConnect 대기(wait) 상태면 먼저 연결하고, 연결 실패 → false', async () => {
    const { pingRedis } = await import('@/server/infra/redis');
    const connect = vi.fn(() => Promise.resolve());
    await expect(pingRedis(fakeRedis({ status: 'wait', connect }), 50)).resolves.toBe(true);
    expect(connect).toHaveBeenCalledOnce();

    const ping = vi.fn(() => Promise.resolve('PONG'));
    const refused = fakeRedis({
      status: 'wait',
      connect: vi.fn(() => Promise.reject(new Error('ECONNREFUSED'))),
      ping,
    });
    await expect(pingRedis(refused, 50)).resolves.toBe(false);
    expect(ping).not.toHaveBeenCalled();
  });
});

describe('지연 연결', () => {
  it('A-04 db·redis 모듈 import만으로는 클라이언트를 만들지 않고, 처음 요청할 때 1번만 만듦', async () => {
    const { getDb, getPool } = await import('@/db/client');
    const { createRedis, getRedis } = await import('@/server/infra/redis');
    expect(clients.pools).toHaveLength(0);
    expect(clients.redis).toHaveLength(0);

    expect(getPool()).toBe(getPool());
    expect(getDb()).toBe(getDb());
    expect(clients.pools).toHaveLength(1);
    expect(getRedis()).toBe(getRedis());
    expect(clients.redis).toHaveLength(1);
    expect(clients.redis[0]?.options).toMatchObject({
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });

    createRedis('bullmq');
    expect(clients.redis[1]?.options).toMatchObject({
      lazyConnect: true,
      maxRetriesPerRequest: null,
    });
  });
});
