import type { Redis } from 'ioredis';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';

import {
  createRedisLoginLimiter,
  LOGIN_FAIL_LIMIT,
  LOGIN_FAIL_WINDOW_SEC,
  loginFailKey,
  type LoginLimiterPipeline,
  type LoginLimiterRedis,
} from '@/server/domain/auth/login-limiter';

interface Entry {
  value: number;
  expiresAt: number | null;
}

// 메모리 가짜 Redis. MULTI는 명령을 모았다가 exec에서 한 번에 적용한다. 시각은 advance로만 흐른다.
const fakeRedis = (status = 'ready') => {
  let now = 0;
  const store = new Map<string, Entry>();
  const live = (key: string): Entry | undefined => {
    const entry = store.get(key);
    if (entry?.expiresAt != null && entry.expiresAt <= now) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };
  const commands = {
    get: (key: string) => {
      const entry = live(key);
      return entry === undefined ? null : String(entry.value);
    },
    incr: (key: string) => {
      const entry = live(key) ?? { value: 0, expiresAt: null };
      entry.value += 1;
      store.set(key, entry);
      return entry.value;
    },
    // NX만 쓴다: TTL이 이미 있으면 건드리지 않는다.
    expire: (key: string, seconds: number) => {
      const entry = live(key);
      if (entry === undefined) return 0;
      if (entry.expiresAt !== null) return 0;
      entry.expiresAt = now + seconds * 1000;
      return 1;
    },
    pttl: (key: string) => {
      const entry = live(key);
      if (entry === undefined) return -2;
      return entry.expiresAt === null ? -1 : entry.expiresAt - now;
    },
  };

  const redis = {
    status,
    connect: vi.fn(() => {
      redis.status = 'ready';
      return Promise.resolve();
    }),
    multi: () => {
      const queued: (() => unknown)[] = [];
      const pipeline: LoginLimiterPipeline = {
        get: (key) => (queued.push(() => commands.get(key)), pipeline),
        incr: (key) => (queued.push(() => commands.incr(key)), pipeline),
        expire: (key, seconds) => (queued.push(() => commands.expire(key, seconds)), pipeline),
        pttl: (key) => (queued.push(() => commands.pttl(key)), pipeline),
        exec: () => Promise.resolve(queued.map((run) => [null, run()] as [null, unknown])),
      };
      return pipeline;
    },
  } satisfies LoginLimiterRedis;

  return {
    redis,
    store,
    advance: (ms: number) => {
      now += ms;
    },
  };
};

const IP = '203.0.113.7';

describe('로그인 실패 제한기(01 5.4, D-454)', () => {
  it('NFR-403 한도 5회·창 900초·키 nowrite:login-fail:{ip}이고 ioredis Redis를 그대로 주입할 수 있다', () => {
    expect(LOGIN_FAIL_LIMIT).toBe(5);
    expect(LOGIN_FAIL_WINDOW_SEC).toBe(900);
    expect(loginFailKey(IP)).toBe('nowrite:login-fail:203.0.113.7');
    expectTypeOf<Redis>().toExtend<LoginLimiterRedis>();
  });

  it('NFR-403 4회 실패까지는 잠기지 않고 5회째 실패에서 lockedNow, 이후 check가 TOO_MANY_LOGIN_ATTEMPTS 대상이다', async () => {
    const { redis } = fakeRedis();
    const limiter = createRedisLoginLimiter(redis);

    for (let attempt = 1; attempt < LOGIN_FAIL_LIMIT; attempt += 1) {
      const result = await limiter.recordFailure(IP);
      expect(result).toEqual({ count: attempt, lockedNow: false, retryAfterSec: 900 });
      expect(await limiter.check(IP)).toEqual({ locked: false });
    }

    expect(await limiter.recordFailure(IP)).toEqual({
      count: 5,
      lockedNow: true,
      retryAfterSec: 900,
    });
    expect(await limiter.check(IP)).toEqual({ locked: true, retryAfterSec: 900 });

    // 한도를 넘는 동시 실패가 있어도 lockedNow는 5회째 한 번뿐이다.
    expect((await limiter.recordFailure(IP)).lockedNow).toBe(false);
  });

  it('NFR-403 TTL은 첫 실패 시각에 고정되고 이후 실패가 창을 늘리지 않는다', async () => {
    const { redis, advance } = fakeRedis();
    const limiter = createRedisLoginLimiter(redis);

    await limiter.recordFailure(IP);
    advance(600_000);
    for (let attempt = 2; attempt <= LOGIN_FAIL_LIMIT; attempt += 1) {
      await limiter.recordFailure(IP);
    }
    expect(await limiter.check(IP)).toEqual({ locked: true, retryAfterSec: 300 });

    // 남은 PTTL은 올림한 초이고 최소 1초다.
    advance(299_001);
    expect(await limiter.check(IP)).toEqual({ locked: true, retryAfterSec: 1 });

    advance(999);
    expect(await limiter.check(IP)).toEqual({ locked: false });
    expect(await limiter.recordFailure(IP)).toEqual({
      count: 1,
      lockedNow: false,
      retryAfterSec: 900,
    });
  });

  it('NFR-403 창이 끝나기 전 4회 실패는 창이 끝나면 사라져 다음 창에서 다시 센다', async () => {
    const { redis, advance } = fakeRedis();
    const limiter = createRedisLoginLimiter(redis);

    for (let attempt = 1; attempt < LOGIN_FAIL_LIMIT; attempt += 1) {
      await limiter.recordFailure(IP);
    }
    advance(LOGIN_FAIL_WINDOW_SEC * 1000);
    expect((await limiter.recordFailure(IP)).count).toBe(1);
    expect(await limiter.check(IP)).toEqual({ locked: false });
  });

  it('NFR-403 IP마다 키가 분리돼 한 IP의 잠금이 다른 IP에 영향을 주지 않는다', async () => {
    const { redis, store } = fakeRedis();
    const limiter = createRedisLoginLimiter(redis);

    for (let attempt = 1; attempt <= LOGIN_FAIL_LIMIT; attempt += 1) {
      await limiter.recordFailure(IP);
    }
    await limiter.recordFailure('2001:db8::1');

    expect(await limiter.check(IP)).toMatchObject({ locked: true });
    expect(await limiter.check('2001:db8::1')).toEqual({ locked: false });
    expect([...store.keys()].sort()).toEqual([
      'nowrite:login-fail:2001:db8::1',
      'nowrite:login-fail:203.0.113.7',
    ]);
  });

  it('NFR-403 lazyConnect 상태(wait)면 명령 전에 먼저 연결한다', async () => {
    const { redis } = fakeRedis('wait');
    const limiter = createRedisLoginLimiter(redis);

    expect(await limiter.check(IP)).toEqual({ locked: false });
    expect(redis.connect).toHaveBeenCalledTimes(1);
    await limiter.recordFailure(IP);
    expect(redis.connect).toHaveBeenCalledTimes(1);
  });

  it('NFR-403 Redis 명령 오류·트랜잭션 중단은 숨기지 않고 그대로 던진다(01 7.3)', async () => {
    const redisWithExec = (exec: LoginLimiterPipeline['exec']) =>
      ({
        status: 'ready',
        connect: () => Promise.resolve(),
        multi: () => {
          const pipeline: LoginLimiterPipeline = {
            get: () => pipeline,
            incr: () => pipeline,
            expire: () => pipeline,
            pttl: () => pipeline,
            exec,
          };
          return pipeline;
        },
      }) satisfies LoginLimiterRedis;

    const failing = redisWithExec(() =>
      Promise.resolve([[new Error('OOM command not allowed'), null]]),
    );
    await expect(createRedisLoginLimiter(failing).recordFailure(IP)).rejects.toThrow(
      'OOM command not allowed',
    );

    const aborted = redisWithExec(() => Promise.resolve(null));
    await expect(createRedisLoginLimiter(aborted).check(IP)).rejects.toThrow(
      'login limiter transaction aborted',
    );
  });
});
