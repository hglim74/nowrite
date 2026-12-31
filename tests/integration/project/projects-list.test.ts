// P-02 프로젝트 목록 계약(08 3.2·1.6, 03 FR-104, T-203). 앱은 소유자 1명이라 파일을 나눠
// 파일마다 비운 DB에서 이 소유자의 프로젝트만 센다. 시각은 프로젝트마다 다른 FakeClock이다(14 2.4).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as projectsGet } from '@/app/api/projects/route';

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

  beforeAll(async () => {
    const listOwner = await auth.service.createOwner('lister', TEST_OWNER_PASSWORD);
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
      const { projectId } = await seedProject({
        ownerId: listOwner.id,
        service,
        input: { title: `작품 ${String(i)}` },
      });
      ids.push(projectId);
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
});
