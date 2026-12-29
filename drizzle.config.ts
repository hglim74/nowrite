// drizzle-kit 설정(07 12.2). owner 계정으로 접속한다(D-174). 로더 분리 근거는 D-279.
import { defineConfig } from 'drizzle-kit';

import { readMigrationEnv } from './src/server/config/migration-env';

const { DATABASE_MIGRATION_URL: url } = readMigrationEnv();

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './src/db/migrations',
  dialect: 'postgresql',
  dbCredentials: { url },
  casing: 'snake_case',
  strict: true,
  verbose: true,
});
