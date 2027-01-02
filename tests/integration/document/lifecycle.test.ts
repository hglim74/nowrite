// D-08 제출·D-09 재확인과 J5 결과 반영(03 FR-127·FR-128·FR-142, 02 TD-06~10, 06 FR-401·402·460·470, T-207).
// 큐는 메모리 QueuePort, 시각은 FakeClock, 검사 항목은 팩토리 주입 FakeCopyrightItem이다(D-187, 14 3.1).
// J5는 핸들러를 직접 불러 실행한다(BullMQ 없이 jobs.id만 넘김).
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { PUT as contentPut } from '@/app/api/projects/[projectId]/documents/[docType]/content/route';
import { POST as reconfirmPost } from '@/app/api/projects/[projectId]/documents/[docType]/reconfirm/route';
import { POST as submitPost } from '@/app/api/projects/[projectId]/documents/[docType]/submit/route';
import { getDb } from '@/db/client';
import { copyrightFindings, copyrightReports, documents, jobs, projects } from '@/db/schema';
import { COPYRIGHT_ITEM_CODES, type DocumentType } from '@/db/schema/enums';
import type { CopyrightItemResult } from '@/db/schema/json-types';
import type { PlagiarismChecker } from '@/server/adapters/plagiarism';
import { createCopyrightItemRegistry } from '@/server/domain/copyright';
import {
  createDocumentCheckService,
  createDocumentVersionService,
  type DocumentCheckService,
  type DocumentVersionService,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';
import { RetryableExternalError } from '@/server/errors';
import type { EventData } from '@/server/events/schemas';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import { JOB_RECOVERIES } from '@/server/jobs/handlers/recoveries';
import type { JobData } from '@/server/jobs/registry';
import { createJobService } from '@/server/jobs/service';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { addVersion, docRow, forceApproved, forceStale } from '../../helpers/documents';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import {
  fakeCopyrightEngine,
  fakeCopyrightItems,
  type FakeCopyrightItemOptions,
  fakeFinding,
} from '../../helpers/fake-copyright';
import { createMemoryLogger } from '../../helpers/memory-logger';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteDocumentVersionService?: DocumentVersionService;
  __nowriteDocumentCheckService?: DocumentCheckService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let userEvents: EventData<'entity.updated'>[];
let jobEvents: { type: string; data: Record<string, unknown> }[];

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const post = (handler: Handler, path: string, params: Record<string, string>, body?: unknown) => {
  const headers = new Headers({ origin: ORIGIN, cookie });
  if (body !== undefined) headers.set('content-type', 'application/json');
  return handler(
    new Request(`${ORIGIN}${path}`, {
      method: body === undefined ? 'POST' : 'PUT',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );
};

const base = (projectId: string, docType: DocumentType) =>
  `/api/projects/${projectId}/documents/${docType}`;

const submit = (projectId: string, docType: DocumentType) =>
  post(submitPost, `${base(projectId, docType)}/submit`, { projectId, docType });

const reconfirm = (projectId: string, docType: DocumentType) =>
  post(reconfirmPost, `${base(projectId, docType)}/reconfirm`, { projectId, docType });

const saveContent = async (projectId: string, docType: DocumentType, content: string) => {
  const res = await post(
    contentPut,
    `${base(projectId, docType)}/content`,
    { projectId, docType },
    {
      content,
    },
  );
  expect(res.status).toBe(200);
};

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

// 제출 202 후 jobId
const submitOk = async (projectId: string, docType: DocumentType) => {
  const res = await submit(projectId, docType);
  expect(res.status).toBe(202);
  return ((await res.json()) as { jobId: string }).jobId;
};

const runCheck = (
  jobId: string,
  overrides: Partial<Record<(typeof COPYRIGHT_ITEM_CODES)[number], FakeCopyrightItemOptions>> = {},
  plagiarism?: PlagiarismChecker,
) => {
  const items = fakeCopyrightItems(overrides);
  const engine = fakeCopyrightEngine();
  const handler = createCopyrightCheckHandler({
    db: db(),
    clock,
    publish: (_projectId, type, data) => {
      jobEvents.push({ type, data: data });
      return Promise.resolve();
    },
    registry: createCopyrightItemRegistry(items),
    engineBase: {
      appVersion: engine.appVersion,
      webSearch: engine.webSearch,
      embedding: engine.embedding,
      lexiconVersion: engine.lexiconVersion,
      normalizerVersion: engine.normalizerVersion,
    },
    ...(plagiarism === undefined ? {} : { plagiarism }),
  });
  const job = {
    name: 'copyright_check',
    data: { jobId },
    attemptsMade: 0,
  } as unknown as Job<JobData>;
  return { items, done: handler({ job, logger: createMemoryLogger().logger }) };
};

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  if (row === undefined) throw new Error('no job');
  return row;
};

const checkJobsOf = (projectId: string) =>
  db()
    .select()
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.type, 'copyright_check')));

const reportsOf = async (documentId: string) =>
  db().select().from(copyrightReports).where(eq(copyrightReports.documentId, documentId));

// ① AI 생성 버전 v1이 있는 draft
const seedDraftBrief = async (content = '# 기획서\n회귀한 검사의 이야기') => {
  const projectId = await seed();
  await addVersion(ownerId, projectId, 'project_brief', content, { now: new Date(clock.now()) });
  return projectId;
};

const searchFailed = () => new RetryableExternalError('search_failed');

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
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
  userEvents = [];
  jobEvents = [];
  const publish = (_projectId: string, type: string, data: unknown) => {
    if (type === 'entity.updated') userEvents.push(data as EventData<'entity.updated'>);
    return Promise.resolve();
  };
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteDocumentVersionService = createDocumentVersionService({
    db: db(),
    clock,
    logger: createMemoryLogger().logger,
    publish,
    loadSummary: loadDocumentSummary,
  });
  globals.__nowriteDocumentCheckService = createDocumentCheckService({
    db: db(),
    queue,
    clock,
    logger: createMemoryLogger().logger,
    publish,
    loadSummary: loadDocumentSummary,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
  });
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteDocumentVersionService;
  delete globals.__nowriteDocumentCheckService;
});

describe('D-08 POST …/submit(FR-127, TD-06)', () => {
  it('GWT-127-1 AC-127-1 CONTENT_EMPTY: 버전 없는 draft 제출 → 422, 작업 등록 0', async () => {
    const projectId = await seed();
    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('CONTENT_EMPTY');
    expect(await checkJobsOf(projectId)).toHaveLength(0);
  });

  it('AC-127-3 TD-06: 정상 제출 → 202, copyright_check(check_entry draft), basis 갱신, J5 행 queued·큐 등록, settingsSnapshot 고정', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'project_brief', '# 기획서\n본문');
    await forceApproved(projectId, 'project_brief');
    await addVersion(ownerId, projectId, 'worldbuilding', '# 세계관\n본문');
    const brief = await docRow(projectId, 'project_brief');

    const res = await submit(projectId, 'worldbuilding');
    expect(res.status).toBe(202);
    const body = (await res.json()) as { jobId: string; document: Json };
    expect(body.document).toMatchObject({ type: 'worldbuilding', status: 'copyright_check' });

    const doc = await docRow(projectId, 'worldbuilding');
    expect(doc).toMatchObject({ status: 'copyright_check', checkEntry: 'draft' });
    // ②의 직접 의존은 ①뿐이다(프로젝트 설정 rev는 ①만 기록)
    expect(doc.basis).toEqual({
      project_brief: brief.approvedVersionId,
    });

    const job = await jobRow(body.jobId);
    expect(job).toMatchObject({
      type: 'copyright_check',
      status: 'queued',
      targetType: 'document',
      targetId: doc.id,
    });
    expect(job.payload).toMatchObject({
      target: { targetType: 'document', targetId: doc.id, versionId: doc.currentVersionId },
      settingsSnapshot: {
        textWarnChars: 20,
        textBlockChars: 50,
        properNounMaxSearch: 30,
        searchCacheDays: 30,
        splitChars: 40_000,
      },
    });
    expect(queue.added.map((item) => item.jobId)).toContain(body.jobId);
    expect(userEvents.at(-1)).toMatchObject({
      entityId: doc.id,
      status: 'copyright_check',
      prevStatus: 'draft',
      transition: 'TD-06',
      cause: { kind: 'user' },
    });
  });

  it('TD-06 DOCUMENT_DEPENDENCY_NOT_APPROVED: ① 미승인 상태에서 ② 제출 → 422(details.documents ①)', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'worldbuilding', '# 세계관\n본문');
    const res = await submit(projectId, 'worldbuilding');
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      details: { documents: ['project_brief'] },
    });
  });

  it('TD-06 JOB_ALREADY_RUNNING·DOCUMENT_INVALID_TRANSITION: 검사 중 재제출 → 409, 작업 1건', async () => {
    const projectId = await seedDraftBrief();
    await submitOk(projectId, 'project_brief');
    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(409);
    expect(['JOB_ALREADY_RUNNING', 'DOCUMENT_INVALID_TRANSITION']).toContain(
      (await errorOf(res)).code,
    );
    expect(await checkJobsOf(projectId)).toHaveLength(1);
  });

  it('AC-108-3 PROJECT_ARCHIVED: 보관 프로젝트 제출 → 409', async () => {
    const projectId = await seedDraftBrief();
    await db().update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, projectId));
    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('PROJECT_ARCHIVED');
  });

  it('PROJECT_NOT_FOUND: 없는 프로젝트 → 404', async () => {
    const res = await submit('01900000-0000-7000-8000-000000000000', 'project_brief');
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('PROJECT_NOT_FOUND');
  });
});

describe('J5 결과 반영(FR-128, TD-08~10)', () => {
  it('AC-128-1 GWT-128-1 TD-08: 최종 warn → in_review, 보고서 1건(verdict warn), job.succeeded에 reportId·verdict', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { text_similarity: { findings: [fakeFinding('warn')] } }).done;

    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe('in_review');
    const reports = await reportsOf(doc.id);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.verdict).toBe('warn');
    const job = await jobRow(jobId);
    expect(job.status).toBe('succeeded');
    expect(job.result!).toMatchObject({ reportId: reports[0]?.id, verdict: 'warn' });
    const types = jobEvents.map((event) => event.type);
    expect(types.indexOf('entity.updated')).toBeLessThan(types.indexOf('job.succeeded'));
    expect(jobEvents.find((event) => event.type === 'entity.updated')?.data).toMatchObject({
      status: 'in_review',
      prevStatus: 'copyright_check',
      transition: 'TD-08',
      cause: { kind: 'job', jobId },
    });
  });

  it('AC-128-2 TD-09 AC-127-2 BLOCKED_CONTENT_UNCHANGED: block → blocked, 같은 내용으로 되돌아와 제출하면 422', async () => {
    const content = '# 기획서\n차단될 내용';
    const projectId = await seedDraftBrief(content);
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { proper_noun: { findings: [fakeFinding('block')] } }).done;
    expect((await docRow(projectId, 'project_brief')).status).toBe('blocked');

    // 다른 내용 → 차단 내용으로 다시 저장(D-53: 현재와 같은 내용은 버전을 만들지 않으므로 두 번 저장)
    await saveContent(projectId, 'project_brief', '# 기획서\n고친 내용');
    await saveContent(projectId, 'project_brief', content);
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
    const res = await submit(projectId, 'project_brief');
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('BLOCKED_CONTENT_UNCHANGED');

    // 내용이 다르면 제출된다
    await saveContent(projectId, 'project_brief', '# 기획서\n고친 내용 2');
    expect((await submit(projectId, 'project_brief')).status).toBe(202);
  });

  it('AC-128-3 GWT-128-2 TD-10: 검사 실패(check_entry draft) → draft, copyright_reports 증가 0', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { proper_noun: { failWith: searchFailed() } }).done;
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe('draft');
    expect(await reportsOf(doc.id)).toHaveLength(0);
    expect(jobEvents.find((event) => event.type === 'entity.updated')?.data).toMatchObject({
      status: 'draft',
      transition: 'TD-10',
    });
  });

  it('TD-10 J-03: queued 검사 작업 취소 → canceled, 문서 check_entry(draft)로 복귀, 보고서 0건', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    const service = createJobService({
      db: db(),
      queue,
      clock,
      publish: () => Promise.resolve(),
      logger: createMemoryLogger().logger,
      recoveries: JOB_RECOVERIES,
    });
    await service.cancelJob(ownerId, jobId);
    expect((await jobRow(jobId)).status).toBe('canceled');
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe('draft');
    expect(await reportsOf(doc.id)).toHaveLength(0);
  });

  it('TD-10 JOB_CANCELED: 실행 전 취소 요청이 있으면 항목을 돌리지 않고 canceled + draft', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await db()
      .update(jobs)
      .set({ cancelRequestedAt: new Date(clock.now()) })
      .where(eq(jobs.id, jobId));
    const { items, done } = runCheck(jobId);
    await done;
    expect(items.every((item) => item.calls.length === 0)).toBe(true);
    const job = await jobRow(jobId);
    expect(job.status).toBe('canceled');
    expect(job.error!.code).toBe('JOB_CANCELED');
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
  });
});

describe('D-09 POST …/reconfirm(FR-142, TD-07)', () => {
  const seedStaleCharacters = async () => {
    const projectId = await seed();
    for (const type of ['project_brief', 'worldbuilding', 'characters'] as const) {
      await addVersion(ownerId, projectId, type, `# ${type}\n본문`);
      await forceApproved(projectId, type);
    }
    await forceStale(projectId, 'characters', 'worldbuilding');
    return projectId;
  };

  it('GWT-142-1 AC-142-1 TD-07: ③ stale(upstream_changed), ①② approved → 202, copyright_check(check_entry stale), pass → in_review', async () => {
    const projectId = await seedStaleCharacters();
    const before = await docRow(projectId, 'characters');
    const res = await reconfirm(projectId, 'characters');
    expect(res.status).toBe(202);
    const { jobId } = (await res.json()) as { jobId: string };
    const doc = await docRow(projectId, 'characters');
    expect(doc).toMatchObject({ status: 'copyright_check', checkEntry: 'stale' });
    // 현재 버전(=승인 버전)을 그대로 재검사한다
    expect((await jobRow(jobId)).payload).toMatchObject({
      target: { versionId: before.approvedVersionId },
    });
    expect(userEvents.at(-1)).toMatchObject({ transition: 'TD-07', prevStatus: 'stale' });

    await runCheck(jobId).done;
    const after = await docRow(projectId, 'characters');
    expect(after.status).toBe('in_review');
    expect((await reportsOf(after.id))[0]?.verdict).toBe('pass');
  });

  it('TD-10 TD-07: 재확인 검사 실패 → stale로 복귀(stale_reason 유지), 보고서 0건', async () => {
    const projectId = await seedStaleCharacters();
    const res = await reconfirm(projectId, 'characters');
    const { jobId } = (await res.json()) as { jobId: string };
    await runCheck(jobId, { quotation: { failWith: searchFailed() } }).done;
    const doc = await docRow(projectId, 'characters');
    expect(doc).toMatchObject({ status: 'stale', staleReason: 'upstream_changed' });
    expect(await reportsOf(doc.id)).toHaveLength(0);
  });

  it('AC-142-2 DOCUMENT_DEPENDENCY_NOT_APPROVED: ⑤ stale, ④ stale → ⑤ 재확인 422(details.documents ④)', async () => {
    const projectId = await seed();
    for (const type of [
      'project_brief',
      'worldbuilding',
      'characters',
      'arc_structure',
      'episode_outline',
    ] as const) {
      await addVersion(ownerId, projectId, type, `# ${type}\n본문`);
      await forceApproved(projectId, type);
    }
    await forceStale(projectId, 'arc_structure', 'characters');
    await forceStale(projectId, 'episode_outline', 'arc_structure');
    const res = await reconfirm(projectId, 'episode_outline');
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      details: { documents: ['arc_structure'] },
    });
  });

  it('TD-07 DOCUMENT_INVALID_TRANSITION: stale가 아닌 draft 문서 재확인 → 409', async () => {
    const projectId = await seedDraftBrief();
    const res = await reconfirm(projectId, 'project_brief');
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('DOCUMENT_INVALID_TRANSITION');
  });
});

describe('J5 검사 항목·보고서(FR-401·402·460·470)', () => {
  // ①~⑤ 승인, ⑥ AI 생성 draft
  const seedStyleGuide = async () => {
    const projectId = await seed();
    for (const type of ['project_brief', 'worldbuilding', 'characters'] as const) {
      await addVersion(ownerId, projectId, type, `# ${type}\n본문`);
      await forceApproved(projectId, type);
    }
    await addVersion(ownerId, projectId, 'style_guide', '# 문체\n본문');
    return projectId;
  };

  const itemsOf = async (documentId: string) => {
    const [report] = await reportsOf(documentId);
    if (report === undefined) throw new Error('no report');
    return { report, items: report.items as CopyrightItemResult[] };
  };

  it('GWT-401-1 AC-401-1: ⑥ 문체 가이드 검사 → plot_similarity만 applicable false, 그 항목은 실행하지 않음', async () => {
    const projectId = await seedStyleGuide();
    const jobId = await submitOk(projectId, 'style_guide');
    const { items, done } = runCheck(jobId);
    await done;
    const doc = await docRow(projectId, 'style_guide');
    const { items: results } = await itemsOf(doc.id);
    expect(results.filter((item) => !item.applicable).map((item) => item.itemCode)).toEqual([
      'plot_similarity',
    ]);
    expect(items.find((item) => item.itemCode === 'plot_similarity')?.calls).toHaveLength(0);
  });

  it('AC-401-2: 사람이 직접 편집한 버전(source human_edit) 검사 → input_filter.applicable false', async () => {
    const projectId = await seed();
    await saveContent(projectId, 'project_brief', '# 기획서\n사람이 쓴 본문');
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId).done;
    const doc = await docRow(projectId, 'project_brief');
    const { items } = await itemsOf(doc.id);
    expect(items.find((item) => item.itemCode === 'input_filter')?.applicable).toBe(false);
  });

  it('AC-401-3: 지시문 없이 AI 생성한 ② 검사 → input_filter applicable true, verdict pass, 발견 0건', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'project_brief', '# 기획서\n본문');
    await forceApproved(projectId, 'project_brief');
    await addVersion(ownerId, projectId, 'worldbuilding', '# 세계관\n본문');
    const jobId = await submitOk(projectId, 'worldbuilding');
    await runCheck(jobId).done;
    const doc = await docRow(projectId, 'worldbuilding');
    const { report, items } = await itemsOf(doc.id);
    expect(items.find((item) => item.itemCode === 'input_filter')).toMatchObject({
      applicable: true,
      verdict: 'pass',
    });
    const findings = await db()
      .select()
      .from(copyrightFindings)
      .where(eq(copyrightFindings.reportId, report.id));
    expect(findings).toHaveLength(0);
  });

  it('GWT-492-1 AC-492-1: 기본(none) 어댑터 → 보고서 externalPlagiarism not_checked·none, 판정은 항목 결과대로', async () => {
    const projectId = await seedDraftBrief('# 기획서\n외부 표절 검사 대상');
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { text_similarity: { findings: [fakeFinding('warn')] } }).done;

    const [report] = await reportsOf((await docRow(projectId, 'project_brief')).id);
    expect(report?.externalPlagiarism).toEqual({ status: 'not_checked', provider: 'none' });
    expect(report?.verdict).toBe('warn');
  });

  it('FR-492 어댑터는 검사 대상 텍스트로 1회 호출되고, 실패하면 보고서 없이 검사 전체가 실패한다(D-86)', async () => {
    const texts: string[] = [];
    const failing: PlagiarismChecker = {
      name: 'failing',
      check: (text) => {
        texts.push(text);
        return Promise.reject(new RetryableExternalError('timeout'));
      },
    };
    const projectId = await seedDraftBrief('# 기획서\n외부로 보낼 본문');
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, {}, failing).done;

    expect(texts).toEqual(['# 기획서\n외부로 보낼 본문']);
    expect((await jobRow(jobId)).status).toBe('failed');
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe('draft');
    expect(await reportsOf(doc.id)).toHaveLength(0);
  });

  it('GWT-402-1 AC-402-1 CHECK_INCOMPLETE: proper_noun 검색 재시도 소진 → 보고서 0, 상태 = check_entry, error.item proper_noun·cause search_failed', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { proper_noun: { failWith: searchFailed() } }).done;
    const job = await jobRow(jobId);
    expect(job.status).toBe('failed');
    expect(job.error!).toMatchObject({
      code: 'CHECK_INCOMPLETE',
      item: 'proper_noun',
      cause: 'search_failed',
    });
    expect(job.error!.message).toContain('고유명사 충돌');
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe(doc.checkEntry);
    expect(await reportsOf((await docRow(projectId, 'project_brief')).id)).toHaveLength(0);
  });

  it('GWT-402-3 CHECK_INCOMPLETE: 웹 검색 타임아웃(재시도 포함) → cause timeout, 보고서 0, 문서 draft', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, {
      trademark_person: { failWith: new RetryableExternalError('timeout') },
    }).done;
    expect((await jobRow(jobId)).error!).toMatchObject({
      code: 'CHECK_INCOMPLETE',
      item: 'trademark_person',
      cause: 'timeout',
    });
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.status).toBe('draft');
    expect(await reportsOf(doc.id)).toHaveLength(0);
  });

  it('AC-460-4 CHECK_INCOMPLETE: quotation 실패 → 보고서 0건, 먼저 끝난 직렬 항목이 있어도 저장하지 않음', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    const { items, done } = runCheck(jobId, {
      quotation: { failWith: new RetryableExternalError('llm_failed') },
    });
    await done;
    expect(items.find((item) => item.itemCode === 'text_similarity')?.calls).toHaveLength(1);
    expect((await jobRow(jobId)).error!).toMatchObject({
      code: 'CHECK_INCOMPLETE',
      item: 'quotation',
      cause: 'llm_failed',
    });
    expect(await reportsOf((await docRow(projectId, 'project_brief')).id)).toHaveLength(0);
  });

  it('INTERNAL: 외부 오류가 아닌 항목 예외 → failed INTERNAL, 보고서 0, 문서 draft', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, { plot_similarity: { failWith: new TypeError('bug') } }).done;
    expect((await jobRow(jobId)).error!.code).toBe('INTERNAL');
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
    expect(await reportsOf((await docRow(projectId, 'project_brief')).id)).toHaveLength(0);
  });

  it('AC-402-2: 검사 등록 후 프로젝트 기준값 50→80 변경 → 보고서 settingsSnapshot.textBlockChars 50', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await db()
      .update(projects)
      .set({ copyrightTextBlockChars: 80 })
      .where(eq(projects.id, projectId));
    await runCheck(jobId).done;
    const doc = await docRow(projectId, 'project_brief');
    const { report } = await itemsOf(doc.id);
    expect(report.settingsSnapshot).toMatchObject({ textBlockChars: 50, textWarnChars: 20 });
  });

  it('GWT-470-1 AC-470-1 AC-470-2 AC-470-3: 보고서 items 6개 고정 순서, 발견 사항 구간·근거, 검사 시각, engine.models는 항목 응답 모델', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    await runCheck(jobId, {
      quotation: {
        findings: [
          fakeFinding('warn', {
            comparison: { sourceType: 'web', title: '비교 작품', url: 'https://example.com' },
          }),
        ],
        model: 'claude-sonnet-5-5-20270101',
      },
    }).done;
    const doc = await docRow(projectId, 'project_brief');
    const { report, items } = await itemsOf(doc.id);
    expect(items.map((item) => item.itemCode)).toEqual([...COPYRIGHT_ITEM_CODES]);
    expect(report).toMatchObject({
      verdict: 'warn',
      jobId,
      targetType: 'document',
      documentVersionId: doc.currentVersionId,
    });
    expect(report.checkCompletedAt).toBeInstanceOf(Date);
    expect(report.engine).toMatchObject({
      models: [{ itemCode: 'quotation', model: 'claude-sonnet-5-5-20270101' }],
      promptVersions: { genreTemplate: 'fantasy@1' },
    });
    expect(report.reportHash).toMatch(/^[0-9a-f]{64}$/);
    const findings = await db()
      .select()
      .from(copyrightFindings)
      .where(eq(copyrightFindings.reportId, report.id));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      itemCode: 'quotation',
      excerpt: '테스트',
      evidence: 'R-FAKE-1',
    });
    expect(findings[0]).toMatchObject({
      spanStart: 0,
      spanEnd: 4,
      comparison: { title: '비교 작품' },
    });
  });

  it('09 5.6 TARGET_STATE_CHANGED: 저장 시점에 문서가 copyright_check가 아니면 결과를 버리고 canceled', async () => {
    const projectId = await seedDraftBrief();
    const jobId = await submitOk(projectId, 'project_brief');
    const doc = await docRow(projectId, 'project_brief');
    // 다른 경로로 문서가 먼저 복구된 상황(불변식 밖 경합 재현)
    await db().update(documents).set({ status: 'draft' }).where(eq(documents.id, doc.id));
    await runCheck(jobId).done;
    const job = await jobRow(jobId);
    expect(job.status).toBe('canceled');
    expect(job.error!.code).toBe('TARGET_STATE_CHANGED');
    expect(await reportsOf(doc.id)).toHaveLength(0);
  });
});
