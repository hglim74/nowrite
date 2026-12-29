// 통합 테스트 setupFiles(14 2.2, D-179·D-305). 테스트 파일마다 fork 안에서 돈다.
// fork별 복제 DB로 DATABASE_URL을 바꾸고, 파일 시작 전에 테이블과 Redis 접두 키를 비운다.
import { Client } from 'pg';
import { Redis } from 'ioredis';
import { afterAll, beforeAll } from 'vitest';

import { workerDbName } from './integration-global';
import { installNetworkGuard } from './network-guard';
import { clearTestRedisKeys, testRedisUrl, testWorkerId } from './redis';
import { appUrlFor, ownerUrlFor } from './test-env';

installNetworkGuard('localhost-only');

// env.ts는 테스트 파일이 import할 때 검증하므로 그 전에 앱 계정·fork별 DB로 바꿔 둔다.
const dbName = workerDbName(testWorkerId());
process.env.DATABASE_URL = appUrlFor(dbName);
process.env.REDIS_URL = testRedisUrl();

// 앱 계정은 TRUNCATE 권한이 없으므로(D-174) owner 계정으로 비운다. 마이그레이션 기록(drizzle 스키마)은 남긴다.
async function truncatePublicTables(): Promise<void> {
  const client = new Client({ connectionString: ownerUrlFor(dbName) });
  await client.connect();
  try {
    const { rows } = await client.query<{ name: string }>(
      `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'public'`,
    );
    if (rows.length === 0) return;
    await client.query(
      `truncate table ${rows.map((row) => row.name).join(', ')} restart identity cascade`,
    );
  } finally {
    await client.end();
  }
}

async function clearRedis(): Promise<void> {
  const client = new Redis(testRedisUrl(), { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await client.connect();
    await clearTestRedisKeys(client);
  } finally {
    client.disconnect();
  }
}

beforeAll(async () => {
  await truncatePublicTables();
  await clearRedis();
});

// 앱 코드의 공유 클라이언트(@/db/client·@/server/infra/redis)를 쓴 파일이면 닫아 fork가 멈추지 않게 한다.
afterAll(async () => {
  const shared = globalThis as typeof globalThis & {
    __nowritePool?: { end(): Promise<void> };
    __nowriteDb?: unknown;
    __nowriteRedis?: { disconnect(): void };
  };
  await shared.__nowritePool?.end();
  shared.__nowriteRedis?.disconnect();
  delete shared.__nowritePool;
  delete shared.__nowriteDb;
  delete shared.__nowriteRedis;
});
