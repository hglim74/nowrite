// 로그인 화면 흐름(11 5.0, 08 3.1 A-01). global-setup이 시드한 소유자로 실서버에 로그인한다.
// 오류 줄은 폼 안의 role=alert다(Next 라우트 안내 요소도 role=alert라 범위를 좁힌다). 로그인 실패 제한은 IP별이라(D-452) 테스트마다 다른 `X-Forwarded-For`를 붙여 서로의 카운터를 나눈다.
import type { Browser, Page } from '@playwright/test';

import { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, expect, test } from './fixtures';

const INVALID_CREDENTIALS_MESSAGE = '아이디 또는 비밀번호가 올바르지 않습니다.';

let ipSeq = 0;
// 실행마다 다른 대역을 쓰면 재시도(retries)도 새 카운터에서 시작한다.
const runTag = Date.now() % 250;

async function newPage(browser: Browser): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': `198.51.${String(runTag)}.${String(ipSeq)}` },
  });
  return context.newPage();
}

async function submitLogin(page: Page, password: string): Promise<void> {
  await page.getByLabel('아이디').fill(E2E_OWNER_LOGIN_ID);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인' }).click();
}

test('11 5.0 A-01 INVALID_CREDENTIALS: 틀린 비밀번호 → 오류 줄에 08 6.2 문구, /login 유지', async ({
  browser,
}) => {
  const page = await newPage(browser);
  await page.goto('/login');

  await submitLogin(page, 'wrong-password-000');

  await expect(page.locator('form').getByRole('alert')).toHaveText(INVALID_CREDENTIALS_MESSAGE);
  expect(new URL(page.url()).pathname).toBe('/login');
  await expect(page.getByRole('button', { name: '로그인' })).toBeEnabled();
});

test('11 5.0 A-01: 맞는 비밀번호 → /projects 이동', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/login');

  await submitLogin(page, E2E_OWNER_PASSWORD);

  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole('heading', { name: '프로젝트' })).toBeVisible();
});

test('11 5.0 A-01: 무세션 /projects?tab=a → 로그인 → next 경로 유지', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/projects?tab=a');
  await expect(page).toHaveURL(/\/login\?next=/);

  await submitLogin(page, E2E_OWNER_PASSWORD);

  await expect(page).toHaveURL(/\/projects\?tab=a$/);
});

test('11 5.0: 로그인 상태에서 /login → /projects 리다이렉트', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/login');
  await submitLogin(page, E2E_OWNER_PASSWORD);
  await expect(page).toHaveURL(/\/projects$/);

  await page.goto('/login');

  await expect(page).toHaveURL(/\/projects$/);
});

test('11 5.0 NFR-406: next=//evil.com → 로그인 뒤 /projects(같은 출처만)', async ({ browser }) => {
  const page = await newPage(browser);
  await page.goto('/login?next=//evil.com');

  await submitLogin(page, E2E_OWNER_PASSWORD);

  await expect(page).toHaveURL(/\/projects$/);
  expect(new URL(page.url()).host).toBe(new URL(test.info().project.use.baseURL ?? '').host);
});

test('11 5.0 NFR-403 TOO_MANY_LOGIN_ATTEMPTS: 5회 실패 → 429 카운트다운, 버튼 비활성', async ({
  browser,
}) => {
  const page = await newPage(browser);
  await page.goto('/login');
  const alert = page.locator('form').getByRole('alert');
  const button = page.getByRole('button', { name: '로그인' });
  const lockedText = /^로그인 시도가 너무 많습니다\. \d{2}:\d{2} 후 다시 시도하세요$/;

  // 한도에 닿는 실패가 401인지 429인지와 상관없이 잠김 문구가 보일 때까지 실패를 쌓는다(최대 6회).
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await expect(button).toBeEnabled();
    await submitLogin(page, `wrong-password-${String(attempt)}00`);
    await expect(alert).not.toBeEmpty();
    if (lockedText.test((await alert.textContent()) ?? '')) break;
  }

  await expect(alert).toHaveText(lockedText);
  await expect(button).toBeDisabled();
  const before = await alert.textContent();
  await expect(alert).not.toHaveText(before ?? '', { timeout: 5_000 });
  await expect(alert).toHaveText(lockedText);
});
