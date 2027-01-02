// C-01 보고서 목록·C-02 보고서 상세(06 FR-470·FR-472·FR-480·FR-491, 08 3.6, T-308).
// 보고서는 D-08 제출 → J5 핸들러(FakeCopyrightItem) 실제 경로로 만들고, 연결 승인은 D-10으로 만든다.
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as reportGet } from '@/app/api/copyright-reports/[reportId]/route';
import { GET as reportsGet } from '@/app/api/projects/[projectId]/copyright-reports/route';
import { POST as approvePost } from '@/app/api/projects/[projectId]/documents/[docType]/approve/route';
import { POST as submitPost } from '@/app/api/projects/[projectId]/documents/[docType]/submit/route';
import { getDb } from '@/db/client';
import { copyrightReports } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { DISCLAIMER_LONG, DISCLAIMER_VERSION } from '@/lib/copyright/disclaimer';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  createDocumentVersionService,
  type DocumentApprovalService,
  type DocumentCheckService,
  type DocumentVersionService,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import {
  addVersion,
  type FakeCheckOverrides,
  forceApproved,
  runDocumentCheck,
} from '../../helpers/documents';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { fakeFinding } from '../../helpers/fake-copyright';
import { createMemoryLogger } from '../../helpers/memory-logger';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const MISSING_ID = '01900000-0000-7000-8000-000000000000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteDocumentVersionService?: DocumentVersionService;
  __nowriteDocumentCheckService?: DocumentCheckService;
  __nowriteDocumentApprovalService?: DocumentApprovalService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (
  handler: Handler,
  method: 'GET' | 'POST',
  path: string,
  params: Record<string, string>,
  body?: unknown,
) => {
  const headers = new Headers({ origin: ORIGIN, cookie });
  if (body !== undefined) headers.set('content-type', 'application/json');
  return handler(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
};

const base = (projectId: string, docType: DocumentType) =>
  `/api/projects/${projectId}/documents/${docType}`;

const getReport = (reportId: string) =>
  call(reportGet, 'GET', `/api/copyright-reports/${reportId}`, { reportId });

const listReports = (projectId: string, query = '') =>
  call(reportsGet, 'GET', `/api/projects/${projectId}/copyright-reports${query}`, { projectId });

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

// 새 버전을 만들고 제출 → 검사. 만들어진 보고서 ID를 돌려준다.
const checkNewVersion = async (
  projectId: string,
  docType: DocumentType,
  content: string,
  overrides: FakeCheckOverrides = {},
): Promise<string> => {
  const versionId = await addVersion(ownerId, projectId, docType, content, {
    now: new Date(clock.now()),
  });
  const res = await call(
    submitPost,
    'POST',
    `${base(projectId, docType)}/submit`,
    { projectId, docType },
    {},
  );
  expect(res.status).toBe(202);
  const { jobId } = (await res.json()) as { jobId: string };
  await clock.advance(1_000);
  await runDocumentCheck(jobId, clock, overrides);
  await clock.advance(1_000);
  const [report] = await db()
    .select({ id: copyrightReports.id })
    .from(copyrightReports)
    .where(eq(copyrightReports.documentVersionId, versionId));
  if (report === undefined) throw new Error('보고서가 만들어지지 않음');
  return report.id;
};

const BLOCK_WARN_WARN: FakeCheckOverrides = {
  text_similarity: {
    findings: [
      fakeFinding('block', { span: { start: 10, end: 20 }, excerpt: '차단 구간' }),
      fakeFinding('warn', { span: { start: 0, end: 4 }, excerpt: '경고 구간' }),
    ],
  },
  quotation: { findings: [fakeFinding('warn', { span: null, excerpt: '위치 없음' })] },
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 2, 3, 0));
  auth = installTestAuth(clock);
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
  cookie = sessionCookieFrom(
    await loginPost(loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD }), routeCtx()),
  );
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  const publish = () => Promise.resolve();
  const logger = createMemoryLogger().logger;
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteDocumentVersionService = createDocumentVersionService({
    db: db(),
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
  });
  globals.__nowriteDocumentCheckService = createDocumentCheckService({
    db: db(),
    queue,
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
  });
  globals.__nowriteDocumentApprovalService = createDocumentApprovalService({
    db: db(),
    queue,
    clock,
    logger,
    publish,
  });
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteDocumentVersionService;
  delete globals.__nowriteDocumentCheckService;
  delete globals.__nowriteDocumentApprovalService;
});

describe('C-02 GET /api/copyright-reports/{reportId}(FR-470·FR-472·FR-491)', () => {
  it('FR-472 FR-491: block 1·warn 2 보고서 → 항목 6개·발견 3건(ordinal 순)·긴 고지 문구와 보고서 고지 버전', async () => {
    const projectId = await seed();
    const reportId = await checkNewVersion(
      projectId,
      'project_brief',
      '## 작품 개요\n복수극의 시작과 끝',
      BLOCK_WARN_WARN,
    );
    const res = await getReport(reportId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      report: Json & { items: { itemCode: string }[]; findingCount: Json };
      findings: (Json & { verdict: string; unlocated: boolean })[];
      approvals: unknown[];
      disclaimer: { version: string; text: string };
    };
    expect(body.report).toMatchObject({
      id: reportId,
      verdict: 'block',
      targetType: 'document',
      documentType: 'project_brief',
      versionNo: 1,
      findingCount: { block: 1, warn: 2, note: 0 },
      externalPlagiarism: { status: 'not_checked', provider: 'none' },
    });
    expect(body.report).not.toHaveProperty('ownerId');
    expect(body.report.items.map((item) => item.itemCode)).toEqual([
      'input_filter',
      'proper_noun',
      'plot_similarity',
      'text_similarity',
      'quotation',
      'trademark_person',
    ]);
    expect(body.findings.map((finding) => [finding.verdict, finding.unlocated])).toEqual([
      ['block', false],
      ['warn', false],
      ['warn', true],
    ]);
    expect(body.approvals).toEqual([]);
    expect(body.disclaimer).toEqual({ version: DISCLAIMER_VERSION, text: DISCLAIMER_LONG });
  });

  it('FR-461 FR-470: warn 보고서로 승인 → 연결 승인(결정·사유·승인자)이 함께 온다', async () => {
    const projectId = await seed();
    const reportId = await checkNewVersion(projectId, 'project_brief', '## 작품 개요\n경고본', {
      text_similarity: { findings: [fakeFinding('warn')] },
    });
    const approve = await call(
      approvePost,
      'POST',
      `${base(projectId, 'project_brief')}/approve`,
      { projectId, docType: 'project_brief' },
      { reason: '장르에서 흔한 관용구라 그대로 둡니다', reportId },
    );
    expect(approve.status).toBe(200);

    const body = (await (await getReport(reportId)).json()) as { approvals: Json[] };
    expect(body.approvals).toEqual([
      expect.objectContaining({
        decision: 'approve',
        reason: '장르에서 흔한 관용구라 그대로 둡니다',
        approver: ownerId,
      }),
    ]);
  });

  it('AC-480-4 COPYRIGHT_REPORT_NOT_FOUND: 없는 reportId → 404', async () => {
    const res = await getReport(MISSING_ID);
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toMatchObject({ code: 'COPYRIGHT_REPORT_NOT_FOUND' });
  });

  it('VALIDATION_ERROR: UUID가 아닌 reportId → 400', async () => {
    const res = await getReport('not-a-uuid');
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('C-01 GET /api/projects/{projectId}/copyright-reports(FR-472 이전 검사 보기)', () => {
  it('FR-472: targetType=document&docTypes=worldbuilding → ② 보고서만 최신순, 대상 버전 번호와 연결 승인 요약', async () => {
    const projectId = await seed();
    await checkNewVersion(projectId, 'project_brief', '## 작품 개요\n기획 v1');
    await forceApproved(projectId, 'project_brief');
    const first = await checkNewVersion(projectId, 'worldbuilding', '## 세계관\nv1', {
      text_similarity: { findings: [fakeFinding('warn')] },
    });
    const second = await checkNewVersion(projectId, 'worldbuilding', '## 세계관\nv2');

    const res = await listReports(projectId, '?targetType=document&docTypes=worldbuilding');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Json[]; nextCursor: string | null };
    expect(body.items.map((item) => item.id)).toEqual([second, first]);
    expect(body.items[1]).toMatchObject({
      verdict: 'warn',
      versionNo: 1,
      target: { type: 'document_version', docType: 'worldbuilding' },
      findingCount: { block: 0, warn: 1, note: 0 },
      approvals: [],
    });
    expect(body.items[0]).toMatchObject({ verdict: 'pass', versionNo: 2 });
    expect(body.nextCursor).toBeNull();
  });

  it('FR-480: limit=1 → nextCursor로 다음 페이지를 이어 읽는다', async () => {
    const projectId = await seed();
    const first = await checkNewVersion(projectId, 'project_brief', '## 작품 개요\n하나');
    const second = await checkNewVersion(projectId, 'project_brief', '## 작품 개요\n둘');

    const page1 = (await (await listReports(projectId, '?limit=1')).json()) as {
      items: Json[];
      nextCursor: string | null;
    };
    expect(page1.items.map((item) => item.id)).toEqual([second]);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = (await (
      await listReports(projectId, `?limit=1&cursor=${page1.nextCursor ?? ''}`)
    ).json()) as { items: Json[]; nextCursor: string | null };
    expect(page2.items.map((item) => item.id)).toEqual([first]);
    expect(page2.nextCursor).toBeNull();
  });

  it('VALIDATION_ERROR: 잘못된 커서·episodeFrom > episodeTo → 400', async () => {
    const projectId = await seed();
    const badCursor = await listReports(projectId, '?cursor=xyz');
    expect(badCursor.status).toBe(400);
    expect(await errorOf(badCursor)).toMatchObject({ code: 'VALIDATION_ERROR' });
    const badRange = await listReports(projectId, '?episodeFrom=5&episodeTo=2');
    expect(badRange.status).toBe(400);
  });

  it('PROJECT_NOT_FOUND: 없는 프로젝트 → 404', async () => {
    const res = await listReports(MISSING_ID);
    expect(res.status).toBe(404);
    expect(await errorOf(res)).toMatchObject({ code: 'PROJECT_NOT_FOUND' });
  });
});
