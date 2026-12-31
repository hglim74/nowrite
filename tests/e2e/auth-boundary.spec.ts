// 페이지 인증 경계(NFR-401, 14 5.1, D-635). `src/app/**/page.tsx`를 파일 시스템에서 모아 무세션 요청이
// `/login`으로 리다이렉트되는지 실서버로 확인한다. 허용 목록은 아래 상수 한 곳에만 둔다(D-450).
import { existsSync } from 'node:fs';
import path from 'node:path';

import { APP_ROOT, collectPageRoutes } from '../helpers/route-list';
import { expect, test } from './fixtures';

const PUBLIC_PAGES = ['/login'];

const pages = collectPageRoutes();
const protectedPages = pages.filter((page) => !PUBLIC_PAGES.includes(page.url));

test('NFR-401 D-450: 수집한 페이지가 1개 이상이고 허용 목록 페이지가 모두 실제 파일로 있다', () => {
  expect(protectedPages.length).toBeGreaterThan(0);
  for (const publicPage of PUBLIC_PAGES) {
    expect(pages.some((page) => page.url === publicPage && existsSync(page.file))).toBe(true);
  }
  // 라우트 그룹을 뺀 URL이 겹치면 수집 규칙이 틀린 것이다.
  expect(new Set(pages.map((page) => page.url)).size).toBe(pages.length);
  expect(pages.every((page) => page.file.startsWith(APP_ROOT + path.sep))).toBe(true);
});

for (const page of protectedPages) {
  test(`NFR-401 무세션 페이지 ${page.pattern} → /login 리다이렉트`, async ({ request }) => {
    const first = await request.get(page.url, { maxRedirects: 0 });
    expect(first.status()).toBeGreaterThanOrEqual(300);
    expect(first.status()).toBeLessThan(400);

    const final = await request.get(page.url);
    expect(final.status()).toBe(200);
    expect(new URL(final.url()).pathname).toBe('/login');
  });
}

test('NFR-401 11 2.1: 무세션 /projects?tab=a 직접 접근 → /login?next=<원래 경로>', async ({
  page,
}) => {
  await page.goto('/projects?tab=a');

  const url = new URL(page.url());
  expect(url.pathname).toBe('/login');
  expect(url.search).toBe(`?next=${encodeURIComponent('/projects?tab=a')}`);
  await expect(page.getByRole('heading', { name: 'NoWrite' })).toBeVisible();
});

test('NFR-401 11 2.1: 무세션 / → /projects → /login?next=%2Fprojects', async ({ page }) => {
  await page.goto('/');

  expect(page.url()).toMatch(/\/login\?next=%2Fprojects$/);
});
