// P-01·P-03 프로젝트 생성·조회 계약(P-02 목록은 projects-list.test.ts)(08 3.2, 03 FR-102~105, T-203). 큐는 메모리 QueuePort,
// 시각은 FakeClock을 쓴다(14 2.4). 상태 행은 P-01과 같은 서비스 경로로만 만든다(14 2.5).
import { asc, eq } from 'drizzle-orm';
import { Client } from 'pg';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as projectGet } from '@/app/api/projects/[projectId]/route';
import { POST as projectsPost } from '@/app/api/projects/route';
import { getDb } from '@/db/client';
import { documents, episodes, jobs, projects, projectSettingsRevisions, users } from '@/db/schema';
import { DOCUMENT_TYPES } from '@/db/schema/enums';
import { projectInputHash, type ProjectService } from '@/server/domain/project';
import { finishJobRow, markJobRunning } from '@/server/jobs/queue';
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
  init: { method?: 'GET' | 'POST'; body?: unknown; params?: Record<string, string> } = {},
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
      },
      usage: { monthUsd: 0, totalUsd: 0 },
      activeJobCount: 1,
      createdAt: new Date(clock.now()).toISOString(),
      updatedAt: new Date(clock.now()).toISOString(),
    });
  });
});
