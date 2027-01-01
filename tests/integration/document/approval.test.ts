// D-10 승인·D-11 수정 요청·D-12 승인 이력(03 FR-130~132·FR-140, 02 TD-11~13·6.4, 08 3.3, T-208 A).
// 검토 대기(in_review)는 D-08 제출 → J5 핸들러(FakeCopyrightItem) 실제 경로로 만들고, 앞 문서의 승인 상태는
// 직접 쓰기 빌더(forceApproved·forceStale)로 만든다(14 2.5). 큐는 메모리 QueuePort, 시각은 FakeClock이다.
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as approvalsGet } from '@/app/api/projects/[projectId]/documents/[docType]/approvals/route';
import { POST as approvePost } from '@/app/api/projects/[projectId]/documents/[docType]/approve/route';
import { PUT as contentPut } from '@/app/api/projects/[projectId]/documents/[docType]/content/route';
import { POST as requestChangesPost } from '@/app/api/projects/[projectId]/documents/[docType]/request-changes/route';
import { POST as submitPost } from '@/app/api/projects/[projectId]/documents/[docType]/submit/route';
import { getDb } from '@/db/client';
import {
  approvals,
  copyrightReports,
  documents,
  episodeBeatsVersions,
  episodes,
} from '@/db/schema';
import { type COPYRIGHT_ITEM_CODES, DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import { createCopyrightItemRegistry } from '@/server/domain/copyright';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  createDocumentVersionService,
  type DocumentApprovalService,
  type DocumentCheckService,
  type DocumentVersionService,
  loadApprovalImpact,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';
import type { EventData } from '@/server/events/schemas';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import type { JobData } from '@/server/jobs/registry';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { addVersion, docRow, forceApproved, forceStale, sha256 } from '../../helpers/documents';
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
  __nowriteDocumentApprovalService?: DocumentApprovalService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let userEvents: EventData<'entity.updated'>[];

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (
  handler: Handler,
  method: 'GET' | 'POST' | 'PUT',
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

const approve = (projectId: string, docType: DocumentType, body: Json = {}) =>
  call(approvePost, 'POST', `${base(projectId, docType)}/approve`, { projectId, docType }, body);

const requestChanges = (projectId: string, docType: DocumentType, body: Json = {}) =>
  call(
    requestChangesPost,
    'POST',
    `${base(projectId, docType)}/request-changes`,
    { projectId, docType },
    body,
  );

const listApprovals = (projectId: string, docType: DocumentType, query = '') =>
  call(approvalsGet, 'GET', `${base(projectId, docType)}/approvals${query}`, {
    projectId,
    docType,
  });

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

// J5를 핸들러로 직접 실행한다(BullMQ 없이 jobs.id만 넘김).
const runCheck = async (
  jobId: string,
  overrides: Partial<Record<(typeof COPYRIGHT_ITEM_CODES)[number], FakeCopyrightItemOptions>> = {},
) => {
  const engine = fakeCopyrightEngine();
  const handler = createCopyrightCheckHandler({
    db: db(),
    clock,
    publish: () => Promise.resolve(),
    registry: createCopyrightItemRegistry(fakeCopyrightItems(overrides)),
    engineBase: {
      appVersion: engine.appVersion,
      webSearch: engine.webSearch,
      embedding: engine.embedding,
      lexiconVersion: engine.lexiconVersion,
      normalizerVersion: engine.normalizerVersion,
    },
  });
  const job = {
    name: 'copyright_check',
    data: { jobId },
    attemptsMade: 0,
  } as unknown as Job<JobData>;
  await handler({ job, logger: createMemoryLogger().logger });
};

const WARN = { text_similarity: { findings: [fakeFinding('warn')] } };
const BLOCK = { text_similarity: { findings: [fakeFinding('block')] } };

// 현재 버전을 제출하고 검사를 끝낸다(TD-06 → TD-08/09). 판정은 overrides로 고른다.
const submitAndCheck = async (
  projectId: string,
  docType: DocumentType,
  overrides: Parameters<typeof runCheck>[1] = {},
) => {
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
  await runCheck(jobId, overrides);
  await clock.advance(1_000);
};

// 본문을 직접 편집해 새 버전을 만든다(D-04, TD-05 → draft).
const editContent = async (projectId: string, docType: DocumentType, content: string) => {
  const res = await call(
    contentPut,
    'PUT',
    `${base(projectId, docType)}/content`,
    { projectId, docType },
    { content },
  );
  expect(res.status).toBe(200);
};

// 앞 문서들을 승인본으로 만든다(직접 쓰기 빌더).
const approveUpstream = async (projectId: string, types: readonly DocumentType[]) => {
  for (const type of types) {
    await addVersion(ownerId, projectId, type, `# ${type}\n승인본 v1`, {
      now: new Date(clock.now()),
    });
    await forceApproved(projectId, type);
  }
};

// ① 승인 + ② 검토 대기(판정 overrides)
const seedWorldbuildingInReview = async (overrides: Parameters<typeof runCheck>[1] = {}) => {
  const projectId = await seed();
  await approveUpstream(projectId, ['project_brief']);
  await addVersion(ownerId, projectId, 'worldbuilding', '# 세계관\n무림 세계', {
    now: new Date(clock.now()),
  });
  await submitAndCheck(projectId, 'worldbuilding', overrides);
  expect((await docRow(projectId, 'worldbuilding')).status).toBe(
    overrides === BLOCK ? 'blocked' : 'in_review',
  );
  return projectId;
};

const approvalsOf = (documentId: string) =>
  db().select().from(approvals).where(eq(approvals.documentId, documentId));

const latestReportOf = async (versionId: string) => {
  const rows = await db()
    .select()
    .from(copyrightReports)
    .where(eq(copyrightReports.documentVersionId, versionId));
  return rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
};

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
  const publish = (_projectId: string, type: string, data: unknown) => {
    if (type === 'entity.updated') userEvents.push(data as EventData<'entity.updated'>);
    return Promise.resolve();
  };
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

describe('D-10 POST …/approve(FR-130, TD-11)', () => {
  it('AC-130-1 WARN_REASON_REQUIRED: warn 판정 + 사유 9자 → 422(details minLength·actualLength), Approval 미생성', async () => {
    const projectId = await seedWorldbuildingInReview(WARN);
    const res = await approve(projectId, 'worldbuilding', { reason: '가나다라마바사아자' });
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 9 },
    });
    const doc = await docRow(projectId, 'worldbuilding');
    expect(doc.status).toBe('in_review');
    expect(await approvalsOf(doc.id)).toHaveLength(0);
  });

  it('GWT-130-1 AC-130-1 D-10 TD-11 WARN_REASON_REQUIRED: 사유 "확인함"(3자) → 422', async () => {
    const projectId = await seedWorldbuildingInReview(WARN);
    const res = await approve(projectId, 'worldbuilding', { reason: '확인함' });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('WARN_REASON_REQUIRED');
  });

  it('AC-130-2 TD-11: warn + 사유 10자 이상 → 200, Approval.reason 저장(trim), copyright_report_id = 최신 보고서, 승인 버전 갱신', async () => {
    const projectId = await seedWorldbuildingInReview(WARN);
    const before = await docRow(projectId, 'worldbuilding');
    const report = await latestReportOf(before.currentVersionId!);
    const reason = '일반 명사 조합이라 고유성이 낮음을 확인함';

    const res = await approve(projectId, 'worldbuilding', {
      reason: `  ${reason}  `,
      reportId: report!.id,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body).toMatchObject({
      document: { type: 'worldbuilding', status: 'approved', approvedVersionNo: 1 },
      approval: { decision: 'approve', reason, copyrightReportId: report!.id },
      impact: {
        contentChanged: false,
        staleDocuments: [],
        resetEpisodes: [],
        dictionaryUpdated: true,
        writingGate: { open: false },
      },
    });

    const doc = await docRow(projectId, 'worldbuilding');
    expect(doc).toMatchObject({
      status: 'approved',
      approvedVersionId: before.currentVersionId,
      staleReason: null,
    });
    const rows = await approvalsOf(doc.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      targetType: 'document',
      decision: 'approve',
      approverId: ownerId,
      reason,
      copyrightReportId: report!.id,
      documentVersionId: before.currentVersionId,
    });
    expect(userEvents).toContainEqual(
      expect.objectContaining({
        entityId: doc.id,
        status: 'approved',
        prevStatus: 'in_review',
        transition: 'TD-11',
        cause: { kind: 'user' },
      }),
    );
  });

  it('GWT-130-2 D-10 TD-11 pass 판정은 사유 없이 승인되고 reason은 null로 저장된다', async () => {
    const projectId = await seedWorldbuildingInReview();
    const res = await approve(projectId, 'worldbuilding', { reason: '   ' });
    expect(res.status).toBe(200);
    const doc = await docRow(projectId, 'worldbuilding');
    expect((await approvalsOf(doc.id))[0]?.reason).toBeNull();
  });

  it('AC-130-3 EPISODE_JOB_RUNNING: 3화가 generating → 409', async () => {
    const projectId = await seedWorldbuildingInReview();
    const [episode] = await db()
      .select()
      .from(episodes)
      .where(and(eq(episodes.projectId, projectId), eq(episodes.number, 3)));
    expect(episode).toBeDefined();
    const beatsId = uuidv7();
    const beats = [1, 2, 3].map((index) => ({
      index,
      purpose: '전개',
      characters: ['이서준'],
      summary: `비트 ${String(index)}`,
    }));
    await db()
      .insert(episodeBeatsVersions)
      .values({
        id: beatsId,
        ownerId,
        projectId,
        episodeId: episode!.id,
        versionNo: 1,
        beats,
        beatCount: beats.length,
        contentHash: sha256(JSON.stringify(beats)),
        createdBy: 'human',
        source: 'human_edit',
      });
    await db()
      .update(episodes)
      .set({ status: 'generating', preJobStatus: 'beats_approved', currentBeatsVersionId: beatsId })
      .where(eq(episodes.id, episode!.id));

    const res = await approve(projectId, 'worldbuilding');
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('EPISODE_JOB_RUNNING');
  });

  it('AC-130-4 COPYRIGHT_BLOCKED: blocked 상태에서 승인 → 422', async () => {
    const projectId = await seedWorldbuildingInReview(BLOCK);
    const res = await approve(projectId, 'worldbuilding', { reason: '가'.repeat(20) });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('COPYRIGHT_BLOCKED');
    expect(await approvalsOf((await docRow(projectId, 'worldbuilding')).id)).toHaveLength(0);
  });

  it('AC-130-5 TD-11: 6종 중 마지막 문서(⑥) 승인 → impact.writingGate.open = true', async () => {
    const projectId = await seed();
    await approveUpstream(projectId, [
      'project_brief',
      'worldbuilding',
      'characters',
      'arc_structure',
      'episode_outline',
    ]);
    await addVersion(ownerId, projectId, 'style_guide', '# 문체\n간결체', {
      now: new Date(clock.now()),
    });
    await submitAndCheck(projectId, 'style_guide');

    const res = await approve(projectId, 'style_guide');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { impact: Json }).impact).toMatchObject({
      writingGate: { open: true, blockingDocuments: [] },
    });
  });

  it('AC-130-6 COPYRIGHT_REPORT_MISSING: 현재 버전 대상 보고서 없이 in_review → 422', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'project_brief', '# 기획서\n본문');
    await db()
      .update(documents)
      .set({ status: 'in_review', basis: { project_settings_rev: 1 } })
      .where(and(eq(documents.projectId, projectId), eq(documents.type, 'project_brief')));
    const res = await approve(projectId, 'project_brief');
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('COPYRIGHT_REPORT_MISSING');
  });

  it('D-109 VERSION_CONFLICT: reportId가 서버 최신 보고서와 다르면 409, Approval 미생성', async () => {
    const projectId = await seedWorldbuildingInReview();
    const res = await approve(projectId, 'worldbuilding', { reportId: uuidv7() });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('VERSION_CONFLICT');
    expect(await approvalsOf((await docRow(projectId, 'worldbuilding')).id)).toHaveLength(0);
  });

  it('DOCUMENT_INVALID_TRANSITION: draft 문서 승인 → 409', async () => {
    const projectId = await seed();
    await addVersion(ownerId, projectId, 'project_brief', '# 기획서\n본문');
    const res = await approve(projectId, 'project_brief');
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('DOCUMENT_INVALID_TRANSITION');
  });

  it('VALIDATION_ERROR: 사유 2,001자 → 400', async () => {
    const projectId = await seedWorldbuildingInReview();
    const res = await approve(projectId, 'worldbuilding', { reason: 'a'.repeat(2_001) });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
  });

  it('PROJECT_NOT_FOUND: 없는 프로젝트 → 404', async () => {
    const res = await approve('01900000-0000-7000-8000-000000000000', 'project_brief');
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('PROJECT_NOT_FOUND');
  });
});

describe('FR-140 stale 전파(TD-11 → TD-13)', () => {
  // 6종 승인 뒤 ②를 새 내용으로 편집·제출·검사(pass)해 in_review로 둔다.
  const seedAllApprovedThenEditWorldbuilding = async () => {
    const projectId = await seed();
    await approveUpstream(projectId, DOCUMENT_TYPES);
    await editContent(projectId, 'worldbuilding', '# 세계관\n새로 쓴 무림 세계');
    await submitAndCheck(projectId, 'worldbuilding');
    return projectId;
  };

  it('AC-140-1 TD-13: ② 새 내용 승인 → ③④⑤⑥ stale(upstream_changed, source worldbuilding), ① approved', async () => {
    const projectId = await seedAllApprovedThenEditWorldbuilding();
    const impact = await loadApprovalImpact(db(), ownerId, projectId, 'worldbuilding');
    expect(impact).toEqual({
      propagates: true,
      staleDocuments: ['characters', 'arc_structure', 'episode_outline', 'style_guide'],
      resetEpisode: null,
    });

    const res = await approve(projectId, 'worldbuilding');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { impact: Json };
    expect(body.impact).toMatchObject({
      contentChanged: true,
      staleDocuments: ['characters', 'arc_structure', 'episode_outline', 'style_guide'],
      writingGate: {
        open: false,
        blockingDocuments: [
          { type: 'characters', status: 'stale', staleReason: 'upstream_changed' },
          { type: 'arc_structure', status: 'stale', staleReason: 'upstream_changed' },
          { type: 'episode_outline', status: 'stale', staleReason: 'upstream_changed' },
          { type: 'style_guide', status: 'stale', staleReason: 'upstream_changed' },
        ],
      },
    });

    expect((await docRow(projectId, 'project_brief')).status).toBe('approved');
    for (const type of ['characters', 'arc_structure', 'episode_outline', 'style_guide'] as const) {
      expect(await docRow(projectId, type)).toMatchObject({
        status: 'stale',
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'worldbuilding',
      });
    }
    const propagated = userEvents.filter((event) => event.transition === 'TD-13');
    expect(propagated.map((event) => event.docType)).toEqual([
      'characters',
      'arc_structure',
      'episode_outline',
      'style_guide',
    ]);
    expect(propagated[0]).toMatchObject({
      status: 'stale',
      prevStatus: 'approved',
      cause: { kind: 'propagation', sourceType: 'worldbuilding' },
    });
  });

  it('AC-140-2: ①을 승인본과 같은 내용으로 다시 제출·승인 → 하위 문서 상태 불변', async () => {
    const projectId = await seed();
    await approveUpstream(projectId, DOCUMENT_TYPES);
    await editContent(projectId, 'project_brief', '# 기획서\n잠깐 바꾼 내용');
    await editContent(projectId, 'project_brief', '# project_brief\n승인본 v1');
    await submitAndCheck(projectId, 'project_brief');

    const res = await approve(projectId, 'project_brief');
    expect(res.status).toBe(200);
    expect(((await res.json()) as { impact: Json }).impact).toMatchObject({
      contentChanged: false,
      staleDocuments: [],
      writingGate: { open: true },
    });
    for (const type of DOCUMENT_TYPES) {
      expect((await docRow(projectId, type)).status).toBe('approved');
    }
    expect(userEvents.filter((event) => event.transition === 'TD-13')).toHaveLength(0);
  });

  it('AC-140-3 TD-13: ② 재승인 시 ⑤가 이미 stale(source arc_structure) → ⑤ stale_source = worldbuilding', async () => {
    const projectId = await seedAllApprovedThenEditWorldbuilding();
    await forceStale(projectId, 'episode_outline', 'arc_structure');

    const res = await approve(projectId, 'worldbuilding');
    expect(res.status).toBe(200);
    // 이미 stale인 ⑤는 새로 stale이 된 목록에 넣지 않는다(D-724)
    expect(((await res.json()) as { impact: Json }).impact).toMatchObject({
      staleDocuments: ['characters', 'arc_structure', 'style_guide'],
    });
    expect(await docRow(projectId, 'episode_outline')).toMatchObject({
      status: 'stale',
      staleReason: 'upstream_changed',
      staleSourceDocumentType: 'worldbuilding',
    });
  });

  it('AC-140-5 DOCUMENT_BASIS_OUTDATED: ② 새 내용 승인 시 ③ in_review 유지, 이후 ③ 승인 → 422(details.outdated)', async () => {
    const projectId = await seed();
    await approveUpstream(projectId, ['project_brief', 'worldbuilding']);
    const oldWorldbuilding = (await docRow(projectId, 'worldbuilding')).approvedVersionId;
    await addVersion(ownerId, projectId, 'characters', '# 인물\n이서준', {
      now: new Date(clock.now()),
    });
    await submitAndCheck(projectId, 'characters');
    await editContent(projectId, 'worldbuilding', '# 세계관\n다시 쓴 세계');
    await submitAndCheck(projectId, 'worldbuilding');
    expect((await approve(projectId, 'worldbuilding')).status).toBe(200);
    expect((await docRow(projectId, 'characters')).status).toBe('in_review');

    const res = await approve(projectId, 'characters');
    expect(res.status).toBe(422);
    const newWorldbuilding = (await docRow(projectId, 'worldbuilding')).approvedVersionId;
    expect(await errorOf(res)).toMatchObject({
      code: 'DOCUMENT_BASIS_OUTDATED',
      details: {
        outdated: [
          {
            type: 'worldbuilding',
            basisVersionId: oldWorldbuilding,
            currentApprovedVersionId: newWorldbuilding,
          },
        ],
      },
    });
  });
});

describe('D-11 POST …/request-changes(FR-131, TD-12)', () => {
  it('GWT-131-1 AC-131-1 D-11 TD-12: in_review에서 사유 없이 요청 → 200, draft, decision request_changes, reason null, 현재 버전 보고서 연결', async () => {
    const projectId = await seedWorldbuildingInReview(WARN);
    const before = await docRow(projectId, 'worldbuilding');
    const report = await latestReportOf(before.currentVersionId!);

    const res = await requestChanges(projectId, 'worldbuilding');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      document: { type: 'worldbuilding', status: 'draft', currentVersionNo: 1 },
      approval: { decision: 'request_changes', reason: null, copyrightReportId: report!.id },
    });
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('draft');
    const rows = await approvalsOf(before.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ decision: 'request_changes', reason: null });
    expect(userEvents).toContainEqual(
      expect.objectContaining({ transition: 'TD-12', status: 'draft', prevStatus: 'in_review' }),
    );
  });

  it('AC-131-2 DOCUMENT_INVALID_TRANSITION: approved에서 요청 → 409', async () => {
    const projectId = await seed();
    await approveUpstream(projectId, ['project_brief']);
    const res = await requestChanges(projectId, 'project_brief', { reason: '다시' });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('DOCUMENT_INVALID_TRANSITION');
  });

  it('AC-131-3 VALIDATION_ERROR: 사유 2,001자 → 400', async () => {
    const projectId = await seedWorldbuildingInReview();
    const res = await requestChanges(projectId, 'worldbuilding', { reason: 'a'.repeat(2_001) });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('in_review');
  });
});

describe('D-12 GET …/approvals(FR-132)', () => {
  it('GWT-132-1 AC-132-1 D-12: 수정 요청 1회 → 승인 1회 후 이력 2행, 첫 행 승인(최신순), 키셋 페이지', async () => {
    const projectId = await seedWorldbuildingInReview();
    expect(
      (await requestChanges(projectId, 'worldbuilding', { reason: '결핍을 더 구체적으로' })).status,
    ).toBe(200);
    await editContent(projectId, 'worldbuilding', '# 세계관\n고친 무림 세계');
    await submitAndCheck(projectId, 'worldbuilding');
    expect((await approve(projectId, 'worldbuilding')).status).toBe(200);

    const res = await listApprovals(projectId, 'worldbuilding');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Json[]; nextCursor: string | null };
    expect(body.nextCursor).toBeNull();
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toMatchObject({
      decision: 'approve',
      versionNo: 2,
      reason: null,
      report: { verdict: 'pass' },
      approver: ownerId,
    });
    expect(body.items[1]).toMatchObject({
      decision: 'request_changes',
      versionNo: 1,
      reason: '결핍을 더 구체적으로',
      report: { verdict: 'pass' },
    });

    const first = await listApprovals(projectId, 'worldbuilding', '?limit=1');
    const page1 = (await first.json()) as { items: Json[]; nextCursor: string | null };
    expect(page1.items.map((item) => item.decision)).toEqual(['approve']);
    expect(page1.nextCursor).not.toBeNull();
    const second = await listApprovals(
      projectId,
      'worldbuilding',
      `?limit=1&cursor=${page1.nextCursor!}`,
    );
    const page2 = (await second.json()) as { items: Json[]; nextCursor: string | null };
    expect(page2.items.map((item) => item.decision)).toEqual(['request_changes']);
    expect(page2.nextCursor).toBeNull();
  });

  it('VALIDATION_ERROR: 잘못된 커서 → 400, PROJECT_NOT_FOUND: 없는 프로젝트 → 404', async () => {
    const projectId = await seed();
    const bad = await listApprovals(projectId, 'project_brief', '?cursor=bm90LWEtY3Vyc29y');
    expect(bad.status).toBe(400);
    expect((await errorOf(bad)).code).toBe('VALIDATION_ERROR');
    const missing = await listApprovals('01900000-0000-7000-8000-000000000000', 'project_brief');
    expect(missing.status).toBe(404);
  });
});
