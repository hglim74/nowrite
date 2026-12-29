// 최소 설정(D-246). integration 프로젝트, tests/helpers, 커버리지는 T-007에서 확장한다.
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
          // env.ts는 import 시 process.env를 검증하므로 최소 유효값을 둔다(D-258).
          env: {
            APP_BASE_URL: 'http://localhost:3000',
            DATABASE_URL: 'postgres://nowrite_app:nowrite_app@localhost:5432/nowrite_test',
            REDIS_URL: 'redis://localhost:6379/0',
            LLM_PROVIDER: 'fake',
            WEB_SEARCH_PROVIDER: 'fake',
            EMBEDDING_PROVIDER: 'fake',
          },
        },
      },
    ],
  },
});
