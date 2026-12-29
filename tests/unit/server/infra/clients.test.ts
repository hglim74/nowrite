import { describe, expect, it, vi } from 'vitest';

import type { RedisLike } from '@/server/infra/redis';
import { withTimeout } from '@/server/infra/timeout';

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
  it('A-04 db·redis 모듈 import와 클라이언트 생성만으로는 접속하지 않음', async () => {
    const { pool } = await import('@/db/client');
    const { createRedis, getRedis } = await import('@/server/infra/redis');

    expect(pool.totalCount).toBe(0);
    expect(getRedis().status).toBe('wait');
    expect(getRedis()).toBe(getRedis());
    const bullmq = createRedis('bullmq');
    expect(bullmq.status).toBe('wait');
    expect(bullmq.options.maxRetriesPerRequest).toBeNull();
    expect(getRedis().options).toMatchObject({
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
    });
    bullmq.disconnect();
  });
});
