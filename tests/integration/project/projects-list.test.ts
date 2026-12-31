// P-02 프로젝트 목록 계약(08 3.2·1.6, 03 FR-104, T-203). 앱은 소유자 1명이라 파일을 나눠
// 파일마다 비운 DB에서 이 소유자의 프로젝트만 센다. 시각은 프로젝트마다 다른 FakeClock이다(14 2.4).
import { createHash } from 'node:crypto';

import { and, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as archivePost } from '@/app/api/projects/[projectId]/archive/route';
import { PATCH as projectPatch } from '@/app/api/projects/[projectId]/route';
import { GET as projectsGet } from '@/app/api/projects/route';
import { getDb } from '@/db/client';
import { documents, documentVersions } from '@/db/schema';
import { DOCUMENT_TYPES } from '@/db/schema/enums';
import { finishJobRow, markJobRunning } from '@/server/jobs/queue';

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

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

type Json = Record<string, unknown>;

let auth: TestAuth;
let cookie: string;

const listApi = (query = '') =>
  projectsGet(
    new Request(`${ORIGIN}/api/projects${query}`, { headers: { origin: ORIGIN, cookie } }),
    { params: Promise.resolve({}) },
  );

beforeAll(() => {
  auth = installTestAuth(new FakeClock(Date.UTC(2027, 0, 1)));
});

afterAll(() => {
  auth.dispose();
});

describe('P-02 GET /api/projects(FR-104)', () => {
  const ids: string[] = [];
  const filterJobIds: string[] = [];
  let listOwnerId = '';

  beforeAll(async () => {
    const listOwner = await auth.service.createOwner('lister', TEST_OWNER_PASSWORD);
    listOwnerId = listOwner.id;
    cookie = sessionCookieFrom(
      await loginPost(
        loginRequest({ loginId: 'lister', password: TEST_OWNER_PASSWORD }),
        routeCtx(),
      ),
    );
    const base = Date.UTC(2027, 0, 1);
    for (let i = 0; i < 3; i += 1) {
      const service = createTestProjectService(
        new FakeClock(base + i * 60_000),
        createMemoryQueue(),
      );
      const { projectId, inputFilterJobId } = await seedProject({
        ownerId: listOwner.id,
        service,
        input: { title: `작품 ${String(i)}` },
      });
      ids.push(projectId);
      filterJobIds.push(inputFilterJobId);
    }
  });

  it('FR-104: updated_at 내림차순 카드, 카드 항목(승인 0/6·게이트 planning·활성 작업 1)', async () => {
    const res = await listApi();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Json[]; nextCursor: string | null };
    expect(body.items.map((item) => item.id)).toEqual([...ids].reverse());
    expect(body.nextCursor).toBeNull();
    expect(body.items[0]).toEqual({
      id: ids[2],
      title: '작품 2',
      genreTemplate: 'fantasy',
      totalEpisodes: 100,
      lockedCount: 0,
      approvedDocumentCount: 0,
      gateLabel: 'planning',
      activeJobCount: 1,
      updatedAt: new Date(Date.UTC(2027, 0, 1) + 2 * 60_000).toISOString(),
      archivedAt: null,
    });
  });

  it('FR-104 08 1.6: limit 2 → nextCursor로 나머지 1개, 중복·누락 없음', async () => {
    const first = (await (await listApi('?limit=2')).json()) as {
      items: Json[];
      nextCursor: string | null;
    };
    expect(first.items.map((item) => item.id)).toEqual([ids[2], ids[1]]);
    expect(first.nextCursor).not.toBeNull();
    const second = (await (
      await listApi(`?limit=2&cursor=${String(first.nextCursor)}`)
    ).json()) as { items: Json[]; nextCursor: string | null };
    expect(second.items.map((item) => item.id)).toEqual([ids[0]]);
    expect(second.nextCursor).toBeNull();
  });

  it('FR-104: archived=true 탭은 보관 프로젝트만(보관 없음 → 빈 목록)', async () => {
    const body = (await (await listApi('?archived=true')).json()) as { items: Json[] };
    expect(body.items).toEqual([]);
  });

  it('FR-104 VALIDATION_ERROR: 잘못된 커서·limit 0·101·모르는 쿼리 → 400', async () => {
    for (const query of ['?cursor=abc', '?limit=0', '?limit=101', '?foo=1', '?archived=yes']) {
      const res = await listApi(query);
      expect(res.status, query).toBe(400);
    }
  });

  // 문서 승인 서비스(T-208)가 아직 없어 승인 상태는 DB 제약을 지키는 행으로 직접 만든다(D-712).
  it('AC-104-3: 6종 중 4종 approved → 카드 approvedDocumentCount 4, 게이트 planning("기획 중")', async () => {
    const db = getDb();
    const projectId = ids[0] ?? '';
    const rows = await db
      .select()
      .from(documents)
      .where(
        and(
          eq(documents.projectId, projectId),
          inArray(documents.type, DOCUMENT_TYPES.slice(0, 4)),
        ),
      );
    for (const doc of rows) {
      const content = `## ${doc.type}`;
      const contentHash = createHash('sha256').update(content).digest('hex');
      const versionId = uuidv7();
      await db.insert(documentVersions).values({
        id: versionId,
        ownerId: listOwnerId,
        projectId,
        documentId: doc.id,
        documentType: doc.type,
        versionNo: 1,
        content,
        contentHash,
        charCount: content.length,
        createdBy: 'human',
        source: 'human_edit',
      });
      await db
        .update(documents)
        .set({
          status: 'approved',
          currentVersionId: versionId,
          approvedVersionId: versionId,
          approvedContentHash: contentHash,
        })
        .where(eq(documents.id, doc.id));
    }
    const body = (await (await listApi()).json()) as { items: Json[] };
    expect(body.items.find((item) => item.id === projectId)).toMatchObject({
      approvedDocumentCount: 4,
      gateLabel: 'planning',
    });
  });

  it('AC-104-1 FR-108: 진행 중 3개 중 1개 보관 → 진행 중 탭 2개·보관됨 탭 1개, 최근 수정순', async () => {
    const db = getDb();
    const now = new Date(Date.UTC(2027, 0, 1, 1));
    await markJobRunning(db, filterJobIds[1] ?? '', now);
    await finishJobRow(db, filterJobIds[1] ?? '', { status: 'succeeded', now });
    const projectId = ids[1] ?? '';
    const globals = globalThis as typeof globalThis & { __nowriteProjectService?: unknown };
    globals.__nowriteProjectService = createTestProjectService(new FakeClock(now.getTime()));
    const res = await archivePost(
      new Request(`${ORIGIN}/api/projects/${projectId}/archive`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie },
      }),
      { params: Promise.resolve({ projectId }) },
    );
    delete globals.__nowriteProjectService;
    expect(res.status).toBe(200);
    const active = (await (await listApi()).json()) as { items: Json[] };
    expect(active.items.map((item) => item.id)).toEqual([ids[2], ids[0]]);
    const archived = (await (await listApi('?archived=true')).json()) as { items: Json[] };
    expect(archived.items.map((item) => item.id)).toEqual([projectId]);
    expect(archived.items[0]?.archivedAt).not.toBeNull();
  });

  // 문서 본문 편집(D-04)은 T-205 범위다. 여기서는 문서 행까지 바꾸는 P-04(TD-14 포함 트랜잭션)로 갱신 규칙을 확인한다(D-712).
  it('AC-104-2: 가장 오래된 프로젝트 A를 편집 → 진행 중 목록 첫 카드가 A', async () => {
    const projectId = ids[0] ?? '';
    const globals = globalThis as typeof globalThis & { __nowriteProjectService?: unknown };
    globals.__nowriteProjectService = createTestProjectService(
      new FakeClock(Date.UTC(2027, 0, 1, 2)),
    );
    const res = await projectPatch(
      new Request(`${ORIGIN}/api/projects/${projectId}`, {
        method: 'PATCH',
        headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ ideaMemo: 'AC-104-2 편집' }),
      }),
      { params: Promise.resolve({ projectId }) },
    );
    delete globals.__nowriteProjectService;
    expect(res.status).toBe(200);
    const active = (await (await listApi()).json()) as { items: Json[] };
    expect(active.items.map((item) => item.id)).toEqual([ids[0], ids[2]]);
  });
});
