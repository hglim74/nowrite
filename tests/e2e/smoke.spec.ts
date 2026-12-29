// E2E 기반 확인(14 7.1, T-007①). 웹 서버·워커·복제 DB·Redis가 함께 동작하는지만 본다.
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

test('T-007① 홈 화면 → 200 렌더', async ({ page }) => {
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  await expect(page.locator('main')).toBeVisible();
});
