// 문서 보드·프로젝트 설정 시트(11 5.3·5.3.1·2.4, 03 FR-106·141·150·151). 문서 버전은 실서버 API(P-01·D-04)로 만들고,
// 승인·stale 상태는 E2E DB에 DB 제약을 지키는 UPDATE로 만든다(D-719와 같은 예외). AC-150-2는 같은 UPDATE 뒤
// 승인 서비스가 커밋 후 발행하는 것과 같은 `entity.updated`를 프로젝트 스트림에 XADD해 SSE 반영 시간을 잰다(D-732).
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { Redis } from 'ioredis';
import { Client } from 'pg';

import { appUrlFor } from '../helpers/test-env';
import { E2E_BASE_URL, E2E_DB, e2eRedisUrl } from './e2e-env';
import { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, expect, test } from './fixtures';

let ipSeq = 0;
const runTag = (Date.now() % 250) + 1;

async function loggedInPage(browser: Browser): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    viewport: { width: 1_440, height: 900 },
    extraHTTPHeaders: { 'x-forwarded-for': `198.19.${String(runTag)}.${String(ipSeq)}` },
  });
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('아이디').fill(E2E_OWNER_LOGIN_ID);
  await page.getByLabel('비밀번호').fill(E2E_OWNER_PASSWORD);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  return page;
}

const headers = { origin: E2E_BASE_URL };

async function createProject(request: APIRequestContext): Promise<string> {
  const res = await request.post('/api/projects', {
    headers,
    data: { genreTemplate: 'wuxia', keywords: ['복수'], title: '귀환한 검성의 복수' },
  });
  expect(res.status()).toBe(201);
  const { project } = (await res.json()) as { project: { id: string } };
  return project.id;
}

async function saveContent(
  request: APIRequestContext,
  projectId: string,
  docType: string,
  content: string,
): Promise<string> {
  const res = await request.put(`/api/projects/${projectId}/documents/${docType}/content`, {
    headers,
    data: { content },
  });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { version: { id: string } };
  return body.version.id;
}

async function withDb<T>(fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: appUrlFor(E2E_DB) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

// 현재 버전을 승인본으로 만든다(02 2.1 documents_approved_current_ck).
async function approveCurrent(projectId: string, types: readonly string[]): Promise<string[]> {
  return withDb(async (client) => {
    const res = await client.query<{ id: string }>(
      `update documents d set status = 'approved', approved_version_id = v.id, approved_content_hash = v.content_hash
         from document_versions v where v.id = d.current_version_id and d.project_id = $1
          and d.type = any($2::document_type[])
       returning d.id`,
      [projectId, types],
    );
    return res.rows.map((row) => row.id);
  });
}

// J7(워커, fake LLM)이 project_input 보고서를 남길 때까지 P-03을 다시 읽는다.
async function waitInputFilterWarn(request: APIRequestContext, projectId: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/projects/${projectId}`);
        const body = (await res.json()) as { project: { inputFilter: { verdict: string | null } } };
        return body.project.inputFilter.verdict;
      },
      { timeout: 30_000 },
    )
    .toBe('warn');
}

const card = (page: Page, docType: string) =>
  page.locator(`[data-testid="document-card"][data-doc-type="${docType}"]`);

test('GWT-150-1 AC-150-1 AC-151-1: ① approved, ②③ 버전 없음 → ② "AI 생성", ③ "② 승인 후 가능"(비활성), 게이트 닫힘 배너', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'project_brief', '## 작품 개요\n복수극');
  await approveCurrent(projectId, ['project_brief']);

  await page.goto(`/projects/${projectId}`);
  await expect(card(page, 'project_brief').getByTestId('status-badge')).toHaveText('승인됨');
  await expect(card(page, 'project_brief').getByTestId('version-line')).toHaveText(
    'v1 · 승인본 v1',
  );
  await expect(
    card(page, 'worldbuilding').getByRole('button', { name: '② 세계관 설정 AI 생성' }),
  ).toBeEnabled();
  const blocked = card(page, 'characters').getByRole('button', { name: /② 승인 후 가능/ });
  await expect(blocked).toBeDisabled();
  await expect(
    card(page, 'style_guide').getByRole('button', { name: /③ 승인 후 가능/ }),
  ).toBeDisabled();
  await expect(page.getByTestId('approval-count')).toHaveText('승인 1/6');
  await expect(page.locator('[data-banner="gate"]')).toContainText(
    '기획 문서 6종을 모두 승인하면 회차 작성을 시작할 수 있습니다 (남은 문서: ② 초안, ③ 초안, ④ 초안, ⑤ 초안, ⑥ 초안)',
  );
});

test('FR-150 AC-105-2: 생성 직후 보드는 카드 6개, ① 카드 강조와 "여기서 시작하세요" 안내', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);

  await page.goto(`/projects/${projectId}`);
  await expect(page.getByTestId('document-card')).toHaveCount(6);
  await expect(card(page, 'project_brief')).toContainText('여기서 시작하세요');
  await expect(card(page, 'project_brief').getByTestId('version-line')).toHaveText('버전 없음');
  await expect(page.getByTestId('project-header-title')).toContainText('귀환한 검성의 복수 (무협)');
});

test('GWT-141-1 AC-141-1: ③ stale(upstream_changed, source=②) → 카드 "②(세계관 설정)" 문구, 재검토 → "무엇이 바뀌었나" = ② basis ↔ 현재 승인', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  const world: string[] = [];
  for (const n of [1, 2, 3]) {
    world.push(
      await saveContent(page.request, projectId, 'worldbuilding', `## 세계관\n판본 ${String(n)}`),
    );
  }
  await saveContent(page.request, projectId, 'characters', '## 인물\n서윤');
  await approveCurrent(projectId, ['worldbuilding', 'characters']);
  await withDb(async (client) => {
    await client.query(
      `update documents set status = 'stale', stale_reason = 'upstream_changed',
              stale_source_document_type = 'worldbuilding', basis = $2::jsonb
        where project_id = $1 and type = 'characters'`,
      [projectId, JSON.stringify({ project_settings_rev: 1, worldbuilding: world[0] })],
    );
  });

  await page.goto(`/projects/${projectId}`);
  const stale = card(page, 'characters');
  await expect(stale.getByTestId('status-badge')).toHaveText('재검토 필요');
  await expect(stale.getByTestId('stale-line')).toHaveText('②(세계관 설정)이 새 내용으로 승인됨');
  // ①이 승인되지 않아 해소 순서 안내는 ①을 먼저 가리킨다(03 FR-142).
  await expect(stale.getByTestId('resolution-hint')).toHaveText('① 해소 후 처리할 수 있습니다');
  await stale.getByRole('link', { name: '③ 인물 설정 재검토' }).click();

  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/documents/characters$`));
  await page.getByRole('link', { name: '무엇이 바뀌었나' }).click();
  await expect(page).toHaveURL(/\/documents\/worldbuilding\?compare=/);
  await expect(page.getByTestId('diff-header-left')).toContainText('v1 ·');
  await expect(page.getByTestId('diff-header-right')).toContainText('v3 ·');
});

test('AC-150-2: SSE entity.updated(document) 수신 후 2초 이내 ① 배지가 "승인됨"으로 바뀐다', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'project_brief', '## 작품 개요\n복수극');

  await page.goto(`/projects/${projectId}`);
  await expect(page.getByText('● 실시간 연결')).toBeVisible({ timeout: 10_000 });
  const badge = card(page, 'project_brief').getByTestId('status-badge');
  await expect(badge).toHaveText('초안');

  const [documentId] = await approveCurrent(projectId, ['project_brief']);
  const redis = new Redis(e2eRedisUrl(), { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    const envelope = {
      v: 1,
      projectId,
      occurredAt: new Date().toISOString(),
      data: {
        entityType: 'document',
        entityId: documentId,
        docType: 'project_brief',
        status: 'approved',
        prevStatus: 'draft',
        cause: { kind: 'user' },
      },
    };
    await redis.xadd(
      `nowrite:events:${projectId}`,
      '*',
      'type',
      'entity.updated',
      'envelope',
      JSON.stringify(envelope),
    );
  } finally {
    redis.disconnect();
  }
  await expect(badge).toHaveText('승인됨', { timeout: 2_000 });
  await expect(page.getByTestId('approval-count')).toHaveText('승인 1/6', { timeout: 2_000 });
});

test('FR-106 FR-107: 설정 시트에서 ① 입력 설정을 바꾸면 리비전 안내, ① 승인 상태면 확인 모달 뒤 저장하고 ① 재검토 필요', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'project_brief', '## 작품 개요\n복수극');
  await approveCurrent(projectId, ['project_brief']);

  await page.goto(`/projects/${projectId}`);
  await page.getByRole('link', { name: '프로젝트 설정' }).click();
  await expect(page).toHaveURL(/\?panel=settings$/);
  const sheet = page.getByRole('dialog', { name: '프로젝트 설정' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('privacy-full')).toContainText('Anthropic Claude API');
  // ④⑤ 버전이 없으면 총 회차를 바꿀 수 있다(03 FR-107).
  await expect(sheet.getByLabel('총 회차 (1~500화)')).toBeEnabled();

  await sheet.getByLabel('기획 메모').fill('주인공은 복수를 포기하지 않는다');
  await expect(sheet.getByTestId('settings-rev-notice')).toHaveText(
    '저장하면 설정 리비전이 올라갑니다.',
  );
  await sheet.getByRole('button', { name: '설정 저장' }).click();
  const confirm = page.getByRole('alertdialog', { name: '설정 저장' });
  await expect(confirm).toContainText(
    '① 작품 기획서가 재검토 필요 상태가 되고 집필 게이트가 닫힙니다.',
  );
  await confirm.getByRole('button', { name: '저장' }).click();
  await expect(sheet.getByRole('status')).toHaveText(
    '① 작품 기획서가 재검토 필요 상태가 되었습니다',
  );

  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`));
  await expect(card(page, 'project_brief').getByTestId('status-badge')).toHaveText('재검토 필요');
  await expect(card(page, 'project_brief').getByTestId('stale-line')).toHaveText(
    '프로젝트 설정이 바뀜',
  );
});

test('GWT-152-1 AC-152-1 COPYRIGHT_BLOCKED: blocked 문서 에디터 → 승인 버튼 비활성, 툴팁 "저작권 차단 — 수정 후 재검사가 필요합니다"', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'project_brief', '## 작품 개요\n복수극');
  await withDb(async (client) => {
    await client.query(
      `update documents set status = 'blocked' where project_id = $1 and type = 'project_brief'`,
      [projectId],
    );
  });

  await page.goto(`/projects/${projectId}/documents/project_brief`);
  const approve = page.getByRole('toolbar', { name: '문서 행위' }).getByRole('button', {
    name: '승인',
    exact: true,
  });
  await expect(approve).toBeDisabled();
  await expect(approve).toHaveAccessibleDescription('저작권 차단 — 수정 후 재검사가 필요합니다');
  await approve.hover();
  await expect(page.getByRole('tooltip')).toHaveText('저작권 차단 — 수정 후 재검사가 필요합니다');
  // 비활성 버튼을 눌러도 승인 모달이 열리지 않는다(11 7.3-2).
  await approve.click({ force: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('FR-126 TD-05: 버전 패널에서 v1로 되돌리면 새 버전 v3이 현재가 되고 본문이 v1 내용이다', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'worldbuilding', '## 세계관\n첫 판본');
  await saveContent(page.request, projectId, 'worldbuilding', '## 세계관\n둘째 판본');

  await page.goto(`/projects/${projectId}/documents/worldbuilding`);
  const panel = page.getByRole('complementary', { name: '문서 패널' });
  await panel.getByRole('tab', { name: '버전' }).click();
  const rows = panel.getByTestId('version-row');
  await expect(rows).toHaveCount(2);
  // 현재 버전(v2) 행에는 되돌리기가 없다.
  await expect(
    panel.locator('[data-version-no="2"]').getByRole('button', { name: '이 버전으로 되돌리기' }),
  ).toHaveCount(0);
  await panel
    .locator('[data-version-no="1"]')
    .getByRole('button', { name: '이 버전으로 되돌리기' })
    .click();

  await expect(rows).toHaveCount(3);
  await expect(panel.locator('[data-version-no="3"]')).toContainText('현재');
  await expect(page.locator('.cm-content')).toContainText('첫 판본');
});

test('AC-412-2 FR-412: 입력 필터 warn → 보드 배너, [이 결과 숨기기] 뒤 새로고침해도 미표시', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const res = await page.request.post('/api/projects', {
    headers,
    data: { genreTemplate: 'wuxia', keywords: ['복수'], ideaMemo: '나 혼자만 레벨업처럼 써줘' },
  });
  expect(res.status()).toBe(201);
  const { project } = (await res.json()) as { project: { id: string } };
  await waitInputFilterWarn(page.request, project.id);

  await page.goto(`/projects/${project.id}`);
  const banner = page.locator('[data-banner="input-filter"]');
  await expect(banner).toContainText(
    '프로젝트 입력에서 기존 작품·인물 언급 1건이 감지되었습니다: ‘나 혼자만 레벨업’(기획 메모).',
  );
  await expect(banner.getByRole('link', { name: '프로젝트 설정에서 수정' })).toHaveAttribute(
    'href',
    `/projects/${project.id}?panel=settings`,
  );
  await banner.getByRole('button', { name: '이 결과 숨기기' }).click();
  await expect(banner).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('document-card')).toHaveCount(6);
  await expect(page.locator('[data-banner="gate"]')).toBeVisible();
  await expect(page.locator('[data-banner="input-filter"]')).toHaveCount(0);
});
