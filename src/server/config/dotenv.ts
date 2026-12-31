import 'server-only';

// .env 읽기(D-248). 부작용 없는 모듈이라 env.ts와 migration-env.ts(D-279)가 함께 쓴다. 상대 경로 import만 쓴다.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv as parseDotEnv } from 'node:util';

// tsx·워커·drizzle-kit은 .env를 자동으로 읽지 않으므로 없는 키만 채운다(D-248).
export function loadDotEnvFile(path = '.env'): void {
  if (process.env.VITEST !== undefined || !existsSync(/*turbopackIgnore: true*/ path)) return;
  const parsed = parseDotEnv(readFileSync(/*turbopackIgnore: true*/ path, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined && process.env[key] === undefined) process.env[key] = value;
  }
}
