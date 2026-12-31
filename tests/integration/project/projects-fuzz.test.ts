// NFR-405 퍼징(12 5.4, 14 5.x 입력 검증): P-01~P-06마다 무작위 잘못된 입력 50케이스, 시드 고정.
// 스키마를 통과하지 않는 값만 골라 보내고 500이 아닌 400(경로가 올바른 UUID면 404)만 나오는지 본다.
import * as fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as archivePost } from '@/app/api/projects/[projectId]/archive/route';
import { GET as projectGet, PATCH as projectPatch } from '@/app/api/projects/[projectId]/route';
import { POST as unarchivePost } from '@/app/api/projects/[projectId]/unarchive/route';
import { GET as projectsGet, POST as projectsPost } from '@/app/api/projects/route';
import type { ProjectService } from '@/server/domain/project';
import {
  createProjectBodySchema,
  listProjectsQuerySchema,
  projectParamsSchema,
  updateProjectBodySchema,
} from '@/server/domain/project/schemas';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const FUZZ = { seed: 405, numRuns: 50 } as const;

const globals = globalThis as typeof globalThis & { __nowriteProjectService?: ProjectService };

type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

let auth: TestAuth;
let cookie: string;
let projectId: string;

const send = (
  handler: Handler,
  path: string,
  method: 'GET' | 'POST' | 'PATCH',
  params: Record<string, string>,
  rawBody?: string,
) =>
  handler(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: {
        origin: ORIGIN,
        cookie,
        ...(rawBody === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: rawBody,
    }),
    { params: Promise.resolve(params) },
  );

// 본문: JSON 값(객체 위주) 또는 JSON이 아닐 수도 있는 원문 문자열.
const invalidBody = (schema: { safeParse: (v: unknown) => { success: boolean } }) =>
  fc.oneof(
    fc
      .oneof(
        fc.dictionary(
          fc.constantFrom(
            'title',
            'genreTemplate',
            'keywords',
            'totalEpisodes',
            'charsPerEpisode',
            'lengthTolerance',
            'forbiddenElements',
            'ideaMemo',
            'baseSettingsRev',
            'foo',
          ),
          fc.jsonValue({ maxDepth: 2 }),
        ),
        fc.jsonValue({ maxDepth: 3 }),
      )
      .filter((value) => !schema.safeParse(value).success)
      .map((value) => JSON.stringify(value)),
    fc.string({ maxLength: 200 }).filter((raw) => {
      try {
        return !schema.safeParse(JSON.parse(raw)).success;
      } catch {
        return true;
      }
    }),
  );

const invalidProjectId = fc
  .oneof(
    fc.string({ maxLength: 60 }),
    fc.uuid().map((id) => `${id}x`),
  )
  .filter((id) => !projectParamsSchema.safeParse({ projectId: id }).success);

const expect400 = async (res: Response) => {
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
};

beforeAll(async () => {
  const clock = new FakeClock(Date.UTC(2027, 0, 1));
  auth = installTestAuth(clock);
  const owner = await auth.service.createOwner('fuzzer', TEST_OWNER_PASSWORD);
  cookie = sessionCookieFrom(
    await loginPost(loginRequest({ loginId: 'fuzzer', password: TEST_OWNER_PASSWORD }), routeCtx()),
  );
  ({ projectId } = await seedProject({ ownerId: owner.id }));
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  globals.__nowriteProjectService = createTestProjectService();
});

afterEach(() => {
  delete globals.__nowriteProjectService;
});

describe('NFR-405 퍼징: P-01~P-06 잘못된 입력 50케이스 → 500 0건', () => {
  it('NFR-405 VALIDATION_ERROR: P-01 POST /api/projects 잘못된 본문 → 400', async () => {
    await fc.assert(
      fc.property(invalidBody(createProjectBodySchema), async (raw) => {
        await expect400(await send(projectsPost, '/api/projects', 'POST', {}, raw));
      }),
      FUZZ,
    );
  });

  it('NFR-405 VALIDATION_ERROR: P-02 GET /api/projects 잘못된 쿼리 → 400', async () => {
    const query = fc
      .record(
        {
          archived: fc.string({ maxLength: 10 }),
          limit: fc.oneof(fc.integer().map(String), fc.string({ maxLength: 10 })),
          cursor: fc.oneof(fc.string({ maxLength: 80 }), fc.base64String({ maxLength: 80 })),
          foo: fc.string({ maxLength: 10 }),
        },
        { requiredKeys: [] },
      )
      .filter((q) => {
        // 스키마를 통과하는 쿼리는 커서가 있을 때만 남긴다(디코드 실패도 400이어야 한다).
        const parsed = listProjectsQuerySchema.safeParse(q);
        return !parsed.success || q.cursor !== undefined;
      });
    await fc.assert(
      fc.property(query, async (q) => {
        const search = new URLSearchParams(q).toString();
        const res = await send(projectsGet, `/api/projects?${search}`, 'GET', {});
        expect(res.status, search).toBe(400);
      }),
      FUZZ,
    );
  });

  it('NFR-405 VALIDATION_ERROR: P-03·P-05·P-06 UUID가 아닌 projectId → 400', async () => {
    await fc.assert(
      fc.property(
        invalidProjectId,
        fc.constantFrom(
          [projectGet, 'GET', ''] as const,
          [archivePost, 'POST', '/archive'] as const,
          [unarchivePost, 'POST', '/unarchive'] as const,
        ),
        async (id, [handler, method, suffix]) => {
          const path = `/api/projects/${encodeURIComponent(id)}${suffix}`;
          await expect400(await send(handler, path, method, { projectId: id }));
        },
      ),
      FUZZ,
    );
  });

  it('NFR-405 PROJECT_NOT_FOUND: P-03·P-05·P-06 없는 UUID → 404', async () => {
    await fc.assert(
      fc.property(
        fc.uuid(),
        fc.constantFrom(
          [projectGet, 'GET', ''] as const,
          [archivePost, 'POST', '/archive'] as const,
          [unarchivePost, 'POST', '/unarchive'] as const,
        ),
        async (id, [handler, method, suffix]) => {
          const res = await send(handler, `/api/projects/${id}${suffix}`, method, {
            projectId: id,
          });
          expect(res.status).toBe(404);
        },
      ),
      FUZZ,
    );
  });

  it('NFR-405 VALIDATION_ERROR: P-04 PATCH 잘못된 본문 → 400, 프로젝트 불변', async () => {
    const before: unknown = await (
      await send(projectGet, `/api/projects/${projectId}`, 'GET', { projectId })
    ).json();
    await fc.assert(
      fc.property(invalidBody(updateProjectBodySchema), async (raw) => {
        await expect400(
          await send(projectPatch, `/api/projects/${projectId}`, 'PATCH', { projectId }, raw),
        );
      }),
      FUZZ,
    );
    const after: unknown = await (
      await send(projectGet, `/api/projects/${projectId}`, 'GET', { projectId })
    ).json();
    expect(after).toEqual(before);
  });
});
