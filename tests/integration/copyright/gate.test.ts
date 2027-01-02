// 차단 해소·게이트(06 FR-461·462, 02 1.4 G-NOT-BLOCKED-HASH·G-REPORT, D-36·D-89·D-104, 14 8.7 CF-GT, T-307).
// 검사는 운영 항목 6종 + fake 어댑터(runRealDocumentCheck)로 돌린다. 판정은 fake LLM 응답으로 고른다:
// 가사 1행 인용 → quotation block(R-QT-3), 가상 상표 이름 → trademark_person warn(R-TP-7).
// CF-GT-05처럼 한 항목만 실패시키는 경우는 그 항목만 fake로 바꾼다(P-CR-QT는 두 항목 공동 호출이라 운영 항목으로는 나눌 수 없다).
import type { Job } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as approvePost } from '@/app/api/projects/[projectId]/documents/[docType]/approve/route';
import { POST as submitPost } from '@/app/api/projects/[projectId]/documents/[docType]/submit/route';
import { getDb } from '@/db/client';
import { approvals, copyrightReports, jobs, projects } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  createDocumentGenerationService,
  createDocumentVersionService,
  type DocumentApprovalService,
  type DocumentCheckService,
  type DocumentGenerationService,
  type DocumentVersionService,
  getDocumentBoard,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';
import { RetryableExternalError } from '@/server/errors';
import { createTextIndexHandler } from '@/server/jobs/handlers/text-index';
import type { JobData } from '@/server/jobs/registry';

import type { TestAuth } from '../../helpers/auth';
import {
  createRealCopyrightAdapters,
  type RealCopyrightAdapters,
} from '../../helpers/copyright-llm';
import {
  addVersion,
  createDocumentLlm,
  docRow,
  generationCalls,
  runDocumentCheck,
  runDocumentGeneration,
  runRealDocumentCheck,
  seedApprovedDocs,
} from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { PROJECT_BRIEF } from '../../unit/document/structure/fixtures';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteDocumentVersionService?: DocumentVersionService;
  __nowriteDocumentCheckService?: DocumentCheckService;
  __nowriteDocumentApprovalService?: DocumentApprovalService;
};

let auth: TestAuth;
let cookie: string;
let clock: FakeClock;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let adapters: RealCopyrightAdapters;
let versionService: DocumentVersionService;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;
let generationService: DocumentGenerationService;

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const post = (handler: Handler, path: string, params: Record<string, string>, body: unknown) =>
  handler(
    new Request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: new Headers({ origin: ORIGIN, cookie, 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );

const base = (projectId: string, docType: DocumentType) =>
  `/api/projects/${projectId}/documents/${docType}`;

const submit = (projectId: string, docType: DocumentType) =>
  post(submitPost, `${base(projectId, docType)}/submit`, { projectId, docType }, {});

const approve = (projectId: string, docType: DocumentType, body: Json = {}) =>
  post(approvePost, `${base(projectId, docType)}/approve`, { projectId, docType }, body);

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

// 10 5.2.5 P-CR-QT 출력. 가사 1행 그대로 → R-QT-3 block
const LYRICS = '너를 사랑해 오늘도 내일도';
const lyricsOutput = () => ({
  quotations: [
    {
      kind: 'lyrics',
      quote: LYRICS,
      sourceWork: '어떤 노래',
      creator: '작사가',
      verbatim: true,
      lineCount: 1,
      creatorDeathYear: null,
      reason: '후렴 1행을 그대로 옮겼다',
    },
  ],
  entities: [],
  notes: [],
});

// 가상 상표 이름 → R-TP-7 warn
const TRADEMARK = '스타벅수';
const trademarkOutput = () => ({
  quotations: [],
  entities: [
    {
      entityType: 'trademark',
      name: TRADEMARK,
      quote: TRADEMARK,
      usage: 'in_world_name',
      livingStatus: null,
      deathYear: null,
      reason: '실존 상표와 비슷한 가상 이름',
    },
  ],
  notes: [],
});

// 구조 검사(03 FR-110)를 통과하는 ①(AI 재생성 출력으로도 쓴다). 로그라인 뒤에 가사 1행을 넣는다.
const LOGLINE = '몰락한 서기관 하린이 금서를 지키며 왕좌의 음모를 밝혀낸다.';
const BLOCKED_BRIEF = PROJECT_BRIEF.replace(LOGLINE, `${LOGLINE}\n주제가: ${LYRICS}`);
const FIXED_BRIEF = PROJECT_BRIEF.replace(LOGLINE, `${LOGLINE}\n주제가: 새로 지은 가사`);
const WARN_BRIEF = `# 작품 기획서\n\n## 로그라인\n${TRADEMARK} 찻집에서 일하는 점원의 하루.`;

// 현재 버전 제출(202) → J5(운영 항목 + fake 어댑터). jobId를 돌려준다.
async function submitAndCheck(projectId: string, docType: DocumentType) {
  const res = await submit(projectId, docType);
  expect(res.status).toBe(202);
  const { jobId } = (await res.json()) as { jobId: string };
  await clock.advance(1_000);
  await runRealDocumentCheck(jobId, clock, adapters);
  await clock.advance(1_000);
  return jobId;
}

const reportsOf = (documentId: string) =>
  db()
    .select()
    .from(copyrightReports)
    .where(eq(copyrightReports.documentId, documentId))
    .orderBy(copyrightReports.createdAt);

const checkJobsOf = (projectId: string) =>
  db()
    .select()
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.type, 'copyright_check')));

// ① AI 생성 버전(가사 인용) → 검사 block. 차단 보고서 ID를 돌려준다.
async function blockedBrief(content = BLOCKED_BRIEF) {
  const projectId = await seed();
  const versionId = await addVersion(ownerId, projectId, 'project_brief', content, {
    now: new Date(clock.now()),
  });
  adapters.llm.respond('QuotationTrademarkOutput', lyricsOutput());
  await submitAndCheck(projectId, 'project_brief');
  const doc = await docRow(projectId, 'project_brief');
  expect(doc.status).toBe('blocked');
  const [report] = await reportsOf(doc.id);
  expect(report?.verdict).toBe('block');
  return { projectId, versionId, documentId: doc.id, reportId: report!.id };
}

// ① AI 생성 버전(가상 상표) → 검사 warn, in_review
async function warnBrief() {
  const projectId = await seed();
  await addVersion(ownerId, projectId, 'project_brief', WARN_BRIEF, {
    now: new Date(clock.now()),
  });
  adapters.llm.respond('QuotationTrademarkOutput', trademarkOutput());
  await submitAndCheck(projectId, 'project_brief');
  const doc = await docRow(projectId, 'project_brief');
  expect(doc.status).toBe('in_review');
  expect((await reportsOf(doc.id))[0]?.verdict).toBe('warn');
  return projectId;
}

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  const owner = await seedOwner({ loginId: 'gate-owner' });
  auth = owner.auth;
  cookie = owner.cookie;
  ownerId = owner.user.id;
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  adapters = createRealCopyrightAdapters(clock);
  const publish = () => Promise.resolve();
  const logger = createMemoryLogger().logger;
  versionService = createDocumentVersionService({
    db: db(),
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
  });
  checkService = createDocumentCheckService({
    db: db(),
    queue,
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
  });
  approvalService = createDocumentApprovalService({ db: db(), queue, clock, logger, publish });
  generationService = createDocumentGenerationService({ db: db(), queue, clock, logger });
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteDocumentVersionService = versionService;
  globals.__nowriteDocumentCheckService = checkService;
  globals.__nowriteDocumentApprovalService = approvalService;
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteDocumentVersionService;
  delete globals.__nowriteDocumentCheckService;
  delete globals.__nowriteDocumentApprovalService;
});

describe('G-NOT-BLOCKED-HASH(02 1.4, D-36·D-104, 06 FR-462)', () => {
  it('CF-GT-01 EC-DOC-05 TD-05 TD-06 BLOCKED_CONTENT_UNCHANGED: blocked ① 같은 내용 재제출 → 그대로는 409(TD-06은 draft만), 편집으로 같은 내용 draft를 만들어 제출 → 422(details.blockedReportId)', async () => {
    const { projectId, documentId, reportId } = await blockedBrief();

    // 02 2.3: blocked에서 내용 변경 없이 재검사하는 경로는 없다(D-744).
    const direct = await submit(projectId, 'project_brief');
    expect(direct.status).toBe(409);
    expect((await errorOf(direct)).code).toBe('DOCUMENT_INVALID_TRANSITION');

    await versionService.saveContent(ownerId, projectId, 'project_brief', { content: FIXED_BRIEF });
    await versionService.saveContent(ownerId, projectId, 'project_brief', {
      content: BLOCKED_BRIEF,
    });
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');

    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'BLOCKED_CONTENT_UNCHANGED',
      details: { blockedReportId: reportId },
    });
    expect(await checkJobsOf(projectId)).toHaveLength(1);
    expect(await reportsOf(documentId)).toHaveLength(1);
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
  });

  it('GWT-462-1 AC-462-2 EC-DOC-05 BLOCKED_CONTENT_UNCHANGED: 다른 내용 저장 뒤 차단 버전으로 되돌리기 → draft, 제출 422', async () => {
    const { projectId, versionId, reportId } = await blockedBrief();
    await versionService.saveContent(ownerId, projectId, 'project_brief', {
      content: FIXED_BRIEF,
    });
    const reverted = await versionService.revert(ownerId, projectId, 'project_brief', {
      versionId,
    });
    expect(reverted.changed).toBe(true);
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');

    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'BLOCKED_CONTENT_UNCHANGED',
      details: { blockedReportId: reportId },
    });
    expect(await checkJobsOf(projectId)).toHaveLength(1);
  });

  it('AC-462-1 EC-CR-12 D-53: blocked ① 같은 내용 편집 저장 → changed false, blocked 유지', async () => {
    const { projectId } = await blockedBrief();
    const saved = await versionService.saveContent(ownerId, projectId, 'project_brief', {
      content: BLOCKED_BRIEF,
    });
    expect(saved.changed).toBe(false);
    expect((await docRow(projectId, 'project_brief')).status).toBe('blocked');
  });

  it('EC-DOC-05 TD-03: blocked ① AI 재생성 결과가 차단 해시와 같으면 draft + 경고, 검사 작업 없음', async () => {
    // AI 응답 본문은 끝 줄바꿈 없이 저장되므로 차단 버전도 같은 모양으로 만든다.
    const { projectId } = await blockedBrief(BLOCKED_BRIEF.trimEnd());
    const { jobId } = await generationService.request(ownerId, projectId, 'project_brief', {
      mode: 'generate',
    });
    const llm = createDocumentLlm(clock);
    llm.script('document_generation', [{ text: BLOCKED_BRIEF.trimEnd() }]);
    await runDocumentGeneration(jobId, clock, llm, { queue });

    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job?.status).toBe('succeeded');
    expect(job?.result?.warning).toBe('blocked_content_unchanged');
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
    expect(await checkJobsOf(projectId)).toHaveLength(1);
  });

  it('CF-GT-02 GWT-462-3 AC-462-5 EC-CR-13 BLOCKED_CONTENT_UNCHANGED: 텍스트 유사도 block → 기준 50→200 변경 → 같은 내용 재검사 422, 기존 보고서·상태 불변', async () => {
    // 창작 문장 60자(공백·문장부호 없음). 다른 프로젝트 승인본 ②와 그대로 겹쳐 연속 일치 ≥ 50자 → R-TX-1 block
    const shared =
      '그날밤바람이거세게불어오자검은옷을입은사내가성문앞에멈춰서서오래된칼자루를천천히움켜쥐었다하늘에는별하나';
    const source = await seed();
    await seedApprovedDocs(source, {
      ownerId,
      clock,
      checkService,
      approvalService,
      adapters,
      upTo: 'worldbuilding',
      contents: {
        project_brief: '# 작품 기획서\n\n## 로그라인\n성문 앞 사내의 복수.',
        worldbuilding: `# 세계관 설정\n\n## 전설\n옛날옛적 ${shared} 였다`,
      },
    });
    const indexJobs = await db()
      .select()
      .from(jobs)
      .where(
        and(
          eq(jobs.projectId, source),
          eq(jobs.type, 'text_index'),
          inArray(jobs.status, ['queued']),
        ),
      );
    const indexHandler = createTextIndexHandler({
      db: db(),
      clock,
      publish: () => Promise.resolve(),
    });
    for (const row of indexJobs) {
      const job = { name: 'text_index', data: { jobId: row.id }, attemptsMade: 0 };
      await indexHandler({
        job: job as unknown as Job<JobData>,
        logger: createMemoryLogger().logger,
      });
    }

    const projectId = await seed();
    await seedApprovedDocs(projectId, {
      ownerId,
      clock,
      checkService,
      approvalService,
      adapters,
      upTo: 'project_brief',
      contents: { project_brief: '# 작품 기획서\n\n## 로그라인\n눈먼 궁수가 변방 성채를 지킨다.' },
    });
    await addVersion(
      ownerId,
      projectId,
      'worldbuilding',
      `# 세계관 설정\n\n## 역사\n어느날 ${shared} 라고했다`,
      {
        now: new Date(clock.now()),
      },
    );
    await submitAndCheck(projectId, 'worldbuilding');
    const doc = await docRow(projectId, 'worldbuilding');
    expect(doc.status).toBe('blocked');
    const [blocked] = await reportsOf(doc.id);
    expect(blocked?.verdict).toBe('block');
    const items = blocked!.items as { itemCode: string; verdict: string | null }[];
    expect(items.find((item) => item.itemCode === 'text_similarity')?.verdict).toBe('block');

    await db()
      .update(projects)
      .set({ copyrightTextWarnChars: 50, copyrightTextBlockChars: 200 })
      .where(eq(projects.id, projectId));

    // 기준값 변경은 기존 보고서·상태를 바꾸지 않는다. 같은 내용을 draft로 다시 만들어 재검사를 시도한다.
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('blocked');
    expect(await reportsOf(doc.id)).toHaveLength(1);
    const blockedContent = `# 세계관 설정\n\n## 역사\n어느날 ${shared} 라고했다`;
    await versionService.saveContent(ownerId, projectId, 'worldbuilding', {
      content: `${blockedContent}\n` + '추가 문장',
    });
    await versionService.saveContent(ownerId, projectId, 'worldbuilding', {
      content: blockedContent,
    });

    const res = await submit(projectId, 'worldbuilding');
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'BLOCKED_CONTENT_UNCHANGED',
      details: { blockedReportId: blocked!.id },
    });
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('draft');
    const after = await reportsOf(doc.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      id: blocked!.id,
      verdict: 'block',
      reportHash: blocked!.reportHash,
    });
  });
});

describe('차단 해소 절차(06 FR-462, D-89)', () => {
  it('CF-GT-03 FR-462 TD-05 TD-06 TD-08 TD-11: block 구간 수정 → 재검사 pass → 승인 200, 이전 block 보고서 보존', async () => {
    const { projectId, documentId, reportId } = await blockedBrief();
    await versionService.saveContent(ownerId, projectId, 'project_brief', {
      content: FIXED_BRIEF,
    });
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');

    await submitAndCheck(projectId, 'project_brief');
    expect((await docRow(projectId, 'project_brief')).status).toBe('in_review');

    const res = await approve(projectId, 'project_brief');
    expect(res.status).toBe(200);
    expect((await docRow(projectId, 'project_brief')).status).toBe('approved');
    const reports = await reportsOf(documentId);
    expect(reports.map((r) => [r.id === reportId, r.verdict])).toEqual([
      [true, 'block'],
      [false, 'pass'],
    ]);
  });

  it('AC-462-4 COPYRIGHT_BLOCKED: blocked 상태에서 승인 요청 → 422, 승인 기록 없음', async () => {
    const { projectId, documentId } = await blockedBrief();
    const res = await approve(projectId, 'project_brief', {
      reason: '오탐이라고 판단해 승인합니다',
    });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('COPYRIGHT_BLOCKED');
    expect(await db().select().from(approvals).where(eq(approvals.documentId, documentId))).toEqual(
      [],
    );
  });

  it('FR-462 D-89 TD-01 TD-02: blocked ① "차단 사유 반영해 다시 생성" → payload avoidReportId = 최신 block 보고서, 생성 요청 마지막 블록에 회피 지시', async () => {
    const { projectId, reportId } = await blockedBrief();
    const { jobId } = await generationService.request(ownerId, projectId, 'project_brief', {
      mode: 'generate',
      instruction: '주제가를 새로 지어 줘',
    });
    const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(row?.payload).toMatchObject({ avoidReportId: reportId });

    const llm = createDocumentLlm(clock);
    llm.script('document_generation', [{ text: FIXED_BRIEF }]);
    await runDocumentGeneration(jobId, clock, llm, { queue });

    const [call] = generationCalls(llm);
    const blocks = call!.messages[0]!.content as { text: string }[];
    const last = blocks.at(-1)!.text;
    const lines = last.split('\n');
    expect(lines.slice(0, 2)).toEqual([
      `### [차단 회피 지시 · copyright_report:${reportId.slice(0, 8)}]`,
      '다음 구간은 저작권 검사에서 차단되었다. 같은 표현·이름·설정을 쓰지 말라:',
    ]);
    expect(lines.slice(2)).toEqual([
      expect.stringMatching(new RegExp(`^① 인용 ‘${LYRICS}’ — R-QT-3`)),
    ]);
    // 사용자 지시(<user_instruction>)와 별도 블록이고 회피 지시는 그 안에 들어가지 않는다.
    const instructionBlock = blocks.find((block) => block.text.includes('<user_instruction>'));
    expect(instructionBlock?.text).not.toContain('차단 회피 지시');
    expect((await docRow(projectId, 'project_brief')).status).toBe('copyright_check');
  });

  it('FR-462 D-89: blocked가 아닌 문서 생성 → avoidReportId null, 회피 지시 없음', async () => {
    const projectId = await seed();
    const { jobId } = await generationService.request(ownerId, projectId, 'project_brief', {
      mode: 'generate',
    });
    const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(row?.payload).toMatchObject({ avoidReportId: null });
    const llm = createDocumentLlm(clock);
    llm.script('document_generation', [{ text: FIXED_BRIEF }]);
    await runDocumentGeneration(jobId, clock, llm, { queue });
    const [call] = generationCalls(llm);
    const text = (call!.messages[0]!.content as { text: string }[]).map((b) => b.text).join('\n');
    expect(text).not.toContain('차단 회피 지시');
  });
});

describe('경고 승인·보고서(06 FR-461·470)', () => {
  it.each([
    ['trim 4자', '    짧은사유   ', 422],
    ['9자', '가나다라마바사아자', 422],
    ['10자', '가나다라마바사아자차', 200],
    ['2,000자', '가'.repeat(2_000), 200],
    ['2,001자', '가'.repeat(2_001), 400],
  ] as const)(
    'CF-GT-04 GWT-461-1 AC-461-1 WARN_REASON_REQUIRED VALIDATION_ERROR: warn 사유 %s → %i',
    async (_label, reason, status) => {
      const projectId = await warnBrief();
      const res = await approve(projectId, 'project_brief', { reason });
      expect(res.status).toBe(status);
      if (status === 422) expect((await errorOf(res)).code).toBe('WARN_REASON_REQUIRED');
      if (status === 400) expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
      expect((await docRow(projectId, 'project_brief')).status).toBe(
        status === 200 ? 'approved' : 'in_review',
      );
    },
  );

  it('GWT-461-2 AC-461-2 TD-11: warn 사유 앞뒤 공백 + 10자 → 200, approvals.reason = trim 값, copyright_report_id = 최신 보고서', async () => {
    const projectId = await warnBrief();
    const doc = await docRow(projectId, 'project_brief');
    const [report] = await reportsOf(doc.id);
    const res = await approve(projectId, 'project_brief', { reason: '  가나다라마바사아자차  ' });
    expect(res.status).toBe(200);
    const rows = await db().select().from(approvals).where(eq(approvals.documentId, doc.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: '가나다라마바사아자차',
      copyrightReportId: report!.id,
    });
  });

  it('CF-GT-05 R-EX-CR-2 CHECK_INCOMPLETE: 6항목 중 trademark_person만 실패 → 보고서 0, 파생 판정 not_checked, 승인 거절·승인 기록 없음', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'project_brief', WARN_BRIEF, {
      now: new Date(clock.now()),
    });
    const res = await submit(projectId, 'project_brief');
    const { jobId } = (await res.json()) as { jobId: string };
    await runDocumentCheck(jobId, clock, {
      trademark_person: { failWith: new RetryableExternalError('llm_failed') },
    });
    const [job] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(job?.error).toMatchObject({ code: 'CHECK_INCOMPLETE', item: 'trademark_person' });
    const doc = await docRow(projectId, 'project_brief');
    expect(await reportsOf(doc.id)).toEqual([]);
    const [project] = await db().select().from(projects).where(eq(projects.id, projectId));
    const board = await getDocumentBoard(ownerId, project!);
    expect(board.documents.find((d) => d.type === 'project_brief')?.verdict).toBe('not_checked');

    // 02 1.3: 실패 복구로 draft라 TD-11 상태 확인에서 먼저 거절된다(D-744). 보고서 없는 in_review의 G-REPORT는 단위 테스트.
    const approveRes = await approve(projectId, 'project_brief', { reason: '가'.repeat(20) });
    expect(approveRes.status).toBe(409);
    expect((await errorOf(approveRes)).code).toBe('DOCUMENT_INVALID_TRANSITION');
    expect(await db().select().from(approvals).where(eq(approvals.documentId, doc.id))).toEqual([]);
  });

  it('CF-GT-06 GWT-470-1 AC-470-1: 운영 항목 보고서 items 6개 고정 순서, engine.promptVersions에 LLM 항목·장르 템플릿 버전', async () => {
    const projectId = await warnBrief();
    const doc = await docRow(projectId, 'project_brief');
    const [report] = await reportsOf(doc.id);
    const items = report!.items as { itemCode: string }[];
    expect(items.map((item) => item.itemCode)).toEqual([
      'input_filter',
      'proper_noun',
      'plot_similarity',
      'text_similarity',
      'quotation',
      'trademark_person',
    ]);
    const engine = report!.engine as { promptVersions: Record<string, string> };
    expect(Object.keys(engine.promptVersions).sort()).toEqual(
      ['genreTemplate', 'plot_similarity', 'quotation', 'trademark_person'].sort(),
    );
  });
});
