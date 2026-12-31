// L 수준 LLM 회귀 설정(14 1.2·3.5). 실제 Claude API를 호출하므로 CI와 `pnpm test`·`pnpm test:integration`에서 제외한다.
// 실제 공급자를 쓰는 것이 목적이라 assert-fake·no-io를 걸지 않는다. 실행: `pnpm exec vitest run --config vitest.llm.config.ts`.
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Next 밖에서는 server-only가 throw하므로 패키지의 빈 모듈로 바꾼다(01 3.3-5, D-698).
      'server-only': fileURLToPath(new URL('./node_modules/server-only/empty.js', import.meta.url)),
    },
  },
  test: {
    name: 'llm',
    include: [
      'tests/llm-eval/**/*.test.ts',
      'tests/llm-injection/**/*.test.ts',
      'tests/llm-smoke/**/*.test.ts',
    ],
    environment: 'node',
    // 평가 세트·스모크는 T-310 등에서 추가된다. 그 전에는 테스트 0개로 통과한다.
    passWithNoTests: true,
    // 실제 API 호출은 응답이 느리다.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
