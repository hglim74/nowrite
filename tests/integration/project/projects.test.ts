// P-01·P-03 프로젝트 생성·조회 계약(P-02 목록은 projects-list.test.ts)(08 3.2, 03 FR-102~105, T-203). 큐는 메모리 QueuePort,
// 시각은 FakeClock을 쓴다(14 2.4). 상태 행은 P-01과 같은 서비스 경로로만 만든다(14 2.5).
import { createHash } from 'node:crypto';

import { and, asc, eq } from 'drizzle-orm';
import { Client } from 'pg';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as archivePost } from '@/app/api/projects/[projectId]/archive/route';
import { GET as projectGet, PATCH as projectPatch } from '@/app/api/projects/[projectId]/route';
import { POST as unarchivePost } from '@/app/api/projects/[projectId]/unarchive/route';
import { POST as projectsPost } from '@/app/api/projects/route';
import { getDb } from '@/db/client';
import {
  documents,
  documentVersions,
  episodes,
  jobs,
  projects,
  projectSettingsRevisions,
  users,
} from '@/db/schema';
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import { projectInputHash, type ProjectService } from '@/server/domain/project';
import { createJobRow, finishJobRow, markJobRunning } from '@/server/jobs/queue';
import { createJobService, type JobService } from '@/server/jobs/service';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { workerDbName } from '../../helpers/integration-global';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { testWorkerId } from '../../helpers/redis';
import { ownerUrlFor } from '../../helpers/test-env';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteJobService?: JobService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let otherOwnerId: string;
let queue: ReturnType<typeof createMemoryQueue>;

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (
  handler: Handler,
  path: string,
  init: {
    method?: 'GET' | 'POST' | 'PATCH';
    body?: unknown;
    params?: Record<string, string>;
  } = {},
) => {
  const headers = new Headers({ origin: ORIGIN, cookie });
  if (init.body !== undefined) headers.set('content-type', 'application/json');
  return handler(
    new Request(`${ORIGIN}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }),
    { params: Promise.resolve(init.params ?? {}) },
  );
};

const createApi = (body: unknown) => call(projectsPost, '/api/projects', { method: 'POST', body });
const getApi = (projectId: string) =>
  call(projectGet, `/api/projects/${projectId}`, { params: { projectId } });

const patchApi = (projectId: string, body: unknown) =>
  call(projectPatch, `/api/projects/${projectId}`, {
    method: 'PATCH',
    body,
    params: { projectId },
  });
const archiveApi = (projectId: string) =>
  call(archivePost, `/api/projects/${projectId}/archive`, {
    method: 'POST',
    params: { projectId },
  });
const unarchiveApi = (projectId: string) =>
  call(unarchivePost, `/api/projects/${projectId}/unarchive`, {
    method: 'POST',
    params: { projectId },
  });

const VALID = { genreTemplate: 'wuxia', keywords: ['회귀', '복수'] } as const;

const projectCount = () => db().$count(projects);

const firstField = (body: Json) =>
  ((body.error as Json).details as { fields: { field: string }[] }).fields[0]?.field;

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2026, 11, 28, 3, 0));
  auth = installTestAuth(clock);
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
  cookie = sessionCookieFrom(
    await loginPost(loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD }), routeCtx()),
  );
  otherOwnerId = uuidv7();
  await db().insert(users).values({ id: otherOwnerId, loginId: 'other', passwordHash: 'x' });
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteJobService = createJobService({
    db: db(),
    queue,
    clock,
    publish: () => Promise.resolve(),
    logger: createMemoryLogger().logger,
  });
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteJobService;
});

describe('P-01 POST /api/projects(FR-102 입력 검증)', () => {
  it.each([0, 501, 10.5, '100'])(
    'GWT-102-1 AC-102-1 VALIDATION_ERROR: totalEpisodes = %j → 400, 첫 필드 totalEpisodes, 프로젝트 행 증가 0',
    async (totalEpisodes) => {
      const before = await projectCount();
      const res = await createApi({ ...VALID, totalEpisodes });
      expect(res.status).toBe(400);
      const body = (await res.json()) as Json;
      expect((body.error as Json).code).toBe('VALIDATION_ERROR');
      expect(firstField(body)).toBe('totalEpisodes');
      expect(await projectCount()).toBe(before);
    },
  );

  it('AC-102-2 VALIDATION_ERROR: charsPerEpisode min 6000 > max 5000 → 400, 필드 charsPerEpisode.max', async () => {
    const res = await createApi({ ...VALID, charsPerEpisode: { min: 6000, max: 5000 } });
    expect(res.status).toBe(400);
    expect(firstField((await res.json()) as Json)).toBe('charsPerEpisode.max');
  });

  it('AC-102-3: keywords ["회귀", " 회귀 ", "복수"] → 저장값 ["회귀", "복수"](trim·대소문자 무시 중복 제거)', async () => {
    const res = await createApi({ ...VALID, keywords: ['회귀', ' 회귀 ', '복수'] });
    expect(res.status).toBe(201);
    const { project } = (await res.json()) as { project: { id: string; keywords: string[] } };
    expect(project.keywords).toEqual(['회귀', '복수']);
    const [row] = await db().select().from(projects).where(eq(projects.id, project.id));
    expect(row?.keywords).toEqual(['회귀', '복수']);
  });

  it.each([[[]], [Array.from({ length: 11 }, (_, i) => `키워드${String(i)}`)]])(
    'AC-102-4 VALIDATION_ERROR: keywords %j개 → 400',
    async (keywords) => {
      const res = await createApi({ ...VALID, keywords });
      expect(res.status).toBe(400);
      expect(firstField((await res.json()) as Json)).toBe('keywords');
    },
  );

  it('AC-102-5: title 생략, 2026-12-28(KST) 생성 → "제목 미정 2026-12-28"', async () => {
    const res = await createApi(VALID);
    const { project } = (await res.json()) as { project: { title: string } };
    expect(project.title).toBe('제목 미정 2026-12-28');
  });

  it('AC-102-5: KST 날짜 경계(UTC 2026-12-28 15:00 = KST 12-29 00:00) → "제목 미정 2026-12-29", 공백 제목도 기본값', async () => {
    const service = createTestProjectService(new FakeClock(Date.UTC(2026, 11, 28, 15, 0)), queue);
    const { projectId } = await seedProject({ ownerId, service, input: { title: '   ' } });
    const [row] = await db().select().from(projects).where(eq(projects.id, projectId));
    expect(row?.title).toBe('제목 미정 2026-12-29');
  });

  it('AC-102-6 VALIDATION_ERROR: 정의되지 않은 필드 foo → 400', async () => {
    const before = await projectCount();
    const res = await createApi({ ...VALID, foo: 1 });
    expect(res.status).toBe(400);
    const body = (await res.json()) as Json;
    expect(((body.error as Json).details as { fields: { code: string }[] }).fields[0]?.code).toBe(
      'unrecognized_keys',
    );
    expect(await projectCount()).toBe(before);
  });

  it('AC-102-7: lengthTolerance 생략 → 저장값 10, 나머지 기본값(100화·5000~6000자·[]·"")과 허용 범위 4,500~6,600자', async () => {
    const res = await createApi(VALID);
    const { project } = (await res.json()) as { project: Json };
    expect(project).toMatchObject({
      lengthTolerance: 10,
      totalEpisodes: 100,
      charsPerEpisode: { min: 5000, max: 6000 },
      allowedCharRange: { min: 4500, max: 6600 },
      forbiddenElements: [],
      ideaMemo: '',
    });
  });

  it('FR-102 VALIDATION_ERROR: 쉼표가 든 키워드·31자 키워드·장르 누락 → 400 한국어 메시지', async () => {
    const comma = (await (await createApi({ ...VALID, keywords: ['a,b'] })).json()) as Json;
    expect(((comma.error as Json).details as { fields: { message: string }[] }).fields[0]).toEqual(
      expect.objectContaining({
        field: 'keywords[0]',
        message: '키워드에는 쉼표(,)를 넣을 수 없습니다.',
      }),
    );
    const long = await createApi({ ...VALID, keywords: ['가'.repeat(31)] });
    expect(firstField((await long.json()) as Json)).toBe('keywords[0]');
    const noGenre = await createApi({ keywords: ['회귀'] });
    expect(firstField((await noGenre.json()) as Json)).toBe('genreTemplate');
  });
});

describe('P-01 POST /api/projects(FR-103 생성 처리, TD-00·TE-00)', () => {
  it('GWT-103-1 AC-103-1 AC-103-3 TD-00 TE-00: totalEpisodes 120 → 201, 문서 6행 draft·버전 null, 회차 120행 pending(1~120), input_filter 1건 queued', async () => {
    const res = await createApi({ ...VALID, totalEpisodes: 120 });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      project: { id: string; settingsRev: number; documents: { type: string; status: string }[] };
      inputFilterJobId: string;
    };
    const projectId = body.project.id;
    expect(res.headers.get('Location')).toBe(`/api/projects/${projectId}`);
    expect(body.project.settingsRev).toBe(1);

    const docs = await db().select().from(documents).where(eq(documents.projectId, projectId));
    expect(docs).toHaveLength(6);
    for (const doc of docs) {
      expect(doc).toMatchObject({
        status: 'draft',
        currentVersionId: null,
        approvedVersionId: null,
      });
    }
    expect(body.project.documents.map((d) => d.status)).toEqual(Array(6).fill('draft'));

    const eps = await db()
      .select({ number: episodes.number, status: episodes.status })
      .from(episodes)
      .where(eq(episodes.projectId, projectId))
      .orderBy(asc(episodes.number));
    expect(eps).toHaveLength(120);
    expect(eps.map((e) => e.number)).toEqual(Array.from({ length: 120 }, (_, i) => i + 1));
    expect(eps.every((e) => e.status === 'pending')).toBe(true);

    const jobRows = await db().select().from(jobs).where(eq(jobs.projectId, projectId));
    expect(jobRows).toHaveLength(1);
    expect(jobRows[0]).toMatchObject({
      id: body.inputFilterJobId,
      type: 'input_filter',
      status: 'queued',
      queue: 'check',
      targetType: 'project',
      targetId: projectId,
    });
    // 커밋 후 큐 등록(01 2.3-2)
    expect(queue.added).toContainEqual({ queue: 'check', jobId: body.inputFilterJobId });
  });

  it('FR-103 D-101: 생성 시 설정 리비전 rev 1 스냅샷과 input_hash(RFC 8785 SHA-256), J7 payload가 그 리비전을 가리킨다', async () => {
    const { projectId, inputFilterJobId, body } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
      input: { title: '무협 회귀', forbiddenElements: ['불륜'], ideaMemo: '메모' },
    });
    const [rev] = await db()
      .select()
      .from(projectSettingsRevisions)
      .where(eq(projectSettingsRevisions.projectId, projectId));
    expect(rev).toMatchObject({
      rev: 1,
      title: '무협 회귀',
      genreTemplate: 'fantasy',
      keywords: body.keywords,
      forbiddenElements: ['불륜'],
      ideaMemo: '메모',
      inputHash: projectInputHash({
        title: '무협 회귀',
        keywords: body.keywords,
        forbiddenElements: ['불륜'],
        ideaMemo: '메모',
      }),
    });
    const [job] = await db().select().from(jobs).where(eq(jobs.id, inputFilterJobId));
    expect(job?.payload).toEqual({
      type: 'input_filter',
      projectId,
      settingsRevisionId: rev?.id,
      settingsRev: 1,
    });
    const [project] = await db().select().from(projects).where(eq(projects.id, projectId));
    expect(project).toMatchObject({ copyrightTextWarnChars: 20, copyrightTextBlockChars: 50 });
  });

  it('AC-103-2: 회차 행 삽입이 실패하면 projects·documents·설정 리비전·jobs 행도 남지 않는다', async () => {
    const owner = new Client({ connectionString: ownerUrlFor(workerDbName(testWorkerId())) });
    await owner.connect();
    try {
      await owner.query(`create or replace function test_fail_episode_insert() returns trigger
        language plpgsql as $$ begin raise exception 'injected episodes failure'; end $$`);
      await owner.query(`create trigger test_fail_episode_insert before insert on episodes
        for each statement execute function test_fail_episode_insert()`);
      const counts = async () => ({
        projects: await projectCount(),
        documents: await db().$count(documents),
        revisions: await db().$count(projectSettingsRevisions),
        jobs: await db().$count(jobs),
      });
      const before = await counts();
      const res = await createApi(VALID);
      expect(res.status).toBe(500);
      expect(((await res.json()) as { error: Json }).error.code).toBe('INTERNAL_ERROR');
      expect(await counts()).toEqual(before);
      expect(queue.added).toHaveLength(0);
    } finally {
      await owner.query('drop trigger if exists test_fail_episode_insert on episodes');
      await owner.query('drop function if exists test_fail_episode_insert()');
      await owner.end();
    }
  });

  it('AC-103-4 D-56: 입력 필터 작업이 실패해도 문서 상태는 draft 그대로이고 P-03 inputFilter.jobStatus = failed', async () => {
    const { projectId, inputFilterJobId } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
    });
    await markJobRunning(db(), inputFilterJobId, new Date(clock.now()));
    await finishJobRow(db(), inputFilterJobId, {
      status: 'failed',
      now: new Date(clock.now()),
      error: { code: 'LLM_UNAVAILABLE', message: 'x' },
    });
    const res = await getApi(projectId);
    expect(res.status).toBe(200);
    const { project } = (await res.json()) as {
      project: { inputFilter: Json; documents: { status: string; nextAction: string }[] };
    };
    expect(project.inputFilter).toEqual({
      verdict: null,
      jobStatus: 'failed',
      findingCount: 0,
      reportId: null,
      dismissed: false,
      firstFinding: null,
    });
    expect(project.documents.map((d) => d.status)).toEqual(Array(6).fill('draft'));
    // ① AI 생성을 요청할 수 있는 상태(FR-150 다음 행동 "AI 생성")
    expect(project.documents[0]?.nextAction).toBe('generate');
  });
});

describe('P-03 GET /api/projects/{projectId}(FR-105)', () => {
  it('GWT-105-1 AC-105-1 PROJECT_NOT_FOUND: 존재하지 않는 UUID → 404', async () => {
    const res = await getApi(uuidv7());
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: Json }).error.code).toBe('PROJECT_NOT_FOUND');
  });

  it('FR-105 PROJECT_NOT_FOUND: 다른 소유자의 프로젝트는 없는 ID와 같은 404', async () => {
    const { projectId } = await seedProject({ ownerId: otherOwnerId });
    const res = await getApi(projectId);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: Json }).error.code).toBe('PROJECT_NOT_FOUND');
  });

  it('FR-105 VALIDATION_ERROR: UUID가 아닌 projectId → 400', async () => {
    const res = await getApi('not-a-uuid');
    expect(res.status).toBe(400);
  });

  it('AC-105-2 FR-151: documents는 항상 6개 ①~⑥ 순서, 요약 필드와 닫힌 집필 게이트를 담는다', async () => {
    const { projectId } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
      input: { totalEpisodes: 3 },
    });
    const res = await getApi(projectId);
    expect(res.status).toBe(200);
    const { project } = (await res.json()) as {
      project: Json & {
        documents: Json[];
        writingGate: { open: boolean; blockingDocuments: Json[] };
      };
    };
    expect(project.documents.map((d) => d.type)).toEqual([...DOCUMENT_TYPES]);
    expect(project.documents[2]).toMatchObject({
      type: 'characters',
      status: 'draft',
      currentVersionNo: null,
      approvedVersionNo: null,
      verdict: 'not_checked',
      stale: null,
      activeJob: null,
      dependencies: [
        { type: 'project_brief', status: 'draft' },
        { type: 'worldbuilding', status: 'draft' },
      ],
      structureWarningCount: 0,
      nextAction: 'generate',
    });
    expect(project.writingGate.open).toBe(false);
    expect(project.writingGate.blockingDocuments.map((d) => d.type)).toEqual([...DOCUMENT_TYPES]);
    expect(project).toMatchObject({
      totalEpisodes: 3,
      settingsRev: 1,
      archivedAt: null,
      lockedCount: 0,
      activePlanRevision: null,
      storyState: { asOfEpisode: 0, pendingFor: null, failed: null },
      inputFilter: {
        verdict: null,
        jobStatus: 'queued',
        findingCount: 0,
        reportId: null,
        dismissed: false,
        firstFinding: null,
      },
      usage: { monthUsd: 0, totalUsd: 0 },
      activeJobCount: 1,
      createdAt: new Date(clock.now()).toISOString(),
      updatedAt: new Date(clock.now()).toISOString(),
    });
  });
});

// ── P-04~P-06 ─────────────────────────────────────────────
// 문서 버전·승인·생성 작업 서비스(T-205·T-206·T-208)가 아직 없어 선행 상태는 DB 제약을 지키는 행으로 직접 만든다.
// 해당 작업이 `seedApprovedDocs` 등을 더하면 그 빌더로 바꾼다(D-712).

const docRow = async (projectId: string, type: DocumentType) => {
  const [row] = await db()
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.type, type)));
  if (row === undefined) throw new Error(`no ${type} row`);
  return row;
};

const docStatuses = async (projectId: string) => {
  const rows = await db()
    .select({ type: documents.type, status: documents.status })
    .from(documents)
    .where(eq(documents.projectId, projectId));
  return Object.fromEntries(rows.map((row) => [row.type, row.status])) as Record<
    DocumentType,
    string
  >;
};

// 사람 편집 버전 1개를 만들고 현재 버전으로 둔다(상태는 그대로).
const addHumanVersion = async (projectId: string, type: DocumentType) => {
  const doc = await docRow(projectId, type);
  const content = `## ${type}\n\n${uuidv7()}`;
  const contentHash = createHash('sha256').update(content).digest('hex');
  const versionId = uuidv7();
  await db()
    .insert(documentVersions)
    .values({
      id: versionId,
      ownerId,
      projectId,
      documentId: doc.id,
      documentType: type,
      versionNo: 1,
      content,
      contentHash,
      charCount: Array.from(content).length,
      createdBy: 'human',
      source: 'human_edit',
    });
  await db().update(documents).set({ currentVersionId: versionId }).where(eq(documents.id, doc.id));
  return { documentId: doc.id, versionId, contentHash };
};

const forceStatus = async (
  projectId: string,
  type: DocumentType,
  status: 'approved' | 'in_review',
) => {
  const { documentId, versionId, contentHash } = await addHumanVersion(projectId, type);
  await db()
    .update(documents)
    .set(
      status === 'approved'
        ? { status, approvedVersionId: versionId, approvedContentHash: contentHash }
        : { status, basis: { project_settings_rev: 1 } },
    )
    .where(eq(documents.id, documentId));
};

const finishJob = async (jobId: string) => {
  await markJobRunning(db(), jobId, new Date(clock.now()));
  await finishJobRow(db(), jobId, { status: 'succeeded', now: new Date(clock.now()) });
};

const createDocJob = async (projectId: string, type: DocumentType) => {
  const doc = await docRow(projectId, type);
  const id = uuidv7();
  await db().transaction((tx) =>
    createJobRow(tx, {
      id,
      ownerId,
      projectId,
      now: new Date(clock.now()),
      type: 'document_generation',
      target: { type: 'document', id: doc.id },
      payload: {
        type: 'document_generation',
        documentId: doc.id,
        docType: type,
        mode: 'generate',
        instruction: null,
        basis: {},
        baseVersionId: null,
        avoidReportId: null,
        planRevision: null,
      },
    }),
  );
  return id;
};

const seed = (input: Partial<Parameters<typeof seedProject>[0]['input']> = {}) =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue), input });

const projectRow = async (projectId: string) => {
  const [row] = await db().select().from(projects).where(eq(projects.id, projectId));
  if (row === undefined) throw new Error('no project');
  return row;
};

const episodeNumbers = async (projectId: string) =>
  (
    await db()
      .select({ number: episodes.number, status: episodes.status })
      .from(episodes)
      .where(eq(episodes.projectId, projectId))
      .orderBy(asc(episodes.number))
  ).map((row) => {
    expect(row.status).toBe('pending');
    return row.number;
  });

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

interface PatchBody {
  project: Json & { settingsRev: number; writingGate: { open: boolean } };
  changed: boolean;
  staleDocuments: string[];
  inputFilterJobId: string | null;
  episodeRows: Json;
}

describe('P-04 PATCH /api/projects/{projectId}(FR-106 설정 변경, TD-14)', () => {
  it('GWT-106-1 AC-106-1 TD-14: ①~⑥ approved·settingsRev 3, forbiddenElements 1개 추가(baseSettingsRev 3) → ① stale·②~⑥ approved·settingsRev 4·게이트 닫힘', async () => {
    const { projectId, inputFilterJobId } = await seed();
    await finishJob(inputFilterJobId);
    // settingsRev 1 → 3(키워드 두 번 변경)
    for (const keywords of [['회귀', '복수'], ['복수']]) {
      const res = await patchApi(projectId, { keywords });
      expect(res.status).toBe(200);
      await finishJob(((await res.json()) as PatchBody).inputFilterJobId ?? '');
    }
    for (const type of DOCUMENT_TYPES) await forceStatus(projectId, type, 'approved');
    const before = await getApi(projectId);
    expect(
      ((await before.json()) as { project: { settingsRev: number; writingGate: Json } }).project,
    ).toMatchObject({ settingsRev: 3, writingGate: { open: true } });

    const events: { type: string; data: unknown }[] = [];
    globals.__nowriteProjectService = createTestProjectService(clock, queue, (_pid, type, data) => {
      events.push({ type, data });
      return Promise.resolve();
    });
    const res = await patchApi(projectId, { forbiddenElements: ['불륜'], baseSettingsRev: 3 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PatchBody;
    expect(body.project.settingsRev).toBe(4);
    expect(body.project.writingGate.open).toBe(false);
    expect(body.staleDocuments).toEqual(['project_brief']);
    expect(body.changed).toBe(true);
    expect(body.episodeRows).toEqual({ added: null, deleted: null });

    const brief = await docRow(projectId, 'project_brief');
    expect(brief).toMatchObject({ status: 'stale', staleReason: 'project_settings_changed' });
    const statuses = await docStatuses(projectId);
    for (const type of DOCUMENT_TYPES.slice(1)) expect(statuses[type]).toBe('approved');

    // D-58: 리비전 4 스냅샷 + input_filter 재등록(커밋 후 큐)
    const [rev] = await db()
      .select()
      .from(projectSettingsRevisions)
      .where(
        and(eq(projectSettingsRevisions.projectId, projectId), eq(projectSettingsRevisions.rev, 4)),
      );
    expect(rev).toMatchObject({ forbiddenElements: ['불륜'], keywords: ['복수'] });
    const [job] = await db()
      .select()
      .from(jobs)
      .where(eq(jobs.id, body.inputFilterJobId ?? ''));
    expect(job).toMatchObject({ type: 'input_filter', status: 'queued' });
    expect(job?.payload).toMatchObject({ settingsRevisionId: rev?.id, settingsRev: 4 });
    expect(queue.added).toContainEqual({ queue: 'check', jobId: body.inputFilterJobId });

    // 08 5.3: 커밋 후 project·① entity.updated
    expect(events).toEqual([
      {
        type: 'entity.updated',
        data: { entityType: 'project', entityId: projectId, cause: { kind: 'user' } },
      },
      {
        type: 'entity.updated',
        data: expect.objectContaining({
          entityType: 'document',
          entityId: brief.id,
          status: 'stale',
          prevStatus: 'approved',
          transition: 'TD-14',
        }) as unknown,
      },
    ]);
  });

  it('AC-106-2: title만 변경 → settingsRev 불변·문서 상태 불변·input_filter 재등록 없음', async () => {
    const { projectId } = await seed();
    await forceStatus(projectId, 'project_brief', 'approved');
    const res = await patchApi(projectId, { title: '새 제목' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PatchBody;
    expect(body).toMatchObject({
      changed: true,
      staleDocuments: [],
      inputFilterJobId: null,
      project: { title: '새 제목', settingsRev: 1 },
    });
    expect((await docStatuses(projectId)).project_brief).toBe('approved');
    expect(
      await db().$count(
        projectSettingsRevisions,
        eq(projectSettingsRevisions.projectId, projectId),
      ),
    ).toBe(1);
  });

  it('AC-106-3: ① in_review(근거 리비전 1)에서 keywords 변경 → ① in_review 유지, settingsRev 2(승인 시 G-BASIS 422는 T-208)', async () => {
    const { projectId } = await seed();
    await forceStatus(projectId, 'project_brief', 'in_review');
    const res = await patchApi(projectId, { keywords: ['복수'] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PatchBody;
    expect(body.staleDocuments).toEqual([]);
    expect(body.project.settingsRev).toBe(2);
    expect(await docRow(projectId, 'project_brief')).toMatchObject({
      status: 'in_review',
      basis: { project_settings_rev: 1 },
    });
  });

  it('AC-106-4 D-53: 같은 키워드 배열(정규화 후 같음)로 PATCH → settingsRev 불변, changed false', async () => {
    const { projectId } = await seed({ keywords: ['회귀', '복수'] });
    const before = await projectRow(projectId);
    const res = await patchApi(projectId, { keywords: [' 회귀 ', '복수', '복수'] });
    expect(res.status).toBe(200);
    expect((await res.json()) as PatchBody).toMatchObject({
      changed: false,
      staleDocuments: [],
      inputFilterJobId: null,
      project: { settingsRev: 1 },
    });
    expect((await projectRow(projectId)).updatedAt).toEqual(before.updatedAt);
  });

  it('FR-106: 키워드 순서만 바꿔도 변경으로 보고 settingsRev +1', async () => {
    const { projectId } = await seed({ keywords: ['회귀', '복수'] });
    const res = await patchApi(projectId, { keywords: ['복수', '회귀'] });
    expect(((await res.json()) as PatchBody).project.settingsRev).toBe(2);
  });

  it('FR-106: charsPerEpisode·lengthTolerance 변경은 settingsRev·문서 상태에 영향 없음', async () => {
    const { projectId } = await seed();
    const res = await patchApi(projectId, {
      charsPerEpisode: { min: 3000, max: 4000 },
      lengthTolerance: 20,
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as PatchBody).project).toMatchObject({
      settingsRev: 1,
      charsPerEpisode: { min: 3000, max: 4000 },
      lengthTolerance: 20,
      allowedCharRange: { min: 2400, max: 4800 },
    });
  });

  it('FR-106 D-711: 빈 제목(공백) → "제목 미정 YYYY-MM-DD"(변경일 KST)', async () => {
    const { projectId } = await seed({ title: '원래 제목' });
    const res = await patchApi(projectId, { title: '   ' });
    expect(((await res.json()) as PatchBody).project.title).toBe('제목 미정 2026-12-28');
  });

  it('FR-106 VERSION_CONFLICT: baseSettingsRev가 현재와 다르면 409, details.settingsRev, 변경 없음', async () => {
    const { projectId } = await seed();
    const res = await patchApi(projectId, { title: 'x', baseSettingsRev: 2 });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { settingsRev: 1 },
    });
    expect((await projectRow(projectId)).title).not.toBe('x');
  });

  it('FR-106 VALIDATION_ERROR NFR-405: 빈 본문·모르는 필드·범위 밖 값 → 400', async () => {
    const { projectId } = await seed();
    for (const body of [
      {},
      { baseSettingsRev: 1 },
      { foo: 1 },
      { keywords: [] },
      { totalEpisodes: 501 },
      { charsPerEpisode: { min: 6000, max: 5000 } },
      { ideaMemo: 'a'.repeat(2001) },
    ]) {
      const res = await patchApi(projectId, body);
      expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
      expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
    }
  });

  it('FR-106 PROJECT_NOT_FOUND: 다른 소유자의 프로젝트 → 404', async () => {
    const { projectId } = await seedProject({ ownerId: otherOwnerId });
    const res = await patchApi(projectId, { title: 'x' });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('PROJECT_NOT_FOUND');
  });
});

describe('P-04 PATCH totalEpisodes(FR-107 총 회차 사전 변경, D-50)', () => {
  it('GWT-107-1 AC-107-1: ④⑤ 버전 없음·활성 작업 없음, 100 → 80 → 200, episodes 80행(1~80), total_episodes 80, settingsRev 불변', async () => {
    const { projectId } = await seed();
    const res = await patchApi(projectId, { totalEpisodes: 80 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as PatchBody;
    expect(body.episodeRows).toEqual({ added: null, deleted: { from: 81, to: 100 } });
    expect(body.project).toMatchObject({ totalEpisodes: 80, settingsRev: 1 });
    expect(body.inputFilterJobId).toBeNull();
    expect(await episodeNumbers(projectId)).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
    expect((await projectRow(projectId)).totalEpisodes).toBe(80);
  });

  it('FR-107 TE-00: 3 → 5 → 4화·5화 pending 행 추가', async () => {
    const { projectId } = await seed({ totalEpisodes: 3 });
    const res = await patchApi(projectId, { totalEpisodes: 5 });
    expect(((await res.json()) as PatchBody).episodeRows).toEqual({
      added: { from: 4, to: 5 },
      deleted: null,
    });
    expect(await episodeNumbers(projectId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('GWT-107-2 AC-107-2 EC-PR-14 TOTAL_EPISODES_CHANGE_NOT_ALLOWED: ④ 버전 1개(draft), 100 → 80 → 422, 회차 행 불변, 함께 보낸 제목도 롤백', async () => {
    const { projectId } = await seed();
    await addHumanVersion(projectId, 'arc_structure');
    const res = await patchApi(projectId, { totalEpisodes: 80, title: '바뀌면 안 됨' });
    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'TOTAL_EPISODES_CHANGE_NOT_ALLOWED',
      message: '④ 전체 구성이 작성된 뒤에는 총 회차 조정 기능으로 변경하세요.',
    });
    expect(await episodeNumbers(projectId)).toHaveLength(100);
    expect(await projectRow(projectId)).toMatchObject({ totalEpisodes: 100 });
    expect((await projectRow(projectId)).title).not.toBe('바뀌면 안 됨');
  });

  it('AC-107-2 TOTAL_EPISODES_CHANGE_NOT_ALLOWED: ⑤에만 버전이 있어도 422', async () => {
    const { projectId } = await seed();
    await addHumanVersion(projectId, 'episode_outline');
    const res = await patchApi(projectId, { totalEpisodes: 80 });
    expect(res.status).toBe(422);
  });

  it('AC-107-3 TOTAL_EPISODES_CHANGE_NOT_ALLOWED: ④ 생성 작업 running → 422', async () => {
    const { projectId } = await seed();
    const jobId = await createDocJob(projectId, 'arc_structure');
    await markJobRunning(db(), jobId, new Date(clock.now()));
    const res = await patchApi(projectId, { totalEpisodes: 80 });
    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('TOTAL_EPISODES_CHANGE_NOT_ALLOWED');
    expect(await episodeNumbers(projectId)).toHaveLength(100);
  });

  it('FR-107 D-711: ① 생성 작업·입력 필터 작업은 허용 조건에 걸리지 않는다', async () => {
    const { projectId } = await seed();
    await createDocJob(projectId, 'project_brief');
    const res = await patchApi(projectId, { totalEpisodes: 10 });
    expect(res.status).toBe(200);
  });
});

describe('P-05·P-06 보관·보관 해제(FR-108, D-51)', () => {
  it('GWT-108-1 AC-108-1: 활성 작업 없음 → 보관 200, 목록 보관됨 탭으로 이동, 이어서 P-04 → 409 PROJECT_ARCHIVED', async () => {
    const { projectId, inputFilterJobId } = await seed();
    await finishJob(inputFilterJobId);
    const res = await archiveApi(projectId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { archivedAt: string | null }; changed: boolean };
    expect(body.changed).toBe(true);
    expect(body.project.archivedAt).toBe(new Date(clock.now()).toISOString());

    const service = createTestProjectService(clock, queue);
    const active = await service.listProjects(ownerId, { archived: false, limit: 100 });
    const archived = await service.listProjects(ownerId, { archived: true, limit: 100 });
    expect(active.items.map((p) => p.id)).not.toContain(projectId);
    expect(archived.items.map((p) => p.id)).toContain(projectId);

    // D-03 문서 생성(T-206) 대신 같은 1.4 순서 2 검사를 하는 P-04로 확인한다.
    const patch = await patchApi(projectId, { title: '보관 중 변경' });
    expect(patch.status).toBe(409);
    expect((await errorOf(patch)).code).toBe('PROJECT_ARCHIVED');
  });

  it('AC-108-2 PROJECT_HAS_ACTIVE_JOBS: ① 생성 작업 queued → 보관 409, details.jobs에 id·type(입력 필터 포함)', async () => {
    const { projectId, inputFilterJobId } = await seed();
    const docJobId = await createDocJob(projectId, 'project_brief');
    const res = await archiveApi(projectId);
    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error.code).toBe('PROJECT_HAS_ACTIVE_JOBS');
    expect((error.details as { jobs: Json[] }).jobs).toEqual([
      { id: inputFilterJobId, type: 'input_filter' },
      { id: docJobId, type: 'document_generation' },
    ]);
    expect((await projectRow(projectId)).archivedAt).toBeNull();
  });

  it('AC-108-3 PROJECT_ARCHIVED: 보관 프로젝트의 설정 변경 409, 리비전·작업 생성 없음(문서 편집 D-04는 T-205)', async () => {
    const { projectId, inputFilterJobId } = await seed();
    await finishJob(inputFilterJobId);
    await archiveApi(projectId);
    const jobsBefore = await db().$count(jobs, eq(jobs.projectId, projectId));
    const res = await patchApi(projectId, { keywords: ['복수'] });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('PROJECT_ARCHIVED');
    expect(await db().$count(jobs, eq(jobs.projectId, projectId))).toBe(jobsBefore);
    expect((await projectRow(projectId)).settingsRev).toBe(1);
  });

  it('AC-108-4: 보관 → 해제 → 문서 상태·회차가 보관 전과 같고 archivedAt null, 다시 변경 가능', async () => {
    const { projectId, inputFilterJobId } = await seed({ totalEpisodes: 5 });
    await finishJob(inputFilterJobId);
    await forceStatus(projectId, 'project_brief', 'approved');
    await forceStatus(projectId, 'worldbuilding', 'in_review');
    const before = await docStatuses(projectId);
    expect((await archiveApi(projectId)).status).toBe(200);
    const res = await unarchiveApi(projectId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { archivedAt: string | null }; changed: boolean };
    expect(body).toMatchObject({ changed: true, project: { archivedAt: null } });
    expect(await docStatuses(projectId)).toEqual(before);
    expect(await episodeNumbers(projectId)).toEqual([1, 2, 3, 4, 5]);
    expect((await patchApi(projectId, { title: '해제 후' })).status).toBe(200);
  });

  it('FR-108 D-51: 이미 보관됨 → 보관 200 changed false, 보관 아님 → 해제 200 changed false', async () => {
    const { projectId, inputFilterJobId } = await seed();
    await finishJob(inputFilterJobId);
    const unarchived = await unarchiveApi(projectId);
    expect(unarchived.status).toBe(200);
    expect(((await unarchived.json()) as { changed: boolean }).changed).toBe(false);
    await archiveApi(projectId);
    const archivedAt = (await projectRow(projectId)).archivedAt;
    await clock.advance(1000);
    const again = await archiveApi(projectId);
    expect(again.status).toBe(200);
    expect(((await again.json()) as { changed: boolean }).changed).toBe(false);
    expect((await projectRow(projectId)).archivedAt).toEqual(archivedAt);
  });

  it('FR-108 PROJECT_NOT_FOUND: 다른 소유자의 프로젝트 보관·해제 → 404', async () => {
    const { projectId } = await seedProject({ ownerId: otherOwnerId });
    expect((await archiveApi(projectId)).status).toBe(404);
    expect((await unarchiveApi(projectId)).status).toBe(404);
  });
});
