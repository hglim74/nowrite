// 버전 diff 화면(05 FR-371~373, 11 8.3, NFR-111). 문서 버전은 실서버 API(P-01·D-04)로 만들고, 승인·stale 상태는
// 승인 서비스(T-207·T-208) 전이라 E2E DB에 DB 제약을 지키는 UPDATE로 만든다(D-716과 같은 예외, D-719).
import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { Client } from 'pg';

import { appUrlFor } from '../helpers/test-env';
import { E2E_BASE_URL, E2E_DB } from './e2e-env';
import { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, expect, test } from './fixtures';

// src/components/common/version-diff.tsx의 measure 이름(DIFF_MEASURE)
const DIFF_MEASURE = 'nowrite:diff';

let ipSeq = 0;
const runTag = (Date.now() % 250) + 1;

async function loggedInPage(browser: Browser, width = 1_440): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    extraHTTPHeaders: { 'x-forwarded-for': `198.18.${String(runTag)}.${String(ipSeq)}` },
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
    data: { genreTemplate: 'fantasy', keywords: ['회귀'] },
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

const compareUrl = (projectId: string, docType: string, left: string, right: string) =>
  `/projects/${projectId}/documents/${docType}?compare=${encodeURIComponent(`${left},${right}`)}`;

// 175,000자 ⑤ 원문. 변경 5%: 20줄마다 1줄을 바꾼다(12 2.6).
function outlinePair(): [string, string] {
  const lines = Array.from(
    { length: 2_500 },
    (_, k) =>
      `- ${String(k + 1)}화: 서윤이 객잔에서 단서를 찾고 하진과 부딪친다. 떡밥 F-${String(k % 40)}을 심는다.`,
  );
  const left = `## 회차 목록\n${lines.join('\n')}`.padEnd(175_000, '가');
  const right = `## 회차 목록\n${lines
    .map((line, k) => (k % 20 === 0 ? line.replace('단서를', '새 단서를') : line))
    .join('\n')}`.padEnd(175_000, '가');
  return [left, right];
}

test('NFR-111 FR-371 D-155: 175,000자 ⑤ 두 버전 diff(Web Worker) ≤ 2,000ms', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  const [left, right] = outlinePair();
  const v1 = await saveContent(page.request, projectId, 'episode_outline', left);
  const v2 = await saveContent(page.request, projectId, 'episode_outline', right);

  await page.goto(compareUrl(projectId, 'episode_outline', v1, v2));
  await expect(page.getByTestId('diff-stats')).toBeVisible({ timeout: 15_000 });

  const duration = await page.evaluate(
    (name) => performance.getEntriesByName(name, 'measure').at(-1)?.duration ?? null,
    DIFF_MEASURE,
  );
  expect(duration).not.toBeNull();
  expect(duration ?? Infinity).toBeLessThanOrEqual(2_000);
  // 시간 초과 단계("차이가 너무 커서…")로 넘어가지 않았다. Next 라우트 안내도 role=alert라 범위를 좁힌다.
  await expect(page.getByTestId('version-diff').getByRole('alert')).toHaveCount(0);
  test.info().annotations.push({ type: 'diff-ms', description: String(Math.round(duration ?? 0)) });
});

test('AC-371-1 AC-372-1 FR-372: v2·v1을 이 순서로 열어도 왼쪽 v1, 변경 없는 10줄 → "변경 없는 4줄 펼치기"', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  const body = Array.from({ length: 10 }, (_, k) => `줄 ${String(k + 1)}`).join('\n');
  const v1 = await saveContent(page.request, projectId, 'project_brief', `머리\n${body}\n꼬리`);
  const v2 = await saveContent(
    page.request,
    projectId,
    'project_brief',
    `머리 수정\n${body}\n꼬리 수정`,
  );

  await page.goto(compareUrl(projectId, 'project_brief', v2, v1));
  await expect(page.getByTestId('diff-header-left')).toContainText('v1 · 직접 편집');
  await expect(page.getByTestId('diff-header-right')).toContainText('v2 · 직접 편집');
  await expect(page.getByTestId('diff-header-right')).toContainText('현재');
  await expect(page.getByTestId('diff-position')).toHaveText('변경 2곳 중 0');

  const expand = page.getByRole('button', { name: '변경 없는 4줄 펼치기' });
  await expect(expand).toBeVisible();
  await expand.click();
  await expect(expand).toHaveCount(0);
  await expect(page.getByText('줄 5', { exact: true }).first()).toBeVisible();

  // "다음 변경"·단축키 ]
  await page.getByTestId('version-diff').focus();
  await page.keyboard.press(']');
  await expect(page.getByTestId('diff-position')).toHaveText('변경 2곳 중 1');
  await page.getByRole('button', { name: '다음 변경' }).click();
  await expect(page.getByTestId('diff-position')).toHaveText('변경 2곳 중 2');
  // 오른쪽이 현재 버전이면 되돌리기 버튼이 없다(FR-372).
  await expect(page.getByRole('button', { name: '이 버전으로 되돌리기' })).toHaveCount(0);
});

test('AC-372-2 FR-372: 너비 1,024px에서 처음 열면 "한 줄" 보기, 토글 선택 기억, 되돌리기 버튼 규칙', async ({
  browser,
}) => {
  const page = await loggedInPage(browser, 1_024);
  const projectId = await createProject(page.request);
  const v1 = await saveContent(page.request, projectId, 'style_guide', '## 문체\n가');
  const v2 = await saveContent(page.request, projectId, 'style_guide', '## 문체\n나');

  await page.goto(compareUrl(projectId, 'style_guide', v1, v2));
  await expect(page.getByRole('button', { name: '한 줄' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '나란히' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: '나란히' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  // 오른쪽(v2)이 현재(v3)가 아니면 되돌리기 버튼, 같은 버전 두 개는 "바뀐 내용이 없습니다"(FR-372·373).
  await saveContent(page.request, projectId, 'style_guide', '## 문체\n다');
  await page.goto(compareUrl(projectId, 'style_guide', v1, v2));
  await expect(page.getByRole('button', { name: '이 버전으로 되돌리기' })).toBeVisible();
  await page.goto(compareUrl(projectId, 'style_guide', v1, v1));
  await expect(page.getByTestId('version-diff').getByText('바뀐 내용이 없습니다')).toBeVisible();
});

test('GWT-373-1 AC-373-1: ③ stale(③ basis의 ② = v2, ② 현재 승인 = v4) → "무엇이 바뀌었나" = ② v2 ↔ v4', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  const world: string[] = [];
  for (const n of [1, 2, 3, 4]) {
    world.push(
      await saveContent(page.request, projectId, 'worldbuilding', `## 세계관\n판본 ${String(n)}`),
    );
  }
  await saveContent(page.request, projectId, 'characters', '## 인물\n서윤');
  await withDb(async (client) => {
    await client.query(
      `update documents d set status = 'approved', approved_version_id = v.id, approved_content_hash = v.content_hash
         from document_versions v where v.id = d.current_version_id and d.project_id = $1
          and d.type in ('worldbuilding', 'characters')`,
      [projectId],
    );
    await client.query(
      `update documents set status = 'stale', stale_reason = 'upstream_changed',
              stale_source_document_type = 'worldbuilding', basis = $2::jsonb
        where project_id = $1 and type = 'characters'`,
      [projectId, JSON.stringify({ project_settings_rev: 1, worldbuilding: world[1] })],
    );
  });

  await page.goto(`/projects/${projectId}/documents/characters`);
  // 스트리밍 중에는 같은 안내가 숨은 Suspense 경계(`<div hidden>`)에도 있으므로 보이는 main 안에서 찾는다.
  const main = page.getByRole('main');
  await expect(
    main.getByText('②(세계관 설정)이 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다.'),
  ).toBeVisible();
  await main.getByRole('link', { name: '무엇이 바뀌었나' }).click();

  await expect(page).toHaveURL(/\/documents\/worldbuilding\?compare=/);
  await expect(page.getByTestId('diff-header-left')).toContainText('v2 ·');
  await expect(page.getByTestId('diff-header-right')).toContainText('v4 ·');
  await expect(page.getByTestId('diff-header-right')).toContainText('승인본');
});
