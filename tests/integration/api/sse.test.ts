// S-01 SSE 통합 테스트(14 5.4, 08 5.1·5.2·5.5, EC-SYS-12, T-110). 스트림은 fork 접두 Redis, 시간 값은
// `createSseHandler({ maxConnectionMs, pingMs })` 주입(14 2.4)이다. 세션 시각은 FakeClock이다.
import { createHash } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { POST as cancelPost } from '@/app/api/jobs/[jobId]/cancel/route';
import { getDb } from '@/db/client';
import { JOB_TYPES } from '@/db/schema/enums';
import { documents, documentVersions, jobs, projects, users } from '@/db/schema';
import { createProjectEventPublisher, publishProjectEvent } from '@/server/events/publisher';
import {
  compareStreamIds,
  type EventData,
  JOB_STAGES_BY_TYPE,
  parseEventFrame,
} from '@/server/events/schemas';
import { createSseHandler, type SseHandlerDeps } from '@/server/events/sse';
import { eventStreamKey, readStreamBounds } from '@/server/infra/events';
import { createJobRow, finishJobRow, markJobRunning, type QueuePort } from '@/server/jobs/queue';
import { createJobService, type JobService } from '@/server/jobs/service';

import {
  authRequest,
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { createTestRedis } from '../../helpers/redis';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const PING_MS = 200;
const MAX_CONNECTION_MS = 1000;
const WAIT_MS = 3000;
// 20자 창 검사용 시드 원고(14 5.4 원고 미포함). 반복이 없는 문장이라 창마다 다르다.
const MANUSCRIPT =
  '검성 한서진은 무너진 산문 앞에서 피 묻은 검을 내려놓고 오래전 스승이 남긴 마지막 서신을 펼쳐 읽었다. 바람이 불자 종이 끝이 떨렸다.';

const globalForJobs = globalThis as typeof globalThis & { __nowriteJobService?: JobService };

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let otherOwnerId: string;
let projectId: string;
let documentId: string;
const opened: SseClient[] = [];

const db = () => getDb();

const handlerWith = (deps: Partial<SseHandlerDeps> = {}) =>
  createSseHandler({
    maxConnectionMs: 60_000,
    pingMs: PING_MS,
    redis: auth.redis,
    createBlockingRedis: () => createTestRedis(),
    clock,
    logger: createMemoryLogger().logger,
    ...deps,
  });

interface Frame {
  id?: string;
  event?: string;
  data?: string;
  retry?: number;
  comment?: string;
}

// SSE 응답 본문을 프레임 단위로 읽는다(빈 줄로 구분, 08 5.2).
class SseClient {
  readonly frames: Frame[] = [];
  ended = false;
  private buffer = '';
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly decoder = new TextDecoder();
  private readonly pump: Promise<void>;

  constructor(readonly response: Response) {
    if (response.body === null) throw new Error('SSE body missing');
    this.reader = response.body.getReader();
    this.pump = this.run();
    opened.push(this);
  }

  private async run(): Promise<void> {
    for (;;) {
      const { done, value } = await this.reader.read();
      if (done) break;
      this.buffer += this.decoder.decode(value, { stream: true });
      let index = this.buffer.indexOf('\n\n');
      while (index !== -1) {
        this.frames.push(parseFrame(this.buffer.slice(0, index)));
        this.buffer = this.buffer.slice(index + 2);
        index = this.buffer.indexOf('\n\n');
      }
    }
    this.ended = true;
  }

  // 이벤트 프레임(`event:`가 있는 것)만
  get events(): Frame[] {
    return this.frames.filter((frame) => frame.event !== undefined);
  }

  async waitFor(predicate: (client: SseClient) => boolean, timeoutMs = WAIT_MS): Promise<void> {
    await vi.waitFor(
      () => {
        if (!predicate(this)) throw new Error('condition not met');
      },
      { timeout: timeoutMs, interval: 20 },
    );
  }

  async waitEvents(count: number): Promise<Frame[]> {
    await this.waitFor((client) => client.events.length >= count);
    return this.events;
  }

  async close(): Promise<void> {
    if (!this.ended) await this.reader.cancel();
    await this.pump;
  }
}

function parseFrame(block: string): Frame {
  const frame: Frame = {};
  for (const line of block.split('\n')) {
    if (line.startsWith(':')) frame.comment = line.slice(1).trim();
    else if (line.startsWith('id: ')) frame.id = line.slice(4);
    else if (line.startsWith('event: ')) frame.event = line.slice(7);
    else if (line.startsWith('data: ')) frame.data = line.slice(6);
    else if (line.startsWith('retry: ')) frame.retry = Number(line.slice(7));
  }
  return frame;
}

const connect = async (
  options: {
    handler?: ReturnType<typeof createSseHandler>;
    pid?: string;
    lastEventId?: string;
    query?: string;
    session?: string | null;
  } = {},
) => {
  const { handler = handlerWith(), pid = projectId, lastEventId, query = '' } = options;
  const session = options.session === undefined ? cookie : options.session;
  const headers = new Headers();
  if (session !== null) headers.set('cookie', session);
  if (lastEventId !== undefined) headers.set('Last-Event-ID', lastEventId);
  return handler(new Request(`${ORIGIN}/api/projects/${pid}/events${query}`, { headers }), {
    params: Promise.resolve({ projectId: pid }),
  });
};

const open = async (options: Parameters<typeof connect>[0] = {}) => {
  const response = await connect(options);
  expect(response.status).toBe(200);
  const client = new SseClient(response);
  // 첫 프레임 retry가 오면 XREAD 위치가 정해진 뒤다.
  await client.waitFor((c) => c.frames.length > 0);
  return client;
};

const publish = <T extends Parameters<typeof publishProjectEvent>[1]>(
  type: T,
  data: EventData<T>,
  pid = projectId,
) => publishProjectEvent(pid, type, data, { redis: auth.redis, now: new Date(clock.now()) });

const entityUpdated = (status: string) =>
  publish('entity.updated', {
    entityType: 'document',
    entityId: documentId,
    docType: 'worldbuilding',
    status,
    cause: { kind: 'user' },
  });

const dataOf = (frame: Frame | undefined) => {
  if (frame?.event === undefined || frame.data === undefined) throw new Error('not an event');
  const parsed = parseEventFrame(frame.event, frame.data);
  if (parsed === null) throw new Error(`unparsable ${frame.event}`);
  return parsed;
};

const insertProject = async (owner: string) => {
  const id = uuidv7();
  await db()
    .insert(projects)
    .values({
      id,
      ownerId: owner,
      title: '귀환한 검성의 복수',
      genreTemplate: 'wuxia',
      keywords: ['무협'],
      copyrightTextWarnChars: 50,
      copyrightTextBlockChars: 200,
    });
  return id;
};

const login = async () =>
  sessionCookieFrom(
    await loginPost(loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD }), routeCtx()),
  );

const memoryQueue: QueuePort = {
  add: () => Promise.resolve(),
  remove: () => Promise.resolve(),
  has: () => Promise.resolve(false),
  close: () => Promise.resolve(),
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1));
  auth = installTestAuth(clock);
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
  otherOwnerId = uuidv7();
  await db().insert(users).values({ id: otherOwnerId, loginId: 'other', passwordHash: 'x' });
});

afterAll(() => {
  auth.dispose();
});

beforeEach(async () => {
  cookie = await login();
  projectId = await insertProject(ownerId);
  documentId = uuidv7();
  await db()
    .insert(documents)
    .values({ id: documentId, ownerId, projectId, type: 'worldbuilding' });
  globalForJobs.__nowriteJobService = createJobService({
    db: db(),
    queue: memoryQueue,
    clock,
    publish: createProjectEventPublisher({ redis: auth.redis }),
    logger: createMemoryLogger().logger,
  });
});

afterEach(async () => {
  delete globalForJobs.__nowriteJobService;
  await Promise.all(opened.splice(0).map((client) => client.close()));
});

describe('S-01 연결(08 5.1·5.2)', () => {
  it('S-01 08 5.1: 응답 헤더, 첫 줄 retry: 3000, 블록 시간 초과마다 : ping', async () => {
    const response = await connect();
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/event-stream; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-cache, no-transform');
    expect(response.headers.get('Connection')).toBe('keep-alive');
    expect(response.headers.get('X-Accel-Buffering')).toBe('no');

    const client = new SseClient(response);
    await client.waitFor((c) => c.frames.filter((f) => f.comment === 'ping').length >= 2);
    expect(client.frames[0]).toEqual({ retry: 3000 });
  });

  it('S-01 08 5.2: 연결 뒤 발행한 이벤트를 id = Stream ID, event = 타입, data = v1 봉투로 받는다', async () => {
    const before = await entityUpdated('draft');
    const client = await open();
    const id = await entityUpdated('in_review');

    const [frame] = await client.waitEvents(1);
    // 연결 전 이벤트는 Last-Event-ID 없이 재생하지 않는다.
    expect(frame?.id).toBe(id);
    expect(compareStreamIds(id, before)).toBe(1);
    expect(frame?.event).toBe('entity.updated');
    expect(JSON.parse(frame?.data ?? '')).toEqual({
      v: 1,
      projectId,
      occurredAt: new Date(clock.now()).toISOString(),
      data: {
        entityType: 'document',
        entityId: documentId,
        docType: 'worldbuilding',
        status: 'in_review',
        cause: { kind: 'user' },
      },
    });
  });

  it('S-01 PROJECT_NOT_FOUND: 다른 소유자 프로젝트·없는 프로젝트 구독은 스트림 없이 404', async () => {
    const othersProject = await insertProject(otherOwnerId);
    for (const pid of [othersProject, uuidv7()]) {
      const response = await connect({ pid });
      expect(response.status).toBe(404);
      expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
      expect(await response.json()).toMatchObject({ error: { code: 'PROJECT_NOT_FOUND' } });
    }
  });

  it('S-01 UNAUTHENTICATED: 세션이 없으면 스트림 없이 401', async () => {
    const response = await connect({ session: null });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
  });

  it('S-01 14 5.4 프로젝트 범위: 다른 프로젝트 이벤트는 받지 않는다', async () => {
    const otherProject = await insertProject(ownerId);
    const client = await open();
    await publish(
      'entity.updated',
      { entityType: 'project', entityId: otherProject, status: 'active' },
      otherProject,
    );
    await entityUpdated('in_review');

    const [frame] = await client.waitEvents(1);
    expect(dataOf(frame).projectId).toBe(projectId);
    expect(client.events).toHaveLength(1);
  });
});

describe('S-01 재연결·재생(08 5.5)', () => {
  it('S-01 08 5.5-2 Last-Event-ID: 끊긴 동안 발행한 이벤트 3개를 순서대로 재생한다', async () => {
    const first = await open();
    const lastSeen = await entityUpdated('draft');
    await first.waitEvents(1);
    await first.close();

    const missed = [
      await entityUpdated('copyright_check'),
      await entityUpdated('in_review'),
      await entityUpdated('approved'),
    ];
    const second = await open({ lastEventId: lastSeen });
    const frames = await second.waitEvents(3);

    expect(frames.map((frame) => frame.id)).toEqual(missed);
    expect(frames.map((frame) => dataOf(frame).data)).toMatchObject([
      { status: 'copyright_check' },
      { status: 'in_review' },
      { status: 'approved' },
    ]);
  });

  it('S-01 08 5.1 ?lastEventId= 수동 재연결, 헤더가 있으면 헤더가 우선한다', async () => {
    const lastSeen = await entityUpdated('draft');
    const missed = await entityUpdated('in_review');

    const byQuery = await open({ query: `?lastEventId=${lastSeen}` });
    expect((await byQuery.waitEvents(1)).map((frame) => frame.id)).toEqual([missed]);

    const byHeader = await open({ lastEventId: lastSeen, query: '?lastEventId=not-an-id' });
    const [frame] = await byHeader.waitEvents(1);
    expect(frame?.event).toBe('entity.updated');
    expect(frame?.id).toBe(missed);
  });

  it('S-01 D-24 resync stream_trimmed: MAXLEN ~1000을 넘어 잘린 ID면 resync 뒤 현재 끝부터 보낸다', async () => {
    const trimmedId = await entityUpdated('draft');
    const pipeline = auth.redis.pipeline();
    for (let i = 0; i < 1300; i += 1) {
      pipeline.xadd(
        eventStreamKey(projectId),
        'MAXLEN',
        '~',
        1000,
        '*',
        'type',
        'entity.updated',
        'envelope',
        JSON.stringify({
          v: 1,
          projectId,
          occurredAt: new Date(clock.now()).toISOString(),
          data: { entityType: 'project', entityId: projectId },
        }),
      );
    }
    await pipeline.exec();
    const bounds = await readStreamBounds(projectId, auth.redis);
    expect(compareStreamIds(trimmedId, bounds.first ?? '0-0')).toBe(-1);

    const client = await open({ lastEventId: trimmedId });
    const [resync] = await client.waitEvents(1);
    expect(resync?.event).toBe('resync');
    expect(resync?.id).toBe(bounds.last);
    expect(dataOf(resync).data).toEqual({ reason: 'stream_trimmed' });

    const next = await entityUpdated('in_review');
    const frames = await client.waitEvents(2);
    expect(frames.map((frame) => frame.id)).toEqual([bounds.last, next]);
  });

  it('S-01 08 5.5-2 resync invalid_last_event_id: 형식이 틀린 ID', async () => {
    const client = await open({ lastEventId: 'abc' });
    const [frame] = await client.waitEvents(1);
    expect(frame?.event).toBe('resync');
    expect(dataOf(frame).data).toEqual({ reason: 'invalid_last_event_id' });
  });

  it('S-01 D-704 resync server_restart: 스트림 끝보다 앞선 ID(Redis 초기화)면 resync 후 새 이벤트를 받는다', async () => {
    await entityUpdated('draft');
    const client = await open({ lastEventId: '99999999999999-0' });
    const [frame] = await client.waitEvents(1);
    expect(dataOf(frame).data).toEqual({ reason: 'server_restart' });

    const next = await entityUpdated('in_review');
    expect((await client.waitEvents(2))[1]?.id).toBe(next);
  });

  it('S-01 EC-SYS-12 D-115: maxConnectionMs 1000 뒤 서버가 닫고, 재연결은 Last-Event-ID로 재생하며 세션을 다시 확인한다', async () => {
    const handler = handlerWith({ maxConnectionMs: MAX_CONNECTION_MS });
    const startedAt = performance.now();
    const first = await open({ handler });
    const lastSeen = await entityUpdated('draft');
    await first.waitEvents(1);
    await first.waitFor((client) => client.ended, MAX_CONNECTION_MS + WAIT_MS);
    expect(performance.now() - startedAt).toBeGreaterThanOrEqual(MAX_CONNECTION_MS - 50);

    const missed = await entityUpdated('in_review');
    const second = await open({ handler, lastEventId: lastSeen });
    expect((await second.waitEvents(1)).map((frame) => frame.id)).toEqual([missed]);
    await second.close();

    // 재연결 때 세션을 다시 본다: 로그아웃한 세션으로는 스트림을 열지 않는다.
    const logout = await logoutPost(
      authRequest('/api/auth/logout', 'POST', { cookie }),
      routeCtx(),
    );
    expect(logout.status).toBe(204);
    const third = await connect({ handler, lastEventId: missed });
    expect(third.status).toBe(401);
  });

  it('S-01 D-115: 세션 남은 시간이 maxConnectionMs보다 짧으면 세션 만료 시각에 닫는다', async () => {
    const session = await auth.service.getSessionUser(cookie.split('=')[1] ?? '');
    if (session === null) throw new Error('session missing');
    await clock.advance(session.expiresAt.getTime() - clock.now() - 300);

    const startedAt = performance.now();
    const client = await open({ handler: handlerWith({ maxConnectionMs: 60_000 }) });
    await client.waitFor((c) => c.ended, WAIT_MS);
    expect(performance.now() - startedAt).toBeLessThan(WAIT_MS);
  });
});

describe('14 5.4 발행 규칙(08 5.3, 02 1.2-4)', () => {
  const target = () => ({
    type: 'document' as const,
    id: documentId,
    docType: 'worldbuilding' as const,
  });

  it('08 8.4 모든 jobType × job.* 이벤트가 SSE 프레임에서 08 5.3 스키마로 파싱된다', async () => {
    const client = await open();
    const expected: string[] = [];
    for (const jobType of JOB_TYPES) {
      const base = { jobId: uuidv7(), jobType, target: target() };
      await publish('job.started', { ...base, attempt: 1 });
      for (const stage of JOB_STAGES_BY_TYPE[jobType]) {
        await publish('job.progress', { ...base, stage, percent: null, attempt: 1 });
      }
      await publish('job.succeeded', { ...base, result: {}, durationMs: 1200 });
      await publish('job.failed', {
        ...base,
        status: 'failed',
        error: { code: 'JOB_TIMEOUT', message: '작업 시간이 초과되었습니다.' },
        recovered: null,
      });
      expected.push(
        `${jobType}:job.started`,
        ...JOB_STAGES_BY_TYPE[jobType].map(() => `${jobType}:job.progress`),
        `${jobType}:job.succeeded`,
        `${jobType}:job.failed`,
      );
    }

    const frames = await client.waitEvents(expected.length);
    expect(
      frames.map((frame) => {
        const event = dataOf(frame);
        return 'jobType' in event.data ? `${event.data.jobType}:${event.type}` : event.type;
      }),
    ).toEqual(expected);
  });

  it('08 8.4 스키마 위반 발행은 XADD 전에 실패한다(스트림 길이 불변)', async () => {
    await expect(
      publishProjectEvent(
        projectId,
        'job.progress',
        // 5.4 표에 없는 단계
        {
          jobId: uuidv7(),
          jobType: 'text_index',
          target: target(),
          stage: 'drafting',
          percent: 1,
          attempt: 1,
        } as unknown as EventData<'job.progress'>,
        { redis: auth.redis },
      ),
    ).rejects.toThrow();
    expect(await auth.redis.xlen(eventStreamKey(projectId))).toBe(0);
  });

  it('J-03 TD-04 02 1.2-4: 가드 실패(409 JOB_NOT_CANCELABLE) 요청 뒤 스트림 길이 불변, queued 취소는 커밋 후 job.failed 1건', async () => {
    const finishedId = uuidv7();
    const queuedId = uuidv7();
    const docJob = (id: string) =>
      db().transaction((tx) =>
        createJobRow(tx, {
          id,
          ownerId,
          projectId,
          now: new Date(clock.now()),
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
      );
    await docJob(finishedId);
    await db().transaction(async (tx) => {
      await markJobRunning(tx, finishedId, new Date(clock.now()));
      await finishJobRow(tx, finishedId, { status: 'succeeded', now: new Date(clock.now()) });
    });
    // 같은 대상 활성 작업은 하나뿐이라(G-NOJOB) 끝난 뒤 queued 작업을 만든다.
    await docJob(queuedId);
    const client = await open();

    const cancel = (jobId: string) =>
      cancelPost(
        new Request(`${ORIGIN}/api/jobs/${jobId}/cancel`, {
          method: 'POST',
          headers: { cookie, origin: ORIGIN },
        }),
        { params: Promise.resolve({ jobId }) },
      );
    const rejected = await cancel(finishedId);
    expect(rejected.status).toBe(409);
    expect(await auth.redis.xlen(eventStreamKey(projectId))).toBe(0);

    expect((await cancel(queuedId)).status).toBe(202);
    const [frame] = await client.waitEvents(1);
    const event = dataOf(frame);
    expect(event).toMatchObject({
      type: 'job.failed',
      data: { jobId: queuedId, status: 'canceled', recovered: null },
    });
    expect(await auth.redis.xlen(eventStreamKey(projectId))).toBe(1);
    const [row] = await db().select().from(jobs).where(eq(jobs.id, queuedId));
    expect(row?.status).toBe('canceled');
  });

  it('08 5.2 D-154 원고 미포함: 시드 원고의 20자 창이 이벤트 JSON에 0건', async () => {
    const versionId = uuidv7();
    await db()
      .insert(documentVersions)
      .values({
        id: versionId,
        ownerId,
        projectId,
        documentId,
        documentType: 'worldbuilding',
        versionNo: 1,
        content: MANUSCRIPT,
        contentHash: createHash('sha256').update(MANUSCRIPT).digest('hex'),
        charCount: Array.from(MANUSCRIPT).length,
        createdBy: 'human',
        source: 'human_edit',
      });
    const client = await open();
    const base = { jobId: uuidv7(), jobType: 'copyright_check' as const };
    await publish('entity.updated', {
      entityType: 'document',
      entityId: documentId,
      docType: 'worldbuilding',
      status: 'copyright_check',
      transition: 'TD-05',
      cause: { kind: 'user' },
    });
    await publish('job.started', {
      ...base,
      target: { type: 'document_version', id: versionId, docType: 'worldbuilding' },
      attempt: 1,
    });
    await publish('job.succeeded', {
      ...base,
      target: { type: 'document_version', id: versionId, docType: 'worldbuilding' },
      result: { reportId: uuidv7(), verdict: 'pass' },
      durationMs: 900,
    });

    const frames = await client.waitEvents(3);
    const chars = Array.from(MANUSCRIPT);
    const windows = chars
      .slice(0, chars.length - 19)
      .map((_, i) => chars.slice(i, i + 20).join(''));
    for (const frame of frames) {
      expect(windows.filter((window) => (frame.data ?? '').includes(window))).toEqual([]);
    }
  });
});
