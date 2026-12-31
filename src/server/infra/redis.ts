import 'server-only';

// Redis 클라이언트 팩토리(01 5.1, D-265). import만으로는 접속하지 않는다.
import { Redis, type RedisOptions } from 'ioredis';

import { env } from '@/server/config/env';

import { logger } from './logger';
import { withTimeout } from './timeout';

export type RedisPurpose = 'command' | 'bullmq' | 'blocking';

// command: 공유 명령용. Redis가 내려가면 즉시 실패한다. bullmq·blocking은 T-109·T-110이 쓴다.
const PURPOSE_OPTIONS: Record<RedisPurpose, RedisOptions> = {
  command: { lazyConnect: true, enableOfflineQueue: false, maxRetriesPerRequest: 1 },
  bullmq: { lazyConnect: true, maxRetriesPerRequest: null },
  blocking: { lazyConnect: true, maxRetriesPerRequest: null },
};

export function createRedis(purpose: RedisPurpose, url: string = env.REDIS_URL): Redis {
  const client = new Redis(url, {
    ...PURPOSE_OPTIONS[purpose],
    connectionName: `nowrite:${purpose}`,
  });
  // 재연결마다 반복되는 error는 정상 → 실패로 바뀔 때 1회만 남긴다. URL은 남기지 않는다.
  let failing = false;
  client.on('error', (error: Error) => {
    if (failing) return;
    failing = true;
    logger.warn(
      { event: 'infra.redis_error', purpose, err: { message: error.message } },
      'redis error',
    );
  });
  client.on('ready', () => {
    failing = false;
  });
  return client;
}

// 테스트에서 가짜 클라이언트를 주입할 수 있도록 확인에 필요한 부분만 둔다.
export interface RedisLike {
  readonly status: string;
  connect(): Promise<void>;
  ping(): Promise<unknown>;
}

// enableOfflineQueue: false라 lazyConnect 상태(wait)에서 보낸 첫 명령은 실패하므로 먼저 연결한다.
export async function ensureRedisConnected(
  client: Pick<RedisLike, 'status' | 'connect'>,
): Promise<void> {
  if (client.status === 'wait') await client.connect();
}

const globalForRedis = globalThis as typeof globalThis & { __nowriteRedis?: Redis };

// dev HMR에서 중복 생성을 막으려고 globalThis에 캐시한다.
export function getRedis(): Redis {
  globalForRedis.__nowriteRedis ??= createRedis('command');
  return globalForRedis.__nowriteRedis;
}

export function pingRedis(client: RedisLike = getRedis(), timeoutMs = 1000): Promise<boolean> {
  const ping = (async () => {
    await ensureRedisConnected(client);
    await client.ping();
  })();
  return withTimeout(ping, timeoutMs);
}
