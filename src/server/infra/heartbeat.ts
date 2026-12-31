import 'server-only';

// 워커 하트비트(12-nfr 8.2, 09 5.9, D-290). 쓰는 쪽(worker)과 읽는 쪽(health)이 같은 키·스키마를 쓴다.
import { z } from 'zod';

import { ensureRedisConnected, type RedisLike } from './redis';

export const WORKER_HEARTBEAT_KEY = 'nowrite:worker:heartbeat';
export const HEARTBEAT_INTERVAL_MS = 15_000;
export const HEARTBEAT_TTL_SECONDS = 45;

export const heartbeatAtSchema = z.iso.datetime({ offset: true });

const queueCountsSchema = z.object({
  active: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
});
export type HeartbeatQueueCounts = z.infer<typeof queueCountsSchema>;

export const heartbeatValueSchema = z.object({
  at: heartbeatAtSchema,
  version: z.string(),
  queues: z.record(z.string(), queueCountsSchema),
});
export type HeartbeatValue = z.infer<typeof heartbeatValueSchema>;

// 테스트에서 가짜 클라이언트를 주입할 수 있도록 기록에 필요한 부분만 둔다.
export interface HeartbeatRedisLike extends Pick<RedisLike, 'status' | 'connect'> {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

export interface BuildHeartbeatInput {
  now: Date;
  version: string;
  queues: Record<string, HeartbeatQueueCounts>;
}

export function buildHeartbeatValue({ now, version, queues }: BuildHeartbeatInput): HeartbeatValue {
  return heartbeatValueSchema.parse({ at: now.toISOString(), version, queues });
}

// 키는 TTL로만 만료된다. 종료할 때도 지우지 않는다(EC-SYS-07, D-289).
export async function writeHeartbeat(
  redis: HeartbeatRedisLike,
  value: HeartbeatValue,
): Promise<void> {
  await ensureRedisConnected(redis);
  await redis.set(WORKER_HEARTBEAT_KEY, JSON.stringify(value), 'EX', HEARTBEAT_TTL_SECONDS);
}
