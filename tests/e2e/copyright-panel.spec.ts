// 저작권 검토 패널·본문 강조·차단 안내·무보장 고지(06 FR-472·FR-491·FR-492, 11 5.4·7.3·7.5·8.2, T-308).
// 문서 버전은 실서버 API(D-04)로 만들고, 보고서·발견 항목은 E2E DB에 DB 제약을 지키는 INSERT로 만든다
// (fake 공급자 J5로는 block·warn 발견을 정해진 위치에 만들 수 없다. D-719·D-732와 같은 예외, D-746).
// 에디터 첫 렌더는 서버가 D-02를 읽으므로(11 10.2) 브라우저 요청 가로채기 대신 DB 행을 쓴다.
import { createHash, randomUUID } from 'node:crypto';

import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { Client } from 'pg';

import { appUrlFor } from '../helpers/test-env';
import { E2E_BASE_URL, E2E_DB } from './e2e-env';
import { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, expect, test } from './fixtures';

let ipSeq = 0;
const runTag = (Date.now() % 250) + 1;

async function loggedInPage(browser: Browser): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    viewport: { width: 1_440, height: 900 },
    extraHTTPHeaders: { 'x-forwarded-for': `198.20.${String(runTag)}.${String(ipSeq)}` },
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
): Promise<void> {
  const res = await request.put(`/api/projects/${projectId}/documents/${docType}/content`, {
    headers,
    data: { content },
  });
  expect(res.status()).toBe(200);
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

type Verdict = 'pass' | 'warn' | 'block';

interface SeedFinding {
  itemCode: 'text_similarity' | 'quotation' | 'plot_similarity';
  verdict: Verdict;
  // 본문 안 문자열. 없으면 위치 없음(unlocated)
  quote: string | null;
  evidence: string;
}

const ITEM_CODES = [
  'input_filter',
  'proper_noun',
  'plot_similarity',
  'text_similarity',
  'quotation',
  'trademark_person',
] as const;

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

// 프로젝트 생성 시 J7(워커)이 project_input 보고서를 남긴다. 해시 체인(07 9.5)은 그 뒤에 잇는다.
async function waitChainHead(projectId: string): Promise<void> {
  await expect
    .poll(
      () =>
        withDb(async (client) => {
          const res = await client.query<{ n: number }>(
            `select count(*)::int as n from copyright_reports where project_id = $1`,
            [projectId],
          );
          return res.rows[0]?.n ?? 0;
        }),
      { timeout: 30_000 },
    )
    .toBeGreaterThan(0);
}

// 문서 현재 버전 대상 보고서 1건을 만든다. 본문이 BMP 글자만이라 indexOf 위치 = 코드포인트 오프셋이다.
async function seedReport(
  projectId: string,
  docType: string,
  findings: readonly SeedFinding[],
  status: 'blocked' | 'in_review',
): Promise<void> {
  const count = (verdict: Verdict) => findings.filter((f) => f.verdict === verdict).length;
  const verdict: Verdict = count('block') > 0 ? 'block' : count('warn') > 0 ? 'warn' : 'pass';
  await waitChainHead(projectId);
  await withDb(async (client) => {
    const { rows } = await client.query<{
      owner_id: string;
      document_id: string;
      version_id: string;
      version_no: number;
      content: string;
      content_hash: string;
    }>(
      `select d.owner_id, d.id as document_id, v.id as version_id, v.version_no, v.content, v.content_hash
         from documents d join document_versions v on v.id = d.current_version_id
        where d.project_id = $1 and d.type = $2`,
      [projectId, docType],
    );
    const doc = rows[0];
    if (doc === undefined) throw new Error('현재 버전이 없음');
    const now = new Date();
    const jobId = randomUUID();
    await client.query(
      `insert into jobs (id, owner_id, project_id, type, queue, status, target_type, target_id, payload, started_at, finished_at)
       values ($1, $2, $3, 'copyright_check', 'check', 'succeeded', 'document', $4, '{}'::jsonb, $5, $5)`,
      [jobId, doc.owner_id, projectId, doc.document_id, now],
    );
    const itemVerdict = (code: string): Verdict => {
      const own = findings.filter((f) => f.itemCode === code);
      if (own.some((f) => f.verdict === 'block')) return 'block';
      return own.some((f) => f.verdict === 'warn') ? 'warn' : 'pass';
    };
    const items = ITEM_CODES.map((itemCode) => ({
      itemCode,
      applicable: itemCode !== 'input_filter',
      verdict: itemCode === 'input_filter' ? null : itemVerdict(itemCode),
      summary: '',
      startedAt: now.toISOString(),
      completedAt: now.toISOString(),
      model: null,
      extra: {},
    }));
    const reportId = randomUUID();
    const prev = await client.query<{ report_hash: string }>(
      `select report_hash from copyright_reports where project_id = $1
        order by created_at desc, id desc limit 1`,
      [projectId],
    );
    await client.query(
      `insert into copyright_reports (id, owner_id, project_id, target_type, document_id, document_type,
         document_version_id, version_no, content_hash, authorship, verdict, items,
         finding_count_block, finding_count_warn, finding_count_note, check_started_at, check_completed_at,
         engine, settings_snapshot, corpus_snapshot, job_id, duration_ms, disclaimer_version, report_hash,
         prev_report_hash)
       values ($1, $2, $3, 'document', $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, $12, $13, $14, $15, $15,
         $16::jsonb, '{}'::jsonb, '{}'::jsonb, $17, 0, '2026-12-28', $18, $19)`,
      [
        reportId,
        doc.owner_id,
        projectId,
        doc.document_id,
        docType,
        doc.version_id,
        doc.version_no,
        doc.content_hash,
        JSON.stringify({ createdBy: 'human', source: 'human_edit', revertedFrom: null }),
        verdict,
        JSON.stringify(items),
        count('block'),
        count('warn'),
        count('pass'),
        now,
        JSON.stringify({ appVersion: 'e2e', models: [], promptVersions: {} }),
        jobId,
        sha(reportId),
        prev.rows[0]?.report_hash ?? null,
      ],
    );
    for (const [ordinal, finding] of findings.entries()) {
      const start = finding.quote === null ? -1 : doc.content.indexOf(finding.quote);
      const located = finding.quote !== null && start >= 0;
      await client.query(
        `insert into copyright_findings (id, owner_id, project_id, report_id, item_code, ordinal, verdict,
           span_start, span_end, excerpt, unlocated, evidence)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          randomUUID(),
          doc.owner_id,
          projectId,
          reportId,
          finding.itemCode,
          ordinal,
          finding.verdict,
          located ? start : null,
          located ? start + (finding.quote ?? '').length : null,
          finding.quote,
          !located,
          finding.evidence,
        ],
      );
    }
    await client.query(`update documents set status = $3 where project_id = $1 and type = $2`, [
      projectId,
      docType,
      status,
    ]);
  });
}

const CONTENT = [
  '## 세계관',
  '검은 탑의 맹약은 천 년을 이어 왔다.',
  '붉은 달이 뜨는 밤이면 무림맹은 성문을 닫는다.',
].join('\n');

const BLOCK_WARN_WARN: SeedFinding[] = [
  {
    itemCode: 'text_similarity',
    verdict: 'block',
    quote: '검은 탑의 맹약',
    evidence: 'R-TX-2 기존 작품과 연속 일치 구간이 차단 기준 이상입니다.',
  },
  {
    itemCode: 'text_similarity',
    verdict: 'warn',
    quote: '붉은 달이 뜨는 밤',
    evidence: 'R-TX-1 연속 일치 구간이 경고 기준 이상입니다.',
  },
  {
    itemCode: 'quotation',
    verdict: 'warn',
    quote: '무림맹은 성문을 닫는다',
    evidence: 'R-QT-2 출처 없는 인용으로 보입니다.',
  },
];

const panelOf = (page: Page) => page.getByRole('complementary', { name: '문서 패널' });

test('GWT-472-1 AC-472-1: block 1·warn 2 보고서 → 본문 빨강 강조 1개·노랑 2개(제목 표시), 카드 클릭 ↔ 강조 연동', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'worldbuilding', CONTENT);
  await seedReport(projectId, 'worldbuilding', BLOCK_WARN_WARN, 'blocked');

  await page.goto(`/projects/${projectId}/documents/worldbuilding`);
  const red = page.locator('.cm-content [data-verdict="block"]');
  const yellow = page.locator('.cm-content [data-verdict="warn"]');
  await expect(red).toHaveCount(1);
  await expect(yellow).toHaveCount(2);
  // 색만으로 구분하지 않는다: 강조 구간에 판정 제목이 붙는다(11 8.2).
  await expect(red).toHaveText('검은 탑의 맹약');
  await expect(red).toHaveAttribute('title', '저작권 차단 구간');
  await expect(red).toHaveClass(/bg-red-200/);
  await expect(yellow.first()).toHaveAttribute('title', '저작권 경고 구간');
  await expect(yellow.first()).toHaveClass(/bg-amber-200/);

  const panel = panelOf(page);
  await panel.getByRole('tab', { name: '저작권' }).click();
  const copyright = panel.getByTestId('copyright-panel');
  await expect(copyright.getByTestId('copyright-summary').getByTestId('verdict-badge')).toHaveText(
    /차단/,
  );
  await expect(copyright.getByTestId('copyright-item')).toHaveCount(6);
  await expect(copyright.locator('[data-item="input_filter"]')).toContainText('해당 없음');
  await expect(copyright).toContainText('외부 표절 검사 미실시(2단계 예정)');
  await expect(copyright.getByTestId('copyright-disclaimer')).toHaveText(
    '자동 검사 결과는 침해가 없음을 보장하지 않습니다.',
  );

  // 강조 클릭 → 그 항목 행이 펼쳐지고 카드가 활성화된다.
  await yellow.last().click();
  const activeCard = copyright.locator('[data-testid="finding-card"] [aria-current="true"]');
  await expect(activeCard).toContainText('무림맹은 성문을 닫는다');
  await expect(activeCard).toContainText('R-QT-2');

  // 카드 순서: block → warn(06 FR-472)
  await copyright.locator('[data-item="text_similarity"] > button').click();
  const cards = copyright.locator('[data-item="text_similarity"] [data-testid="finding-card"]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toHaveAttribute('data-verdict', 'block');
  await expect(cards.nth(1)).toHaveAttribute('data-verdict', 'warn');
});

test('COPYRIGHT_BLOCKED FR-472 11 7.5: blocked 문서 → 차단 배너·승인 불가, [걸린 부분 보기] → 저작권 탭과 첫 block 카드', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'worldbuilding', CONTENT);
  await seedReport(projectId, 'worldbuilding', BLOCK_WARN_WARN, 'blocked');

  await page.goto(`/projects/${projectId}/documents/worldbuilding`);
  const banner = page.getByTestId('blocked-banner');
  await expect(banner).toContainText(
    '저작권 차단 — 걸린 부분을 수정하거나 AI로 다시 생성한 뒤 재검사하세요',
  );
  const approve = page.getByRole('toolbar', { name: '문서 행위' }).getByRole('button', {
    name: '승인',
    exact: true,
  });
  await expect(approve).toBeDisabled();
  await expect(approve).toHaveAccessibleDescription('저작권 차단 — 수정 후 재검사가 필요합니다');

  await banner.getByRole('button', { name: '걸린 부분 보기' }).click();
  const copyright = panelOf(page).getByTestId('copyright-panel');
  await expect(copyright).toBeVisible();
  const activeCard = copyright.locator('[data-testid="finding-card"] [aria-current="true"]');
  await expect(activeCard).toContainText('검은 탑의 맹약');
  await expect(activeCard).toContainText('차단');
});

test('AC-472-2 FR-472: 현재 버전 편집 중 → 강조를 지우고 안내, 저장 후 배지 "미검사"·직전 보고서는 "이전 버전 v1 기준"', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'worldbuilding', CONTENT);
  await seedReport(projectId, 'worldbuilding', BLOCK_WARN_WARN, 'blocked');

  await page.goto(`/projects/${projectId}/documents/worldbuilding`);
  await expect(page.locator('.cm-content [data-verdict]')).toHaveCount(3);
  const panel = panelOf(page);
  await panel.getByRole('tab', { name: '저작권' }).click();
  const copyright = panel.getByTestId('copyright-panel');

  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' 덧붙인 문장.');
  await expect(page.locator('.cm-content [data-verdict]')).toHaveCount(0);
  await expect(copyright).toContainText('편집 중에는 강조를 표시하지 않습니다');

  await page
    .getByRole('toolbar', { name: '문서 행위' })
    .getByRole('button', { name: '저장' })
    .click();
  // blocked 문서 저장은 초안 전환 확인을 거친다(11 7.6).
  const confirm = page.getByRole('alertdialog', { name: '저장' });
  await confirm.getByRole('button', { name: '저장' }).click();
  await expect(copyright.getByTestId('copyright-summary').getByTestId('verdict-badge')).toHaveText(
    /미검사/,
  );
  await expect(copyright).toContainText('검토 요청을 하면 저작권 검사를 시작합니다');
  const previous = copyright.getByTestId('previous-report');
  await expect(previous).toHaveCount(1);
  await expect(previous).toContainText('이전 버전 v1 기준');
  await previous.getByRole('button').click();
  await expect(copyright.getByTestId('report-scope')).toContainText('이전 버전 v1 기준');
  // 이전 버전 보고서는 본문에 강조를 그리지 않는다(11 8.2).
  await expect(page.locator('.cm-content [data-verdict]')).toHaveCount(0);
});

test('R-EX-CR-9 FR-472: 보고서 없는 문서 → 배지 "미검사"·안내 문구, "통과"·초록 표시 없음, 고지 표시', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  await saveContent(page.request, projectId, 'worldbuilding', CONTENT);

  await page.goto(`/projects/${projectId}/documents/worldbuilding`);
  const panel = panelOf(page);
  await panel.getByRole('tab', { name: '저작권' }).click();
  const copyright = panel.getByTestId('copyright-panel');
  await expect(copyright.getByTestId('copyright-summary').getByTestId('verdict-badge')).toHaveText(
    /미검사/,
  );
  await expect(copyright).toContainText('검토 요청을 하면 저작권 검사를 시작합니다');
  await expect(copyright).not.toContainText('통과');
  await expect(copyright.locator('[class*="green"]')).toHaveCount(0);
  await expect(copyright.getByTestId('copyright-disclaimer')).toBeVisible();
});

test('FR-491 11 7.3: warn 보고서 승인 모달 → 항목별 경고 수·요약, 보고서 전체 보기 링크, 무보장 고지', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  const projectId = await createProject(page.request);
  // 선행 문서가 없는 ①을 쓴다(②는 ① 승인 전 승인 불가).
  await saveContent(page.request, projectId, 'project_brief', CONTENT);
  await seedReport(projectId, 'project_brief', BLOCK_WARN_WARN.slice(1), 'in_review');
  // 사람 저장(D-04)은 basis를 남기지 않으므로 G-BASIS를 통과하도록 ①의 설정 리비전 basis를 맞춘다.
  await withDb((client) =>
    client.query(
      `update documents d set basis = jsonb_build_object('project_settings_rev', p.settings_rev)
         from projects p where p.id = d.project_id and d.project_id = $1 and d.type = 'project_brief'`,
      [projectId],
    ),
  );

  await page.goto(`/projects/${projectId}/documents/project_brief`);
  await page
    .getByRole('toolbar', { name: '문서 행위' })
    .getByRole('button', { name: '승인', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  const warnings = dialog.getByRole('list', { name: '경고 항목' });
  await expect(warnings).toContainText('텍스트 유사도 1건');
  await expect(warnings).toContainText('인용 1건');
  await expect(warnings).toContainText('‘붉은 달이 뜨는 밤’');
  await expect(dialog.getByRole('link', { name: '보고서 전체 보기' })).toHaveAttribute(
    'href',
    new RegExp(`/projects/${projectId}/reviews/`),
  );
  await expect(dialog).toContainText('자동 검사 결과는 침해가 없음을 보장하지 않습니다.');
});
