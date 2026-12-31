// E2E 기반 확인(14 7.1, T-007①·T-009①). 웹 서버·워커·복제 DB·Redis와 UI 기반(shadcn Button)이 함께 동작하는지만 본다.
import { expect, test } from './fixtures';

test('A-04 T-007① E2E 서버 기동 → /api/health 200, db·redis true, worker ok', async ({
  request,
}) => {
  // 하트비트는 워커 시작 직후 기록되지만 첫 요청과 경주할 수 있어 폴링한다.
  await expect
    .poll(
      async () => {
        const response = await request.get('/api/health');
        return { status: response.status(), body: (await response.json()) as unknown };
      },
      { timeout: 20_000 },
    )
    .toMatchObject({ status: 200, body: { status: 'ok', db: true, redis: true, worker: 'ok' } });
});

test('T-007① 홈 화면 → 무세션이면 /login 렌더', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/login');
  await expect(page.locator('main')).toBeVisible();
});

// D-636: `/`가 리다이렉트로 바뀌어 Button 스모크를 로그인 화면의 "로그인" 버튼으로 옮겼다.
test('T-009① 로그인 화면 → shadcn Button 렌더(lang=ko)', async ({ page }) => {
  await page.goto('/login');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko');
  const button = page.getByRole('button', { name: '로그인' });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute('data-slot', 'button');
});
