// J-01~J-03 작업 조회·취소 계약(08 3.7, 09 5.5, T-109). 큐는 메모리 QueuePort, 이벤트는 fork 접두 Redis 스트림,
// 시각은 FakeClock을 쓴다(14 2.4). 작업 행은 createJobRow·markJobRunning·finishJobRow로 만든다.
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as cancelPost } from '@/app/api/jobs/[jobId]/cancel/route';
import { GET as jobGet } from '@/app/api/jobs/[jobId]/route';
import { GET as projectJobsGet } from '@/app/api/projects/[projectId]/jobs/route';
import { getDb } from '@/db/client';
import { documents, episodes, jobs, projects, users } from '@/db/schema';
import { publishEvent, readEvents } from '@/server/infra/events';
import {
  createJobRow,
  type CreateJobRowInput,
  finishJobRow,
  markJobRunning,
  type QueuePort,
} from '@/server/jobs/queue';
import { createJobService, type JobService } from '@/server/jobs/service';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const SETTINGS = {
  textWarnChars: 50,
  textBlockChars: 200,
  properNounMaxSearch: 20,
  searchCacheDays: 30,
  splitChars: 8000,
};

const globalForJobs = globalThis as typeof globalThis & { __nowriteJobService?: JobService };

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let otherOwnerId: string;
let projectId: string;
let documentId: string;
let episodeId: string;
let removed: { queue: string; jobId: string }[];

const db = () => getDb();
const now = () => new Date(clock.now());

const call = (
  handler: (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>,
  path: string,
  params: Record<string, string>,
  method: 'GET' | 'POST' = 'GET',
  session: string | null = cookie,
) => {
  const headers = new Headers({ origin: ORIGIN });
  if (session !== null) headers.set('cookie', session);
  return handler(new Request(`${ORIGIN}${path}`, { method, headers }), {
    params: Promise.resolve(params),
  });
};

const getJobApi = (jobId: string) => call(jobGet, `/api/jobs/${jobId}`, { jobId });
const cancelApi = (jobId: string) =>
  call(cancelPost, `/api/jobs/${jobId}/cancel`, { jobId }, 'POST');
const listApi = (query = '', pid = projectId) =>
  call(projectJobsGet, `/api/projects/${pid}/jobs${query}`, { projectId: pid });

type Json = Record<string, unknown>;
const body = async (response: Response) => (await response.json()) as Json;
const errorCode = async (response: Response) =>
  ((await body(response)).error as { code: string }).code;

const insertProject = async (owner: string) => {
  const id = uuidv7();
  await db()
    .insert(projects)
    .values({
      id,
      ownerId: owner,
      title: '제목',
      genreTemplate: 'fantasy',
      keywords: ['키워드'],
      copyrightTextWarnChars: 50,
      copyrightTextBlockChars: 200,
    });
  return id;
};

const newJob = async (
  input: Omit<CreateJobRowInput, 'ownerId' | 'projectId' | 'now'> &
    Partial<Pick<CreateJobRowInput, 'ownerId' | 'projectId'>>,
) => {
  const ref = await db().transaction((tx) =>
    createJobRow(tx, { ownerId, projectId, now: now(), ...input }),
  );
  await clock.advance(1000);
  return ref.jobId;
};

const docJob = () =>
  newJob({
    type: 'document_generation',
    target: { type: 'document', id: documentId },
    payload: {
      type: 'document_generation',
      documentId,
      docType: 'worldbuilding',
      mode: 'revise',
      instruction: null,
      basis: { project_brief: uuidv7() },
      baseVersionId: null,
      avoidReportId: null,
      planRevision: null,
    },
  });

const episodeCheckPair = async () => {
  const copyrightId = uuidv7();
  const consistencyId = uuidv7();
  const versionId = uuidv7();
  await newJob({
    id: copyrightId,
    type: 'copyright_check',
    target: { type: 'episode', id: episodeId },
    payload: {
      type: 'copyright_check',
      target: { targetType: 'episode', targetId: episodeId, versionId },
      settingsSnapshot: SETTINGS,
      pairJobId: consistencyId,
    },
  });
  await newJob({
    id: consistencyId,
    type: 'consistency_check',
    target: { type: 'episode', id: episodeId },
    payload: {
      type: 'consistency_check',
      episodeId,
      episodeNumber: 1,
      versionId,
      beatsVersionId: uuidv7(),
      storyStateAsOf: 0,
      pairJobId: copyrightId,
    },
  });
  return { copyrightId, consistencyId };
};

const jobRow = async (id: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, id));
  if (row === undefined) throw new Error('job row missing');
  return row;
};

// documents·projects는 DELETE 금지(07 9.1)라 소유자는 파일당 한 번 만들고, 테스트마다 새 프로젝트를 쓴다.
beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1));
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

beforeEach(async () => {
  await db().delete(jobs);
  projectId = await insertProject(ownerId);
  documentId = uuidv7();
  await db()
    .insert(documents)
    .values({ id: documentId, ownerId, projectId, type: 'worldbuilding' });
  episodeId = uuidv7();
  await db().insert(episodes).values({ id: episodeId, ownerId, projectId, number: 1 });

  removed = [];
  const queue: QueuePort = {
    add: () => Promise.resolve(),
    remove: (name, jobId) => {
      removed.push({ queue: name, jobId });
      return Promise.resolve();
    },
    has: () => Promise.resolve(false),
    close: () => Promise.resolve(),
  };
  globalForJobs.__nowriteJobService = createJobService({
    db: db(),
    queue,
    clock,
    publish: (pid, type, data, at) => publishEvent(pid, type, data, { redis: auth.redis, now: at }),
    logger: createMemoryLogger().logger,
  });
});

afterEach(() => {
  delete globalForJobs.__nowriteJobService;
});

describe('createJobRow(09 2.3, D-96)', () => {
  it('T-109 G-NOJOB JOB_ALREADY_RUNNING: 같은 대상의 활성 작업 두 번째 등록 → 409, 바깥 트랜잭션은 계속 쓸 수 있다', async () => {
    await docJob();
    await expect(
      db().transaction(async (tx) => {
        await expect(
          createJobRow(tx, {
            ownerId,
            projectId,
            now: now(),
            type: 'document_generation',
            target: { type: 'document', id: documentId },
            payload: {
              type: 'document_generation',
              documentId,
              docType: 'worldbuilding',
              mode: 'generate',
              instruction: null,
              basis: {},
              baseVersionId: null,
              avoidReportId: null,
              planRevision: null,
            },
          }),
        ).rejects.toMatchObject({ code: 'JOB_ALREADY_RUNNING' });
        return tx.$count(jobs);
      }),
    ).resolves.toBe(1);
  });

  it('T-109 09 1.13 VALIDATION_ERROR: type과 payload.type이 다르면 INSERT하지 않는다', async () => {
    await expect(
      db().transaction((tx) =>
        createJobRow(tx, {
          ownerId,
          projectId,
          now: now(),
          type: 'text_index',
          target: { type: 'document_version', id: uuidv7() },
          payload: {
            type: 'embedding_index',
            sourceType: 'document',
            sourceId: uuidv7(),
            versionId: uuidv7(),
          },
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await db().$count(jobs)).toBe(0);
  });

  it('T-109 09 5.4-2·3 시작은 attempts_made+1, 종료 행은 다시 시작·종료하지 않는다', async () => {
    const id = await docJob();
    expect(await markJobRunning(db(), id, now())).toMatchObject({
      status: 'running',
      attemptsMade: 1,
    });
    expect(await finishJobRow(db(), id, { status: 'succeeded', now: now() })).toMatchObject({
      status: 'succeeded',
    });
    expect(await markJobRunning(db(), id, now())).toBeNull();
    expect(await finishJobRow(db(), id, { status: 'failed', now: now() })).toBeNull();
  });
});

describe('J-01 GET /api/jobs/{jobId}', () => {
  it('J-01 200: JobSummary + projectId·attemptsMade·result·error·usage·finishedAt, target에 docType', async () => {
    const createdAt = now().toISOString();
    const id = await docJob();
    const response = await getJobApi(id);
    expect(response.status).toBe(200);
    expect((await body(response)).job).toEqual({
      id,
      type: 'document_generation',
      status: 'queued',
      target: { type: 'document', id: documentId, docType: 'worldbuilding' },
      progress: null,
      createdAt,
      startedAt: null,
      cancelRequested: false,
      mode: 'revise',
      projectId,
      attemptsMade: 0,
      result: null,
      error: null,
      usage: null,
      finishedAt: null,
    });
  });

  it('J-01 JOB_NOT_FOUND: 없는 작업·다른 소유자의 작업 → 같은 404', async () => {
    const otherOwner = otherOwnerId;
    const otherProject = await insertProject(otherOwner);
    const otherJob = await newJob({
      ownerId: otherOwner,
      projectId: otherProject,
      type: 'input_filter',
      target: { type: 'project', id: otherProject },
      payload: {
        type: 'input_filter',
        projectId: otherProject,
        settingsRevisionId: uuidv7(),
        settingsRev: 1,
      },
    });
    for (const id of [uuidv7(), otherJob]) {
      const response = await getJobApi(id);
      expect(response.status).toBe(404);
      expect(await errorCode(response)).toBe('JOB_NOT_FOUND');
    }
  });

  it('J-01 VALIDATION_ERROR: jobId가 UUID가 아니면 400', async () => {
    const response = await getJobApi('not-a-uuid');
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('VALIDATION_ERROR');
  });
});

describe('J-02 GET /api/projects/{projectId}/jobs', () => {
  it('J-02 200: created_at 내림차순, limit·nextCursor로 끝까지 넘기면 중복·누락 없음', async () => {
    const ids = [await docJob()];
    const { copyrightId, consistencyId } = await episodeCheckPair();
    ids.push(copyrightId, consistencyId);
    const first = await body(await listApi('?limit=2'));
    expect((first.items as Json[]).map((item) => item.id)).toEqual([consistencyId, copyrightId]);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await body(await listApi(`?limit=2&cursor=${String(first.nextCursor)}`));
    expect((second.items as Json[]).map((item) => item.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
    expect((first.items as Json[])[0]?.target).toEqual({
      type: 'episode',
      id: episodeId,
      episodeNumber: 1,
    });
  });

  it('J-02 active=true는 queued·running만, active=false는 종료만, type은 쉼표 구분 필터', async () => {
    const done = await docJob();
    await markJobRunning(db(), done, now());
    await finishJobRow(db(), done, { status: 'succeeded', now: now() });
    const { copyrightId, consistencyId } = await episodeCheckPair();
    await markJobRunning(db(), copyrightId, now());

    const ids = async (query: string) =>
      ((await body(await listApi(query))).items as Json[]).map((item) => item.id);
    expect(await ids('?active=true')).toEqual([consistencyId, copyrightId]);
    expect(await ids('?active=false')).toEqual([done]);
    expect(await ids('?type=copyright_check,document_generation')).toEqual([copyrightId, done]);
  });

  it('J-02 PROJECT_NOT_FOUND·VALIDATION_ERROR: 없는 프로젝트 404, 변조 커서 400(field = cursor)', async () => {
    const missing = await listApi('', uuidv7());
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe('PROJECT_NOT_FOUND');
    const bad = await listApi('?cursor=garbage');
    expect(bad.status).toBe(400);
    const error = (await body(bad)).error as {
      code: string;
      details: { fields: { field: string }[] };
    };
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details.fields[0]?.field).toBe('cursor');
  });
});

describe('J-03 POST /api/jobs/{jobId}/cancel', () => {
  it('J-03 TD-04 202: queued 작업은 같은 트랜잭션에서 canceled(JOB_CANCELED), BullMQ 제거 시도, job.failed(status = canceled) 발행', async () => {
    const id = await docJob();
    const response = await cancelApi(id);
    expect(response.status).toBe(202);
    expect((await body(response)).job).toMatchObject({
      id,
      status: 'canceled',
      cancelRequested: true,
    });

    const row = await jobRow(id);
    expect(row).toMatchObject({
      status: 'canceled',
      error: { code: 'JOB_CANCELED', message: '작업을 취소했습니다.' },
    });
    expect(row.finishedAt?.toISOString()).toBe(now().toISOString());
    expect(removed).toEqual([{ queue: 'generation', jobId: id }]);

    const events = await readEvents(projectId, '0', { redis: auth.redis });
    expect(events.map((event) => event.type)).toEqual(['job.failed']);
    expect(events[0]?.envelope).toMatchObject({
      v: 1,
      projectId,
      occurredAt: now().toISOString(),
      data: {
        jobId: id,
        jobType: 'document_generation',
        target: { type: 'document', id: documentId, docType: 'worldbuilding' },
        status: 'canceled',
        error: { code: 'JOB_CANCELED', message: '작업을 취소했습니다.' },
        recovered: null,
      },
    });
  });

  it('J-03 202 running 작업은 cancel_requested_at만 기록하고 이벤트는 워커가 보낸다. 두 번째 요청도 202(멱등)', async () => {
    const id = await docJob();
    await markJobRunning(db(), id, now());
    const requestedAt = now();
    const first = await cancelApi(id);
    expect(first.status).toBe(202);
    expect((await body(first)).job).toMatchObject({ status: 'running', cancelRequested: true });
    await clock.advance(5000);
    const second = await cancelApi(id);
    expect(second.status).toBe(202);
    expect((await body(second)).job).toMatchObject({ status: 'running', cancelRequested: true });
    expect((await jobRow(id)).cancelRequestedAt?.toISOString()).toBe(requestedAt.toISOString());
    expect(removed).toEqual([]);
    expect(await readEvents(projectId, '0', { redis: auth.redis })).toEqual([]);
  });

  it('J-03 TE-13 회차 검사 짝(J5 ∥ J6): 하나를 취소하면 짝에도 취소 요청, queued 짝은 함께 canceled', async () => {
    const { copyrightId, consistencyId } = await episodeCheckPair();
    await markJobRunning(db(), copyrightId, now());
    const response = await cancelApi(consistencyId);
    expect(response.status).toBe(202);
    expect((await body(response)).job).toMatchObject({ status: 'canceled' });
    expect(await jobRow(copyrightId)).toMatchObject({ status: 'running' });
    expect((await jobRow(copyrightId)).cancelRequestedAt).not.toBeNull();
    const events = await readEvents(projectId, '0', { redis: auth.redis });
    expect(events.map((event) => (event.envelope.data as Json).jobId)).toEqual([consistencyId]);
  });

  it('J-03 JOB_NOT_CANCELABLE: 종료된 작업과 취소 불가 작업(J9·J10·J11) → 409', async () => {
    const done = await docJob();
    await markJobRunning(db(), done, now());
    await finishJobRow(db(), done, { status: 'succeeded', now: now() });
    const index = await newJob({
      type: 'text_index',
      target: { type: 'document_version', id: uuidv7() },
      payload: {
        type: 'text_index',
        sourceType: 'document',
        sourceId: documentId,
        versionId: uuidv7(),
      },
    });
    for (const id of [done, index]) {
      const response = await cancelApi(id);
      expect(response.status).toBe(409);
      expect(await errorCode(response)).toBe('JOB_NOT_CANCELABLE');
    }
    expect(await jobRow(index)).toMatchObject({ status: 'queued', cancelRequestedAt: null });
  });

  it('J-03 PROJECT_ARCHIVED·JOB_NOT_FOUND: 보관 프로젝트 409, 없는 작업 404', async () => {
    const id = await docJob();
    await db().update(projects).set({ archivedAt: now() }).where(eq(projects.id, projectId));
    const archived = await cancelApi(id);
    expect(archived.status).toBe(409);
    expect(await errorCode(archived)).toBe('PROJECT_ARCHIVED');
    const missing = await cancelApi(uuidv7());
    expect(missing.status).toBe(404);
    expect(await errorCode(missing)).toBe('JOB_NOT_FOUND');
  });
});
