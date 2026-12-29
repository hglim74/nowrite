// 통합·E2E 테스트의 DB·Redis 접속 정보(14 2.2, D-300·D-303). 공급자 값은 읽지 않는다(셸 값만, D-300).
// `.env`는 셸에 없는 키만 보충한다. Vitest 메인 프로세스에는 VITEST가 있어 src/server/config/dotenv.ts를 쓸 수 없다.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

const REQUIRED_DB_KEYS = ['TEST_DATABASE_URL', 'DATABASE_MIGRATION_URL'] as const;

type TestEnvKey = 'TEST_DATABASE_URL' | 'DATABASE_MIGRATION_URL' | 'REDIS_URL';
export type TestEnv = Record<TestEnvKey, string | undefined>;

// 셸 값 우선, 없으면 `.env` 값. 빈 문자열은 값 없음으로 본다(D-249).
export function loadTestEnv(
  source: Record<string, string | undefined> = process.env,
  path = '.env',
): TestEnv {
  const dotenv = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  const present = (value: string | undefined) => (value === '' ? undefined : value);
  const pick = (key: TestEnvKey) => present(source[key]) ?? present(dotenv[key]);
  return {
    TEST_DATABASE_URL: pick('TEST_DATABASE_URL'),
    DATABASE_MIGRATION_URL: pick('DATABASE_MIGRATION_URL'),
    REDIS_URL: pick('REDIS_URL'),
  };
}

// 오류에는 변수 이름만 넣고 값(비밀번호 포함)은 넣지 않는다(NFR-404).
function requireDbUrls(testEnv: TestEnv): { test: URL; migration: URL } {
  const { TEST_DATABASE_URL: test, DATABASE_MIGRATION_URL: migration } = testEnv;
  if (test === undefined || migration === undefined) {
    const missing = REQUIRED_DB_KEYS.filter((key) => testEnv[key] === undefined);
    throw new Error(`[test-env] 필수 환경 변수가 없습니다: ${missing.join(', ')}`);
  }
  return { test: new URL(test), migration: new URL(migration) };
}

function withDatabase(base: URL, dbName: string, credentials: URL): string {
  const url = new URL(base);
  url.username = credentials.username;
  url.password = credentials.password;
  url.pathname = `/${dbName}`;
  return url.toString();
}

// owner 계정(DDL·DB 생성): `DATABASE_MIGRATION_URL`의 자격 증명 + `TEST_DATABASE_URL`의 호스트·포트.
export function ownerUrlFor(dbName: string, testEnv: TestEnv = loadTestEnv()): string {
  const { test, migration } = requireDbUrls(testEnv);
  return withDatabase(test, dbName, migration);
}

// 앱 계정(DML만, D-174): `TEST_DATABASE_URL`의 자격 증명.
export function appUrlFor(dbName: string, testEnv: TestEnv = loadTestEnv()): string {
  const { test } = requireDbUrls(testEnv);
  return withDatabase(test, dbName, test);
}
