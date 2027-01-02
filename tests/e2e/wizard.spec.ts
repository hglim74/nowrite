// 생성 마법사(11 5.2, 03 FR-101, NFR-801). global-setup 소유자로 실서버에 로그인해 단계 검증·임시 저장·제출을 본다.
// 입력 필터 인라인 경고·전송 확인 모달(GWT-412-1, 06 FR-412)은 P-07 L1 미리보기(LLM 없음)로 본다.
import type { Browser, Page } from '@playwright/test';

import {
  INPUT_FILTER_CONFIRM_TITLE,
  inputFilterConfirmMessage,
} from '../../src/lib/ui/input-filter';
import { PRIVACY_NOTICE_SUMMARY } from '../../src/lib/privacy/notice';
import { E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, expect, test } from './fixtures';

const runTag = (Date.now() % 250) + 1;
let ipSeq = 0;

async function loggedInPage(browser: Browser): Promise<Page> {
  ipSeq += 1;
  const context = await browser.newContext({
    extraHTTPHeaders: { 'x-forwarded-for': `198.20.${String(runTag)}.${String(ipSeq)}` },
  });
  const page = await context.newPage();
  await page.goto('/login?next=%2Fprojects%2Fnew');
  await page.getByLabel('아이디').fill(E2E_OWNER_LOGIN_ID);
  await page.getByLabel('비밀번호').fill(E2E_OWNER_PASSWORD);
  await page.getByRole('button', { name: '로그인' }).click();
  await expect(page).toHaveURL(/\/projects\/new\?step=1$/);
  return page;
}

const next = (page: Page) => page.getByRole('button', { name: '다음' });
const heading = (page: Page) => page.locator('#wizard-step-title');

async function chooseGenre(page: Page, label: string): Promise<void> {
  await page.getByRole('radio', { name: new RegExp(`^${label}`) }).click();
  await next(page).click();
  await expect(heading(page)).toHaveText('2. 키워드');
}

test('GWT-101-1 AC-101-1 단계 2 키워드 0개 → "다음" disabled, 키워드 1개 입력 후 활성', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await expect(next(page)).toBeDisabled();
  await chooseGenre(page, '무협');

  await expect(next(page)).toBeDisabled();
  await page.getByLabel(/^키워드/).fill('복수');
  await page.getByLabel(/^키워드/).press('Enter');
  await expect(page.getByTestId('chip')).toHaveText(['복수']);
  await expect(next(page)).toBeEnabled();

  // 칩 ×로 지우면 다시 비활성, 추천 키워드 클릭으로 추가하면 활성이다.
  await page.getByRole('button', { name: '복수 삭제' }).click();
  await expect(next(page)).toBeDisabled();
  await page.getByRole('button', { name: '+ 회귀' }).click();
  await expect(page.getByTestId('chip')).toHaveText(['회귀']);
  await expect(next(page)).toBeEnabled();
});

test('NFR-801 단계 1 하단에 외부 전송 고지 요약 문구와 약관 링크', async ({ browser }) => {
  const page = await loggedInPage(browser);
  const notice = page.getByRole('complementary', { name: '외부 전송 고지' });
  await expect(notice).toContainText(PRIVACY_NOTICE_SUMMARY);
  await expect(notice.getByRole('link', { name: 'Anthropic 상용 약관' })).toHaveAttribute(
    'href',
    /^https:\/\/www\.anthropic\.com\/legal\//,
  );
  await expect(page.getByRole('radio')).toHaveCount(4);
});

test('AC-101-2 단계 3 min 5,000 · max 6,000 · 허용 오차 10 → "허용 범위 4,500~6,600자"', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await chooseGenre(page, '판타지');
  await page.getByRole('button', { name: '+ 마법' }).click();
  await next(page).click();
  await expect(heading(page)).toHaveText('3. 분량 계획');

  await page.getByLabel('1회 분량').fill('5000');
  await page.getByLabel('1회 최대 분량').fill('6000');
  await page.getByText('고급 설정').click();
  await page.getByLabel(/허용 오차/).fill('10');
  await expect(page.getByTestId('allowed-range')).toHaveText('허용 범위 4,500~6,600자');

  await page.getByLabel(/총 회차/).fill('501');
  await expect(page.getByText('총 회차는 1~500 사이 정수로 입력하세요.')).toBeVisible();
  await expect(next(page)).toBeDisabled();
});

test('AC-101-3 단계 5까지 입력 후 새로 고침 → 1~5 입력값 복원, ?step=6 직접 진입은 첫 무효 단계로', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  // 앞 단계가 무효이면 ?step=6 직접 진입은 1단계로 돌아간다(11 5.2 권한 행).
  await page.goto('/projects/new?step=6');
  await expect(page).toHaveURL(/step=1$/);

  await chooseGenre(page, '로맨스판타지');
  await page.getByLabel(/^키워드/).fill('빙의, 계약 결혼,');
  await expect(page.getByTestId('chip')).toHaveText(['빙의', '계약 결혼']);
  await next(page).click();
  await page.getByLabel(/총 회차/).fill('120');
  await next(page).click();
  await page.getByRole('textbox', { name: '금지 요소' }).fill('불륜');
  await page.getByRole('textbox', { name: '금지 요소' }).press('Enter');
  await next(page).click();
  await page.getByLabel('제목 (선택)').fill('공작가의 계약 신부');
  await page.getByLabel('기획 메모 (선택)').fill('계약으로 시작한 결혼');
  await expect(page.getByTestId('memo-counter')).toHaveText('11/2,000');

  await page.reload();
  await expect(heading(page)).toHaveText('5. 제목·기획 메모');
  await expect(page.getByLabel('제목 (선택)')).toHaveValue('공작가의 계약 신부');
  await expect(page.getByLabel('기획 메모 (선택)')).toHaveValue('계약으로 시작한 결혼');
  await page.getByRole('button', { name: '이전' }).click();
  await expect(page.getByTestId('chip')).toHaveText(['불륜']);
  await page.getByRole('button', { name: '이전' }).click();
  await expect(page.getByLabel(/총 회차/)).toHaveValue('120');
  await page.getByRole('button', { name: '이전' }).click();
  await expect(page.getByTestId('chip')).toHaveText(['빙의', '계약 결혼']);
  await page.getByRole('button', { name: '이전' }).click();
  await expect(page.getByRole('radio', { name: /^로맨스판타지/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
});

test('AC-101-4 단계 6 "프로젝트 만들기" 빠른 2번 클릭 → P-01 1건, 201 뒤 임시본 삭제·문서 보드로 이동', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await chooseGenre(page, '현대판타지');
  await page.getByRole('button', { name: '+ 헌터' }).click();
  for (let step = 2; step < 6; step += 1) await next(page).click();
  await expect(heading(page)).toHaveText('6. 확인');
  const summary = page.getByRole('table');
  await expect(summary.getByRole('row', { name: /장르/ })).toContainText('현대판타지');
  await expect(summary.getByRole('row', { name: /금지 요소/ })).toContainText('금지 요소 없음');
  await expect(summary.getByRole('row', { name: /1회 분량/ })).toContainText('5,000~6,000자');

  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') {
      posts.push(request.headers()['idempotency-key'] ?? '');
    }
  });
  await page.getByRole('button', { name: '프로젝트 만들기' }).dblclick();

  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  expect(posts).toHaveLength(1);
  expect(posts[0]).not.toBe('');
  expect(await page.evaluate(() => window.sessionStorage.getItem('nowrite:wizard'))).toBeNull();
});

test('GWT-412-1 AC-412-1 AC-412-3: 기획 메모 미리보기 발견 1건 → 인라인 경고, "프로젝트 만들기" → 확인 모달, [수정하기]는 전송 없음, [그대로 보내기]는 생성 진행', async ({
  browser,
}) => {
  const page = await loggedInPage(browser);
  await chooseGenre(page, '현대판타지');
  await page.getByRole('button', { name: '+ 헌터' }).click();
  for (let step = 2; step < 5; step += 1) await next(page).click();
  await expect(heading(page)).toHaveText('5. 제목·기획 메모');

  await page.getByLabel('기획 메모 (선택)').fill('나 혼자만 레벨업처럼 써줘');
  const hint = page.getByTestId('input-filter-hint');
  await expect(hint).toContainText('‘나 혼자만 레벨업’은(는) 기존 작품명으로 보입니다.');
  await expect(hint.getByTestId('input-filter-mark')).toHaveText('나 혼자만 레벨업');

  await next(page).click();
  await expect(heading(page)).toHaveText('6. 확인');
  const posts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/projects') {
      posts.push(request.url());
    }
  });
  await page.getByRole('button', { name: '프로젝트 만들기' }).click();
  const confirm = page.getByRole('alertdialog', { name: INPUT_FILTER_CONFIRM_TITLE });
  await expect(confirm).toContainText(inputFilterConfirmMessage(1));
  // [수정하기]가 기본 포커스다(06 FR-412).
  await expect(confirm.getByRole('button', { name: '수정하기' })).toBeFocused();
  await confirm.getByRole('button', { name: '수정하기' }).click();
  await expect(confirm).toHaveCount(0);
  await expect(page).toHaveURL(/\/projects\/new\?step=6$/);
  expect(posts).toHaveLength(0);

  await page.getByRole('button', { name: '프로젝트 만들기' }).click();
  await confirm.getByRole('button', { name: '그대로 보내기' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  expect(posts).toHaveLength(1);
});
