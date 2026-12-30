// DB 커넥션 풀과 Drizzle 인스턴스(01 5.1·7.8). Pool은 처음 요청할 때 만들고(D-302), 첫 쿼리 때 접속한다.
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

import { env } from '@/server/config/env';
import { logger } from '@/server/infra/logger';
import { withTimeout } from '@/server/infra/timeout';

import * as schema from './schema';

function createPool(): Pool {
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: env.DATABASE_POOL_MAX });
  // 유휴 연결 오류를 처리하지 않으면 프로세스가 종료된다. 접속 정보는 남기지 않는다.
  pool.on('error', (error) => {
    logger.warn({ event: 'infra.db_error', err: { message: error.message } }, 'db pool error');
  });
  return pool;
}

// 스키마를 연결해 Db 타입과 관계형 질의가 테이블을 알게 한다(D-414).
function createDb(pool: Pool) {
  return drizzle({ client: pool, schema, casing: 'snake_case' });
}

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
// 리포지토리 함수의 첫 인자. 트랜잭션 안팎에서 같은 함수를 쓴다.
export type DbOrTx = Db | Tx;

const globalForDb = globalThis as typeof globalThis & { __nowritePool?: Pool; __nowriteDb?: Db };

// dev HMR에서 중복 생성을 막으려고 globalThis에 캐시한다.
export function getPool(): Pool {
  globalForDb.__nowritePool ??= createPool();
  return globalForDb.__nowritePool;
}

export function getDb(): Db {
  globalForDb.__nowriteDb ??= createDb(getPool());
  return globalForDb.__nowriteDb;
}

export function pingDb(timeoutMs = 1000): Promise<boolean> {
  return withTimeout(getDb().execute(sql`select 1`), timeoutMs);
}
