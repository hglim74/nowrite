import 'server-only';

// A-04 헬스체크(08 3.1, D-260·D-265). 하트비트 키는 읽기만 하고 기록은 heartbeat.ts(T-006), 누락 로그·알림은 T-605가 맡는다.
import { z } from 'zod';

import { pingDb } from '@/db/client';

import { heartbeatAtSchema, WORKER_HEARTBEAT_KEY } from './heartbeat';
import { ensureRedisConnected, getRedis, pingRedis } from './redis';

export { WORKER_HEARTBEAT_KEY };

const CHECK_TIMEOUT_MS = 1000;

export type WorkerStatus = 'ok' | 'missing';

export interface HealthResult {
  db: boolean;
  redis: boolean;
  worker: WorkerStatus;
  workerHeartbeatAt: string | null;
  status: 'ok' | 'degraded';
}

export interface HealthDeps {
  pingDb: () => Promise<boolean>;
  pingRedis: () => Promise<boolean>;
  // 하트비트 키의 원문 값. 키가 없으면 null이다.
  readHeartbeat: () => Promise<string | null>;
}

// 12-nfr 8.2 값 `{"at":…, "version":…, "queues":…}` 중 `at`만 쓴다. 나머지 형식이 달라도 at만 맞으면 ok다(D-275).
const heartbeatSchema = z.object({ at: heartbeatAtSchema });

function parseHeartbeatAt(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const result = heartbeatSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data.at : null;
  } catch {
    return null;
  }
}

// 하트비트 조회도 1초를 넘기면 누락으로 본다. 실패는 null이다.
async function readWithTimeout(read: () => Promise<string | null>): Promise<string | null> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
    }, CHECK_TIMEOUT_MS);
  });
  try {
    return await Promise.race([read().catch(() => null), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export async function checkHealth(deps: HealthDeps): Promise<HealthResult> {
  const [db, redis] = await Promise.all([deps.pingDb(), deps.pingRedis()]);
  const workerHeartbeatAt = redis
    ? parseHeartbeatAt(await readWithTimeout(deps.readHeartbeat))
    : null;
  const worker: WorkerStatus = workerHeartbeatAt === null ? 'missing' : 'ok';
  return {
    db,
    redis,
    worker,
    workerHeartbeatAt,
    status: worker === 'ok' ? 'ok' : 'degraded',
  };
}

async function readWorkerHeartbeat(): Promise<string | null> {
  const client = getRedis();
  await ensureRedisConnected(client);
  return client.get(WORKER_HEARTBEAT_KEY);
}

// 실제 DB·Redis로 확인한다. 라우트 핸들러가 쓴다.
export function getHealth(): Promise<HealthResult> {
  return checkHealth({
    pingDb: () => pingDb(CHECK_TIMEOUT_MS),
    pingRedis: () => pingRedis(getRedis(), CHECK_TIMEOUT_MS),
    readHeartbeat: readWorkerHeartbeat,
  });
}
