import vitest from '@vitest/eslint-plugin';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import playwright from 'eslint-plugin-playwright';
import tseslint from 'typescript-eslint';

import nowrite from './eslint-rules/index.mjs';

// 01 7.2·7.8, D-211. eslint-config-next/typescript는 @typescript-eslint 플러그인 중복 정의를 피하려고 쓰지 않는다.
export default defineConfig([
  globalIgnores([
    '.next/**',
    'out/**',
    'dist/**',
    'build/**',
    'node_modules/**',
    'next-env.d.ts',
    'spec/**',
    'task/**',
    '.claude-*-logs/**',
    '.model-cache/**',
    'coverage/**',
    'reports/**',
    // no-unscoped-select 위반 예제 픽스처. 회귀 테스트가 ignore: false로 직접 검사한다(14 9.3-3).
    'tests/fixtures/eslint/**',
  ]),
  // next 설정의 files에 .cjs가 없어 import 플러그인이 빠지므로 .dependency-cruiser.cjs도 검사하도록 더한다(D-324).
  ...nextVitals.map((config) =>
    config.name === 'next' ? { ...config, files: [...(config.files ?? []), '**/*.cjs'] } : config,
  ),
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': 'error',
      'import/order': [
        'error',
        {
          groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index']],
          pathGroups: [{ pattern: '@/**', group: 'internal' }],
          'newlines-between': 'always',
        },
      ],
    },
  },
  // 01 7.7·7.8, 12 5.8 NFR-409, D-473. 조회는 @/db/owner-scope 헬퍼를 거쳐 owner_id 조건을 강제한다.
  // 헬퍼 자체와 auth 리포지토리(users·sessions는 소유자 컬럼이 없다, 07 1.1)는 제외하고, tests/**는 검증용 직접 조회를 허용한다.
  {
    files: ['src/**/*.{ts,tsx}', 'worker/**/*.ts', 'scripts/**/*.ts'],
    ignores: ['src/db/owner-scope.ts', 'src/server/domain/auth/repository.ts'],
    plugins: { nowrite },
    rules: {
      'nowrite/no-unscoped-select': 'error',
    },
  },
  // 01 3.3-5·7.4, D-569·D-698. src/server 파일은 첫 줄에 import 'server-only'를 둔다. 클라이언트 폼이 import하는
  // 도메인 schemas.ts, 클라이언트 SSE 구독이 import하는 events/schemas.ts(D-702)와 next.config.ts가 Next 밖 Node에서
  // 로드하는 security-headers.ts는 예외이고,
  // 반대로 server-only를 import하지 못하게 막는다.
  {
    files: ['src/server/**/*.{ts,tsx}'],
    ignores: [
      'src/server/domain/*/schemas.ts',
      'src/server/events/schemas.ts',
      'src/server/http/security-headers.ts',
    ],
    plugins: { nowrite },
    rules: {
      'nowrite/server-only-first': 'error',
    },
  },
  {
    files: [
      'src/server/domain/*/schemas.ts',
      'src/server/events/schemas.ts',
      'src/server/http/security-headers.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'server-only',
              message:
                'schemas.ts(클라이언트 폼·SSE 구독)·security-headers.ts(next.config.ts)는 server-only를 import하지 않는다(01 7.4, D-698·D-702).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['tests/**'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  // 14 9.3-3, 14 1.1-5. 건너뛰기·단독 실행 테스트는 금지한다.
  {
    files: ['tests/**/*.test.ts'],
    plugins: { vitest },
    rules: {
      'vitest/no-disabled-tests': 'error',
      'vitest/no-focused-tests': 'error',
    },
  },
  {
    files: ['tests/e2e/**/*.spec.ts'],
    plugins: { playwright },
    rules: {
      'playwright/no-skipped-test': 'error',
      'playwright/no-focused-test': 'error',
    },
  },
  {
    files: ['scripts/**'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },
]);
