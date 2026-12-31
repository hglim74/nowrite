import 'server-only';

// 마이그레이션 전용 환경 변수 검증(01 9장, D-174, D-279). drizzle-kit 로더용이라 상대 경로 import만 쓰고 env.ts 전체 검증은 돌리지 않는다.
import { z } from 'zod';

import { err, ok, type Result } from '../../lib/result';
import { loadDotEnvFile } from './dotenv';
import type { EnvIo, EnvSource } from './env';

export interface MigrationEnv {
  DATABASE_MIGRATION_URL: string;
}

const localeError = z.locales.ko().localeError;
// 프로토콜 규칙은 env.ts postgresUrl과 같다.
const migrationUrl = z.url({ protocol: /^postgres(ql)?$/ });

// 실패 시 "<NAME>: <사유>" 목록을 돌려준다. 값은 넣지 않는다(NFR-404).
export function parseMigrationEnv(source: EnvSource): Result<MigrationEnv, string[]> {
  const value = source.DATABASE_MIGRATION_URL;
  // 빈 문자열은 값 없음으로 본다(D-249).
  if (value === undefined || value === '') {
    return err(['DATABASE_MIGRATION_URL: 필수 값이 없습니다']);
  }
  const parsed = migrationUrl.safeParse(value, { error: localeError });
  if (parsed.success) return ok({ DATABASE_MIGRATION_URL: parsed.data });

  const reasons = [...new Set(parsed.error.issues.map((issue) => issue.message))];
  return err([`DATABASE_MIGRATION_URL: ${reasons.join(', ')}`]);
}

export function loadMigrationEnv(
  source: EnvSource,
  io: EnvIo = { exit: (code) => process.exit(code), stderr: process.stderr },
): MigrationEnv {
  const result = parseMigrationEnv(source);
  if (result.ok) return result.value;

  const lines = result.error.map((line) => `- ${line}`).join('\n');
  io.stderr.write(`[env] 환경 변수 검증 실패\n${lines}\n`);
  io.exit(1);
  // exit가 반환하는 테스트 대역에 대비한다.
  throw new Error('[env] 환경 변수 검증 실패');
}

// drizzle.config.ts 진입점: .env의 없는 키를 채운 뒤 process.env를 검증한다.
export function readMigrationEnv(): MigrationEnv {
  loadDotEnvFile();
  return loadMigrationEnv(process.env);
}
