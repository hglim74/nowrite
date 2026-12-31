import 'server-only';

// 로그인 실패 제한(01 5.4, NFR-403). IP당 고정 창 15분에 5회 실패하면 창이 끝날 때까지 잠근다(D-454).
// 성공 로그인은 카운터를 지우지 않는다. 키는 TTL로만 사라진다(D-453).
import { ensureRedisConnected, type RedisLike } from '@/server/infra/redis';

export const LOGIN_FAIL_LIMIT = 5;
export const LOGIN_FAIL_WINDOW_SEC = 900;

export const loginFailKey = (ip: string): string => `nowrite:login-fail:${ip}`;

export type LoginLimitStatus = { locked: false } | { locked: true; retryAfterSec: number };

export interface LoginFailureResult {
  count: number;
  // 이번 실패로 한도에 막 닿았는지. `auth.login_locked` 로그를 한 번만 남기는 데 쓴다.
  lockedNow: boolean;
  retryAfterSec: number;
}

export interface LoginLimiter {
  check(ip: string): Promise<LoginLimitStatus>;
  recordFailure(ip: string): Promise<LoginFailureResult>;
}

type ExecResult = [error: Error | null, result: unknown][] | null;

// 테스트에서 가짜 클라이언트를 주입할 수 있도록 쓰는 명령만 둔다. ioredis `Redis`가 그대로 맞는다.
export interface LoginLimiterPipeline {
  get(key: string): LoginLimiterPipeline;
  incr(key: string): LoginLimiterPipeline;
  expire(key: string, seconds: number, mode: 'NX'): LoginLimiterPipeline;
  pttl(key: string): LoginLimiterPipeline;
  exec(): Promise<ExecResult>;
}

export interface LoginLimiterRedis extends Pick<RedisLike, 'status' | 'connect'> {
  multi(): LoginLimiterPipeline;
}

const execOrThrow = async (pipeline: LoginLimiterPipeline): Promise<unknown[]> => {
  const replies = await pipeline.exec();
  if (replies === null) throw new Error('login limiter transaction aborted');
  return replies.map(([error, result]) => {
    if (error) throw error;
    return result;
  });
};

// PTTL(ms)을 올림한 초. 키가 없거나(-2) TTL이 없으면(-1) 창 전체로 본다.
const toRetryAfterSec = (pttlMs: number): number =>
  pttlMs < 0
    ? LOGIN_FAIL_WINDOW_SEC
    : Math.min(LOGIN_FAIL_WINDOW_SEC, Math.max(1, Math.ceil(pttlMs / 1000)));

export const createRedisLoginLimiter = (redis: LoginLimiterRedis): LoginLimiter => ({
  async check(ip) {
    await ensureRedisConnected(redis);
    const key = loginFailKey(ip);
    const [count, pttl] = await execOrThrow(redis.multi().get(key).pttl(key));
    if (count === null || Number(count) < LOGIN_FAIL_LIMIT) return { locked: false };
    return { locked: true, retryAfterSec: toRetryAfterSec(Number(pttl)) };
  },

  async recordFailure(ip) {
    await ensureRedisConnected(redis);
    const key = loginFailKey(ip);
    // EXPIRE NX: 첫 실패에만 TTL을 건다. 이후 실패는 창을 늘리지 않는다.
    const [count, , pttl] = await execOrThrow(
      redis.multi().incr(key).expire(key, LOGIN_FAIL_WINDOW_SEC, 'NX').pttl(key),
    );
    const failures = Number(count);
    return {
      count: failures,
      lockedNow: failures === LOGIN_FAIL_LIMIT,
      retryAfterSec: toRetryAfterSec(Number(pttl)),
    };
  },
});
