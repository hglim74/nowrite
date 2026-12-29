// 통합 테스트 globalSetup(14 2.2, D-179·D-303·D-305). 실행당 1회 메인 프로세스에서 돈다.
// owner 계정으로 `nowrite_test`(init.sql이 확장 설치)를 복제해 템플릿을 만들고 마이그레이션한 뒤 fork별 DB를 복제한다.
import { resolve } from 'node:path';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

import { ownerUrlFor } from './test-env';

const SOURCE_DB = 'nowrite_test';
export const TEMPLATE_DB = 'nowrite_test_template';
// 복제 원본·대상에 연결이 없어야 하므로 앱이 쓰지 않는 관리용 DB에 접속한다.
const ADMIN_DB = 'postgres';
// integration 프로젝트 maxWorkers와 같다(VITEST_POOL_ID 1..4).
export const WORKER_DB_COUNT = 4;

// Playwright는 저장소를 CJS로 변환해 import.meta를 쓸 수 없다. Vitest·Playwright 모두 저장소 루트에서 돈다(drizzle.config.ts와 같은 기준).
const MIGRATIONS_FOLDER = resolve('src/db/migrations');
// 템플릿에서 복제할 수 있는 이름만 허용한다. 식별자는 SQL 파라미터로 넘길 수 없어 화이트리스트 후 인용한다.
const CLONE_NAME = /^nowrite_(test_\d+|e2e)$/;
const ALTER_ROLE_HINT =
  "docker compose exec -T postgres psql -U nowrite -c 'ALTER ROLE nowrite_owner CREATEDB'";

const quoteIdent = (name: string) => `"${name}"`;

function explain(error: unknown, dbName: string): Error {
  const code = (error as { code?: string }).code;
  const message = error instanceof Error ? error.message : String(error);
  if (code === '42501') {
    return new Error(
      `[integration-global] nowrite_owner에 CREATEDB가 없습니다(D-303). 1회 실행: ${ALTER_ROLE_HINT}`,
      { cause: error },
    );
  }
  if (code === '55006') {
    return new Error(
      `[integration-global] ${dbName}에 다른 연결이 남아 있어 복제할 수 없습니다. 해당 DB 연결(개발 서버·psql 등)을 끊고 다시 실행하세요.`,
      { cause: error },
    );
  }
  return new Error(`[integration-global] ${dbName} 준비 실패: ${message}`, { cause: error });
}

async function withAdmin<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: ownerUrlFor(ADMIN_DB) });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

// owner가 끊을 수 있는(같은 역할 소속) 연결만 끊는다. 다른 계정 연결이 남으면 CREATE/DROP이 55006으로 실패한다.
async function terminateConnections(client: Client, dbNames: string[]): Promise<void> {
  await client.query(
    `select pg_terminate_backend(pid) from pg_stat_activity
      where datname = any($1) and pid <> pg_backend_pid() and pg_has_role(usesysid, 'MEMBER')`,
    [dbNames],
  );
}

async function recreateFrom(client: Client, name: string, template: string): Promise<void> {
  await terminateConnections(client, [name, template]);
  try {
    await client.query(`drop database if exists ${quoteIdent(name)}`);
    await client.query(`create database ${quoteIdent(name)} template ${quoteIdent(template)}`);
  } catch (error) {
    throw explain(error, name);
  }
}

// 템플릿을 새로 만들고 src/db/migrations를 적용한다. 원본 `nowrite_test`의 기존 마이그레이션 기록은 그대로 따라온다.
export async function prepareTemplate(): Promise<void> {
  await withAdmin((client) => recreateFrom(client, TEMPLATE_DB, SOURCE_DB));

  const client = new Client({ connectionString: ownerUrlFor(TEMPLATE_DB) });
  await client.connect();
  try {
    await migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_FOLDER });
  } catch (error) {
    throw explain(error, TEMPLATE_DB);
  } finally {
    await client.end();
  }
}

export async function cloneDatabase(name: string): Promise<void> {
  if (!CLONE_NAME.test(name)) {
    throw new Error(`[integration-global] 허용하지 않는 복제 DB 이름: ${name}`);
  }
  await withAdmin((client) => recreateFrom(client, name, TEMPLATE_DB));
}

export const workerDbName = (workerId: number | string) => `nowrite_test_${String(workerId)}`;

// assert-fake는 별도 globalSetup이 먼저 돈다. teardown은 두지 않아 실패 분석용으로 DB를 남기고 다음 실행에서 DROP한다.
export default async function setup(): Promise<void> {
  await prepareTemplate();
  for (let id = 1; id <= WORKER_DB_COUNT; id += 1) {
    await cloneDatabase(workerDbName(id));
  }
}
