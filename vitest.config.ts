// Vitest 설정(14 2.1). unit 프로젝트는 I/O 금지(no-io), integration 프로젝트는 fork별 복제 DB(14 2.2)를 쓴다.
// 두 프로젝트 모두 공급자를 테스트 파일 실행 전에 fake로 강제한다.
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// 공급자 값은 셸 환경 변수만 보고 없으면 fake/none을 쓴다(D-300). `.env`의 개발용 값은 쓰지 않는다.
// assert-fake globalSetup이 이 값을 검사하므로 `LLM_PROVIDER=anthropic pnpm test`는 즉시 실패한다.
const providerEnv = () => ({
  LLM_PROVIDER: process.env.LLM_PROVIDER ?? 'fake',
  WEB_SEARCH_PROVIDER: process.env.WEB_SEARCH_PROVIDER ?? 'fake',
  EMBEDDING_PROVIDER: process.env.EMBEDDING_PROVIDER ?? 'fake',
  PLAGIARISM_PROVIDER: process.env.PLAGIARISM_PROVIDER ?? 'none',
});

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Next 밖에서는 server-only가 throw하므로 패키지의 빈 모듈로 바꾼다(01 3.3-5, D-698).
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    // 커버리지 보고만 한다(14 9.3-7). 9.4 임계값은 DoW-6에 따라 T-607에서 `thresholds`로 켠다(D-318).
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      reportsDirectory: 'coverage',
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts', 'tests/prompts/**/*.test.ts'],
          environment: 'node',
          pool: 'threads',
          globalSetup: ['tests/helpers/assert-fake.ts'],
          setupFiles: ['tests/helpers/no-io.ts'],
          // env.ts는 import 시 process.env를 검증하므로 최소 유효값을 둔다(D-258). 접속은 no-io가 막는다.
          env: {
            APP_BASE_URL: 'http://localhost:3000',
            DATABASE_URL: 'postgres://nowrite_app:nowrite_app@localhost:5432/nowrite_test',
            REDIS_URL: 'redis://localhost:6379/0',
            ...providerEnv(),
          },
        },
      },
      {
        extends: true,
        test: {
          name: 'integration',
          include: ['tests/integration/**/*.test.ts'],
          environment: 'node',
          // fork마다 VITEST_POOL_ID(1..4)로 nowrite_test_<id>를 쓴다(D-305). WORKER_DB_COUNT와 같아야 한다.
          pool: 'forks',
          maxWorkers: 4,
          // assert-fake가 먼저 실패해야 DB를 건드리지 않는다.
          globalSetup: ['tests/helpers/assert-fake.ts', 'tests/helpers/integration-global.ts'],
          // DATABASE_URL·REDIS_URL은 setupFile이 fork별로 채운다.
          setupFiles: ['tests/helpers/integration-setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
          env: {
            NODE_ENV: 'test',
            APP_BASE_URL: 'http://localhost:3000',
            ...providerEnv(),
          },
        },
      },
    ],
  },
});
