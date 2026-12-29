// Playwright 설정(14 7.1, D-306). `pnpm build`를 먼저 실행해 두고 웹 서버·워커를 production 모드로 띄운다.
// 서버 두 개는 템플릿 복제 DB `nowrite_e2e`와 같은 Redis 서버의 DB 14번(개발 하트비트 키와 분리)을 쓴다.
import { defineConfig, devices } from '@playwright/test';

import { assertFakeProviders } from './tests/helpers/assert-fake';
import { appUrlFor, loadTestEnv } from './tests/helpers/test-env';

// 공급자 값은 셸 환경 변수만 보고 없으면 fake/none을 쓴다(vitest.config.ts와 같음, D-300).
process.env.LLM_PROVIDER ??= 'fake';
process.env.WEB_SEARCH_PROVIDER ??= 'fake';
process.env.EMBEDDING_PROVIDER ??= 'fake';
process.env.PLAGIARISM_PROVIDER ??= 'none';
// Playwright는 webServer(플러그인)를 globalSetup보다 먼저 띄우므로 공급자 검사는 설정을 읽는 시점에 한다.
// 순수 검사라 워커 프로세스가 설정을 다시 읽어도 부작용이 없다. `LLM_PROVIDER=anthropic pnpm test:e2e`는 서버 기동 전에 실패한다.
assertFakeProviders(process.env);

const PORT = 3100;
const BASE_URL = `http://localhost:${String(PORT)}`;
const E2E_DB = 'nowrite_e2e';
const E2E_REDIS_DB = '14';

function e2eRedisUrl(): string {
  const url = loadTestEnv().REDIS_URL;
  if (url === undefined) throw new Error('[playwright] 필수 환경 변수가 없습니다: REDIS_URL');
  const parsed = new URL(url);
  parsed.pathname = `/${E2E_REDIS_DB}`;
  return parsed.toString();
}

// 서버 프로세스에는 네트워크 가드를 걸 수 없으므로 셸 값과 상관없이 fake 공급자로 고정한다(14 1.1-1).
// `.env`는 Next·워커가 없는 키만 채우므로 여기 값이 우선한다.
const serverEnv = {
  NODE_ENV: 'production',
  APP_BASE_URL: BASE_URL,
  DATABASE_URL: appUrlFor(E2E_DB),
  REDIS_URL: e2eRedisUrl(),
  LLM_PROVIDER: 'fake',
  WEB_SEARCH_PROVIDER: 'fake',
  EMBEDDING_PROVIDER: 'fake',
  PLAGIARISM_PROVIDER: 'none',
};

export default defineConfig({
  testDir: 'tests/e2e',
  // .only 금지(14 1.1-5)
  forbidOnly: !!process.env.CI,
  workers: 1,
  retries: 1,
  reporter: 'list',
  globalSetup: './tests/e2e/global-setup.ts',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'web',
      command: `pnpm start --port ${String(PORT)}`,
      // DB는 globalSetup이 서버 기동 뒤에 복제하므로 준비 확인은 DB를 쓰지 않는 홈 화면으로 한다.
      url: BASE_URL,
      env: serverEnv,
      timeout: 120_000,
      reuseExistingServer: !process.env.CI,
    },
    {
      name: 'worker',
      command: 'pnpm start:worker',
      // 워커는 포트가 없어 시작 로그로 준비를 판단한다(D-298 `worker.started`).
      wait: { stdout: /"event":"worker\.started"/ },
      env: serverEnv,
      timeout: 60_000,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 35_000 },
    },
  ],
});
