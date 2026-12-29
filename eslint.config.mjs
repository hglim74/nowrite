import vitest from '@vitest/eslint-plugin';
import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import playwright from 'eslint-plugin-playwright';
import tseslint from 'typescript-eslint';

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
