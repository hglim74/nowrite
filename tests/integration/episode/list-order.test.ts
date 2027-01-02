// E-01 회차 목록·E-02 회차 에디터 데이터(08 3.4, 04 FR-201·FR-202, T-402). 회차 전이 작업(T-403~T-407) 전이라
// 회차 상태·버전은 DB 제약을 지키는 직접 쓰기로 만들고(D-716과 같은 예외), 문서 승인은 forceApproved로 만든다.
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as episodeGet } from '@/app/api/projects/[projectId]/episodes/[episodeNumber]/route';
import { GET as episodesGet } from '@/app/api/projects/[projectId]/episodes/route';
import { getDb } from '@/db/client';
import { episodeBeatsVersions, episodes, episodeVersions } from '@/db/schema';
import { DOCUMENT_TYPES, type EpisodeStatus } from '@/db/schema/enums';
import type { LengthResult } from '@/db/schema/json-types';
import type { ProjectService } from '@/server/domain/project';
import { createJobService, type JobService } from '@/server/jobs/service';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { addVersion, forceApproved, SEED_DOC_CONTENT, sha256 } from '../../helpers/documents';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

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

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (handler: Handler, path: string, params: Record<string, string>) =>
  handler(new Request(`${ORIGIN}${path}`, { headers: new Headers({ origin: ORIGIN, cookie }) }), {
    params: Promise.resolve(params),
  });

interface ListBody {
  items: {
    number: number;
    status: EpisodeStatus;
    nextAction: string;
    title: string | null;
    [k: string]: unknown;
  }[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  focusNumber: number;
  summary: Json & { lockedCount: number; totalEpisodes: number; writingGate: { open: boolean } };
}

const getList = async (projectId: string, search = '') => {
  const res = await call(episodesGet, `/api/projects/${projectId}/episodes${search}`, {
    projectId,
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ListBody;
};

const getEpisode = (projectId: string, n: number, search = '') =>
  call(episodeGet, `/api/projects/${projectId}/episodes/${String(n)}${search}`, {
    projectId,
    episodeNumber: String(n),
  });

const OUTLINE =
  '# 회차 개요\n\n## 회차별 아웃라인\n\n### 12화: 성문 앞\n- **핵심 사건**: 사내가 성문 앞에 선다';

// 총 회차 total, gateOpen이면 문서 6종 승인본(⑤는 12화 항목이 있는 개요).
async function seed(total: number, gateOpen = true) {
  const { projectId } = await seedProject({
    ownerId,
    input: { totalEpisodes: total },
    service: createTestProjectService(clock),
  });
  for (const type of DOCUMENT_TYPES) {
    if (!gateOpen && type === 'worldbuilding') continue;
    await addVersion(
      ownerId,
      projectId,
      type,
      type === 'episode_outline' ? OUTLINE : SEED_DOC_CONTENT[type],
      { source: 'human_edit', now: new Date(clock.now()) },
    );
    await forceApproved(projectId, type);
  }
  return projectId;
}

const lengthResult = (chars: number, status: LengthResult['status']): LengthResult => ({
  charCount: chars,
  targetMin: 5_000,
  targetMax: 6_000,
  tolerance: 0.1,
  allowedMin: 4_500,
  allowedMax: 6_600,
  status,
  inTarget: status === 'within',
  deltaToAllowed: status === 'below' ? 4_500 - chars : 0,
  segmentCharCounts: [chars],
  adjustmentFailed: false,
});

const episodeRow = async (projectId: string, number: number) => {
  const [row] = await db()
    .select()
    .from(episodes)
    .where(
      and(
        eq(episodes.projectId, projectId),
        eq(episodes.number, number),
        eq(episodes.status, 'pending'),
      ),
    );
  if (row === undefined) throw new Error(`${String(number)}화 pending 행 없음`);
  return row;
};

// pending 회차에 비트 버전(beatCount개)과, withBody면 본문 버전(비트당 1구간)을 달아 status로 만든다.
async function setEpisode(
  projectId: string,
  number: number,
  status: Exclude<EpisodeStatus, 'pending' | 'discarded'>,
  { beatCount = 4, chars = 5_200 }: { beatCount?: number; chars?: number } = {},
) {
  const episode = await episodeRow(projectId, number);
  const now = new Date(clock.now());
  const beats = Array.from({ length: beatCount }, (_, i) => ({
    index: i + 1,
    purpose: `목적 ${String(i + 1)}`,
    characters: ['주인공'],
    summary: `요약 ${String(i + 1)}`,
  }));
  const beatsVersionId = uuidv7();
  await db()
    .insert(episodeBeatsVersions)
    .values({
      id: beatsVersionId,
      ownerId,
      projectId,
      episodeId: episode.id,
      versionNo: 1,
      beats,
      beatCount,
      contentHash: sha256(`beats-${beatsVersionId}`),
      createdBy: 'human',
      source: 'human_edit',
      createdAt: now,
    });
  const withBody = status !== 'beats_draft' && status !== 'beats_approved';
  let versionId: string | null = null;
  if (withBody) {
    versionId = uuidv7();
    const per = Math.floor(chars / beatCount);
    const segments = beats.map((_, i) => '가'.repeat(i === beatCount - 1 ? chars - per * i : per));
    const body = segments.join('\n\n');
    await db()
      .insert(episodeVersions)
      .values({
        id: versionId,
        ownerId,
        projectId,
        episodeId: episode.id,
        versionNo: 1,
        beatsVersionId,
        segments,
        body,
        contentHash: sha256(body),
        charCount: chars,
        segmentCharCounts: segments.map((s) => s.length),
        lengthResult: lengthResult(chars, chars < 4_500 ? 'below' : 'within'),
        createdBy: 'human',
        source: 'human_edit',
        createdAt: now,
      });
  }
  await db()
    .update(episodes)
    .set({
      status,
      currentBeatsVersionId: beatsVersionId,
      currentVersionId: versionId,
      ...(status === 'locked' ? { lockedVersionId: versionId, lockedAt: now } : {}),
      updatedAt: now,
    })
    .where(eq(episodes.id, episode.id));
  return { episodeId: episode.id, versionId };
}

// 같은 번호에 폐기 행을 하나 더 만든다(회차 조정으로 폐기된 옛 행, 04 1.2-3). 폐기 행도 비트 버전이 있어야 하고
// 활성 행과 번호가 겹치면 안 되므로, 빈 번호(1000)의 pending 행으로 만든 뒤 폐기하면서 번호를 옮긴다.
async function addDiscarded(projectId: string, number: number) {
  const id = uuidv7();
  const beatsVersionId = uuidv7();
  const now = new Date(clock.now());
  await db().insert(episodes).values({ id, ownerId, projectId, number: 1_000 });
  await db()
    .insert(episodeBeatsVersions)
    .values({
      id: beatsVersionId,
      ownerId,
      projectId,
      episodeId: id,
      versionNo: 1,
      beats: [{ index: 1, purpose: '폐기', characters: [], summary: '폐기 회차' }],
      beatCount: 1,
      contentHash: sha256(`beats-${beatsVersionId}`),
      createdBy: 'human',
      source: 'human_edit',
      createdAt: now,
    });
  await db()
    .update(episodes)
    .set({ number, status: 'discarded', currentBeatsVersionId: beatsVersionId, discardedAt: now })
    .where(eq(episodes.id, id));
  return id;
}

async function lockRange(projectId: string, from: number, to: number) {
  for (let n = from; n <= to; n += 1) await setEpisode(projectId, n, 'locked');
}

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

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
  const queue = createMemoryQueue();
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

describe('E-01 GET …/episodes(FR-201)', () => {
  it('AC-201-1 총 100화, 1~11화 locked, 12화 in_review → 1~50화 페이지, 12화 review, 13화 none, 확정 11 / 총 100', async () => {
    const projectId = await seed(100);
    await lockRange(projectId, 1, 11);
    await setEpisode(projectId, 12, 'in_review');

    const list = await getList(projectId);
    expect(list).toMatchObject({ page: 1, pageSize: 50, totalItems: 100, totalPages: 2 });
    expect(list.focusNumber).toBe(12);
    expect(list.items.map((item) => item.number)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(list.items[10]).toMatchObject({ number: 11, nextAction: 'read' });
    expect(list.items[11]).toMatchObject({
      number: 12,
      status: 'in_review',
      nextAction: 'review',
      title: '성문 앞',
      beatCount: 4,
      charCount: 5_200,
      lengthStatus: 'within',
      verdict: 'not_checked',
      activeJob: null,
      discarded: false,
    });
    expect(list.items[12]).toMatchObject({ number: 13, nextAction: 'none', title: null });
    expect(list.summary).toMatchObject({
      lockedCount: 11,
      totalEpisodes: 100,
      lockedCharSum: 11 * 5_200,
      writingGate: { open: true },
      overdueForeshadowingCount: 0,
    });
    expect(list.summary).toHaveProperty('storyState');
    expect(list.summary).toHaveProperty('activePlanRevision');

    const second = await getList(projectId, '?page=2');
    expect(second.page).toBe(2);
    expect(second.items.map((item) => item.number)[0]).toBe(51);
  });

  it('AC-201-2 12화 char_count 4,320, 허용 4,500~6,600 → lengthStatus below', async () => {
    const projectId = await seed(20);
    await lockRange(projectId, 1, 11);
    await setEpisode(projectId, 12, 'in_review', { chars: 4_320 });

    const list = await getList(projectId);
    expect(list.items.find((item) => item.number === 12)).toMatchObject({
      charCount: 4_320,
      lengthStatus: 'below',
    });
  });

  it('AC-201-3 게이트 닫힘(② draft), 12화 beats_approved → paused', async () => {
    const projectId = await seed(20, false);
    await lockRange(projectId, 1, 11);
    await setEpisode(projectId, 12, 'beats_approved');

    const list = await getList(projectId);
    expect(list.summary.writingGate.open).toBe(false);
    expect(list.items.find((item) => item.number === 12)?.nextAction).toBe('paused');
    // 목록 조회는 게이트가 닫혀도 된다(02 4.2).
    expect(list.items.find((item) => item.number === 1)?.nextAction).toBe('read');
  });

  it('AC-201-4 41화 discarded + 41화 pending → 기본 1행(pending), includeDiscarded=true면 2행', async () => {
    const projectId = await seed(60);
    await addDiscarded(projectId, 41);

    const rowsOf = (list: ListBody) => list.items.filter((item) => item.number === 41);

    const plain = await getList(projectId, '?page=1');
    expect(plain.totalItems).toBe(60);
    expect(rowsOf(plain).map((item) => item.status)).toEqual(['pending']);

    const withDiscarded = await getList(projectId, '?page=1&includeDiscarded=true');
    expect(withDiscarded.totalItems).toBe(61);
    expect(rowsOf(withDiscarded).map((item) => [item.status, item.nextAction])).toEqual([
      ['pending', 'none'],
      ['discarded', 'read_discarded'],
    ]);
  });

  it('FR-201 filter=locked·unlocked는 확정 여부로 가른다', async () => {
    const projectId = await seed(10);
    await lockRange(projectId, 1, 3);

    const locked = await getList(projectId, '?filter=locked');
    expect(locked.items.map((item) => item.number)).toEqual([1, 2, 3]);
    const unlocked = await getList(projectId, '?filter=unlocked');
    expect(unlocked.items.map((item) => item.number)).toEqual([4, 5, 6, 7, 8, 9, 10]);
    expect(unlocked.focusNumber).toBe(4);
  });

  it('VALIDATION_ERROR 알 수 없는 filter → 400', async () => {
    const projectId = await seed(10);
    const res = await call(episodesGet, `/api/projects/${projectId}/episodes?filter=bad`, {
      projectId,
    });
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
  });
});

describe('E-02 GET …/episodes/{n}(FR-202)', () => {
  it('GWT-202-1 AC-202-1 총 100화에서 101화 → 404 EPISODE_NOT_FOUND', async () => {
    const projectId = await seed(100);
    const res = await getEpisode(projectId, 101);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe('EPISODE_NOT_FOUND');
  });

  it('AC-202-2 12화 in_review, 게이트 닫힘 → lock 없음, disabledReasons.lock.code WRITING_GATE_CLOSED', async () => {
    const projectId = await seed(20, false);
    await lockRange(projectId, 1, 11);
    await setEpisode(projectId, 12, 'in_review');

    const res = await getEpisode(projectId, 12);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      allowedActions: string[];
      disabledReasons: Record<string, { code: string }>;
      writingGate: { open: boolean };
    };
    expect(body.writingGate.open).toBe(false);
    expect(body.allowedActions).not.toContain('lock');
    expect(body.disabledReasons.lock?.code).toBe('WRITING_GATE_CLOSED');
  });

  it('AC-202-3 본문이 있으면 body.segments.length = 현재 비트 수, 회차·비트·개요 필드', async () => {
    const projectId = await seed(20);
    await lockRange(projectId, 1, 11);
    const { episodeId, versionId } = await setEpisode(projectId, 12, 'in_review', { beatCount: 5 });

    const res = await getEpisode(projectId, 12);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      episode: Json;
      beats: { beats: unknown[]; versionNo: number; approvedAt: string | null };
      body: { segments: string[]; versionId: string; charCount: number; verdict: string };
      outline: { found: boolean; text: string | null };
      storyStateReady: boolean;
      allowedActions: string[];
    };
    expect(body.episode).toMatchObject({
      id: episodeId,
      number: 12,
      status: 'in_review',
      title: '성문 앞',
      discarded: false,
      resetReason: null,
    });
    expect(body.beats.beats).toHaveLength(5);
    expect(body.body.segments).toHaveLength(body.beats.beats.length);
    expect(body.body).toMatchObject({ versionId, charCount: 5_200, verdict: 'not_checked' });
    expect(body.outline.found).toBe(true);
    expect(body.outline.text).toContain('성문 앞');
    expect(body.allowedActions).toContain('edit_body');
  });

  it('FR-202 본문 없는 pending 회차 → beats·body null, 개요 없음이면 outline.found false', async () => {
    const projectId = await seed(20);
    const res = await getEpisode(projectId, 1);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      beats: unknown;
      body: unknown;
      outline: { found: boolean };
      storyStateReady: boolean;
      allowedActions: string[];
    };
    expect(body).toMatchObject({ beats: null, body: null, storyStateReady: true });
    expect(body.outline.found).toBe(false);
    expect(body.allowedActions).toContain('generate_beats');
  });

  it('FR-202 폐기 회차는 episodeId로만 연다(번호만으로는 활성 행)', async () => {
    const projectId = await seed(60);
    const discardedId = await addDiscarded(projectId, 41);

    const active = (await (await getEpisode(projectId, 41)).json()) as { episode: Json };
    expect(active.episode).toMatchObject({ status: 'pending', discarded: false });

    const res = await getEpisode(projectId, 41, `?episodeId=${discardedId}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { episode: Json; allowedActions: string[] };
    expect(body.episode).toMatchObject({ id: discardedId, status: 'discarded', discarded: true });
    expect(body.allowedActions).toEqual([]);
  });
});
