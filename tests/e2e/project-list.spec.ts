// 프로젝트 목록 화면(11 5.1, 03 FR-104·108). 다른 스펙이 만든 프로젝트와 섞이지 않도록 이 스펙 전용 소유자를 시드한다.
// 프로젝트는 실서버 API(P-01·P-05)로 만든다. input_filter 핸들러(T-301) 전이라 P-01이 등록한 작업이 `queued`로 남아
// 보관 가드(PROJECT_HAS_ACTIVE_JOBS)에 걸리므로, DB 제약을 지키는 UPDATE로 끝난 작업으로 만든다(D-719와 같은 예외, D-731).
import type { Browser, Page } from '@playwright/test';
import { Client } from 'pg';
import { uuidv7 } from 'uuidv7';

import { hashPassword } from '../../src/server/domain/auth/password';
import { appUrlFor } from '../helpers/test-env';
import { E2E_BASE_URL, E2E_DB } from './e2e-env';
import { expect, test } from './fixtures';

const runTag = (Date.now() % 250) + 1;
const OWNER_LOGIN_ID = `e2e-list-${String(Date.now())}`;
const OWNER_PASSWORD = 'e2e-list-password-123';
const headers = { origin: E2E_BASE_URL };

let ipSeq = 0;

async function withDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: appUrlFor(E2E_DB) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

test.beforeAll(async () => {
  const passwordHash = await hashPassword(OWNER_PASSWORD);
  await withDb((client) =>
    client.query('insert into users (id, login_id, password_hash) values ($1, $2, $3)', [
      uuidv7(),
      OWNER_LOGIN_ID,
      passwordHash,
    ]),
  );
});

async function loggedInPage(browser: Browser): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': `198.19.${String(runTag)}.${String(ipSeq)}` },
  });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('아이디').fill(OWNER_LOGIN_ID);
  await page.getByLabel('비밀번호').fill(OWNER_PASSWORD);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  return page;
}

async function createProject(page: Page, title: string): Promise<string> {
  const res = await page.request.post('/api/projects', {
    headers,
    data: { title, genreTemplate: 'wuxia', keywords: ['회귀'], totalEpisodes: 120 },
  });
  expect(res.status()).toBe(201);
  const { project } = (await res.json()) as { project: { id: string } };
  await withDb((client) =>
    client.query(
      `update jobs set status = 'succeeded', started_at = now(), finished_at = now()
         where project_id = $1 and type = 'input_filter' and status in ('queued', 'running')`,
      [project.id],
    ),
  );
  return project.id;
}

const cards = (page: Page) => page.getByTestId('project-card');

test.describe.configure({ mode: 'serial' });

test('GWT-104-1 AC-104-1 진행 중 2개·보관 1개 → 진행 중 탭 카드 2개(최근 수정순), 보관됨 탭 카드 1개', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await expect(page.getByText('아직 프로젝트가 없습니다')).toBeVisible();
  await expect(page.getByRole('link', { name: '첫 프로젝트 만들기' })).toHaveAttribute(
    'href',
    '/projects/new',
  );

  const archivedId = await createProject(page, '보관할 작품');
  await createProject(page, '먼저 만든 작품');
  await createProject(page, '나중에 만든 작품');
  const archive = await page.request.post(`/api/projects/${archivedId}/archive`, { headers });
  expect(archive.status()).toBe(200);

  await page.reload();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).getByRole('heading')).toHaveText(['나중에 만든 작품', '먼저 만든 작품']);
  const first = cards(page).first();
  await expect(first).toContainText('무협 · 총 120화');
  await expect(first).toContainText('확정 0화 · 승인 0/6');
  await expect(first.getByTestId('gate-label')).toHaveText('◔ 기획 중');
  await expect(first).toContainText('방금 전 수정');
  await expect(page.getByRole('tab', { name: /진행 중 \(2\)/ })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  await page.getByRole('tab', { name: /보관됨/ }).click();
  await expect(page).toHaveURL(/\/projects\?tab=archived$/);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('보관할 작품');
  await expect(cards(page).first()).toContainText('보관됨');

  // 카드 전체가 문서 보드 링크다.
  await expect(cards(page).first().getByRole('link')).toHaveAttribute(
    'href',
    `/projects/${archivedId}`,
  );
});

test('AC-108-1 AC-108-4 카드에서 보관 → 보관됨 탭으로 이동, 보관 해제 → 진행 중 탭으로 복귀', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await expect(cards(page)).toHaveCount(2);

  await page.getByRole('button', { name: '먼저 만든 작품 보관' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toContainText('보관하면 읽기 전용이 됩니다. 저작권 검토 기록은 보존됩니다.');
  await dialog.getByRole('button', { name: '보관', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).getByRole('heading')).toHaveText(['나중에 만든 작품']);

  await page.getByRole('tab', { name: /보관됨/ }).click();
  await expect(cards(page)).toHaveCount(2);

  await page.getByRole('button', { name: '먼저 만든 작품 보관 해제' }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: '보관 해제', exact: true })
    .click();
  await expect(page.getByRole('alertdialog')).toBeHidden();
  await expect(cards(page)).toHaveCount(1);

  await page.getByRole('tab', { name: /진행 중/ }).click();
  await expect(cards(page)).toHaveCount(2);
  // 보관 해제도 프로젝트 행을 바꾸므로 맨 앞으로 온다(FR-104 최근 수정순).
  await expect(cards(page).first()).toContainText('먼저 만든 작품');
});

test('11 5.1 로그아웃 → 마법사 임시본 삭제 후 /login', async ({ browser }) => {
  const page = await loggedInPage(browser);
  await page.evaluate(() => {
    window.sessionStorage.setItem('nowrite:wizard', '{}');
    window.localStorage.setItem('nowrite:draft:x', 'y');
  });
  await page.getByRole('button', { name: '로그아웃' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const left = await page.evaluate(() => ({
    wizard: window.sessionStorage.getItem('nowrite:wizard'),
    draft: window.localStorage.getItem('nowrite:draft:x'),
  }));
  expect(left).toEqual({ wizard: null, draft: null });
});
