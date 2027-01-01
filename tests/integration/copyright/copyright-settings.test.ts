// C-04·C-05 저작권 기준값 조회·변경 계약(08 3.6, 06 FR-442, D-85, 14 8.1 CF-TX-18, T-305 B).
// 시각은 FakeClock 인스턴스를 전역 슬롯에 넣어 고정한다(14 2.4).
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  GET as settingsGet,
  PATCH as settingsPatch,
} from '@/app/api/projects/[projectId]/copyright-settings/route';
import { getDb } from '@/db/client';
import { copyrightSettingsHistory, documents, projects } from '@/db/schema';
import {
  type CopyrightSettingsService,
  createCopyrightSettingsService,
} from '@/server/domain/copyright';

import {
  createMemoryQueue,
  createTestProjectService,
  type SeededOwner,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const SAMPLE_MISSING = '01900000-0000-7000-8000-00000000abcd';

const globals = globalThis as typeof globalThis & {
  __nowriteCopyrightSettingsService?: CopyrightSettingsService;
};

let clock: FakeClock;
let owner: SeededOwner;
let ownerId: string;

const db = () => getDb();

type Json = Record<string, unknown>;

const request = (projectId: string, method: 'GET' | 'PATCH', body?: unknown) => {
  const headers = new Headers({ origin: ORIGIN, cookie: owner.cookie });
  if (body !== undefined) headers.set('content-type', 'application/json');
  return new Request(`${ORIGIN}/api/projects/${projectId}/copyright-settings`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
};

const ctx = (projectId: string) => ({ params: Promise.resolve({ projectId }) });
const getApi = (projectId: string) => settingsGet(request(projectId, 'GET'), ctx(projectId));
const patchApi = (projectId: string, body: unknown) =>
  settingsPatch(request(projectId, 'PATCH', body), ctx(projectId));

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, createMemoryQueue()) }).then(
    (seeded) => seeded.projectId,
  );

const projectRow = async (projectId: string) => {
  const [row] = await db().select().from(projects).where(eq(projects.id, projectId));
  if (row === undefined) throw new Error('프로젝트 행 없음');
  return row;
};

const historyCount = (projectId: string) =>
  db().$count(copyrightSettingsHistory, eq(copyrightSettingsHistory.projectId, projectId));

const fieldsOf = (body: Json) =>
  ((body.error as Json).details as { fields: { field: string; message: string }[] }).fields;

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 6, 0));
  owner = await seedOwner();
  ownerId = owner.user.id;
});

afterAll(() => {
  owner.auth.dispose();
});

beforeEach(() => {
  globals.__nowriteCopyrightSettingsService = createCopyrightSettingsService({
    db: db(),
    clock,
    defaults: { textWarnChars: 20, textBlockChars: 50 },
  });
});

afterEach(() => {
  delete globals.__nowriteCopyrightSettingsService;
});

describe('C-05 PATCH copyright-settings 검증(FR-442)', () => {
  it.each([
    ['CF-TX-18 AC-442-2', { textWarnChars: 19, textBlockChars: 50 }, 'textWarnChars'],
    ['CF-TX-18', { textWarnChars: 201, textBlockChars: 500 }, 'textWarnChars'],
    ['CF-TX-18 AC-442-1', { textWarnChars: 50, textBlockChars: 50 }, 'textBlockChars'],
    ['AC-442-1', { textWarnChars: 60, textBlockChars: 50 }, 'textBlockChars'],
    ['FR-442', { textWarnChars: 20, textBlockChars: 1001 }, 'textBlockChars'],
    ['FR-442', { textWarnChars: 20.5, textBlockChars: 50 }, 'textWarnChars'],
  ])('%s GWT-442-1 VALIDATION_ERROR: %j → 400, 필드 %s, 값·이력 불변', async (_id, body, field) => {
    const projectId = await seed();
    const res = await patchApi(projectId, body);
    expect(res.status).toBe(400);
    const json = (await res.json()) as Json;
    expect((json.error as Json).code).toBe('VALIDATION_ERROR');
    expect(fieldsOf(json)[0]?.field).toBe(field);
    expect(await projectRow(projectId)).toMatchObject({
      copyrightTextWarnChars: 20,
      copyrightTextBlockChars: 50,
    });
    expect(await historyCount(projectId)).toBe(0);
  });

  it('CF-TX-18 VALIDATION_ERROR: 경고 ≥ 차단 메시지는 06 FR-442 문구, 정의되지 않은 필드 → 400', async () => {
    const projectId = await seed();
    const res = await patchApi(projectId, { textWarnChars: 50, textBlockChars: 50 });
    expect(fieldsOf((await res.json()) as Json)[0]?.message).toBe(
      '차단 기준은 경고 기준보다 큰 1,000자 이하 정수로 입력하세요.',
    );
    const extra = await patchApi(projectId, { textWarnChars: 30, textBlockChars: 80, foo: 1 });
    expect(extra.status).toBe(400);
  });
});

describe('C-05 PATCH copyright-settings 변경(D-85)', () => {
  it('AC-442-3 정상 변경 → 200, 이력 1행, settings_rev·문서 상태 불변', async () => {
    const projectId = await seed();
    const before = await projectRow(projectId);
    const docsBefore = await db()
      .select({ id: documents.id, status: documents.status })
      .from(documents)
      .where(eq(documents.projectId, projectId));
    await clock.advance(60_000);

    const res = await patchApi(projectId, { textWarnChars: 30, textBlockChars: 80 });

    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body).toMatchObject({
      settings: { textWarnChars: 30, textBlockChars: 80 },
      changed: true,
      historyEntry: {
        before: { textWarnChars: 20, textBlockChars: 50 },
        after: { textWarnChars: 30, textBlockChars: 80 },
        changedAt: new Date(clock.now()).toISOString(),
      },
    });
    const after = await projectRow(projectId);
    expect(after).toMatchObject({
      copyrightTextWarnChars: 30,
      copyrightTextBlockChars: 80,
      settingsRev: before.settingsRev,
    });
    expect(await historyCount(projectId)).toBe(1);
    expect(
      await db()
        .select({ id: documents.id, status: documents.status })
        .from(documents)
        .where(eq(documents.projectId, projectId)),
    ).toEqual(docsBefore);
  });

  it('08 1.5 같은 값 저장 → 200, changed false, historyEntry null, 이력 0행', async () => {
    const projectId = await seed();
    const res = await patchApi(projectId, { textWarnChars: 20, textBlockChars: 50 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      settings: { textWarnChars: 20, textBlockChars: 50 },
      historyEntry: null,
      changed: false,
    });
    expect(await historyCount(projectId)).toBe(0);
  });

  it('CF-TX-17 FR-442 최소 간격 W=20·B=21, 최대 W=200·B=1000 저장 → 200', async () => {
    const projectId = await seed();
    expect((await patchApi(projectId, { textWarnChars: 20, textBlockChars: 21 })).status).toBe(200);
    expect((await patchApi(projectId, { textWarnChars: 200, textBlockChars: 1000 })).status).toBe(
      200,
    );
    expect(await historyCount(projectId)).toBe(2);
  });

  it('PROJECT_ARCHIVED: 보관 프로젝트 PATCH → 409, GET은 200', async () => {
    const projectId = await seed();
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const res = await patchApi(projectId, { textWarnChars: 30, textBlockChars: 80 });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: Json }).error.code).toBe('PROJECT_ARCHIVED');
    expect((await getApi(projectId)).status).toBe(200);
  });

  it('PROJECT_NOT_FOUND: 없는 프로젝트 → GET·PATCH 404', async () => {
    const get = await getApi(SAMPLE_MISSING);
    expect(get.status).toBe(404);
    expect(((await get.json()) as { error: Json }).error.code).toBe('PROJECT_NOT_FOUND');
    const patch = await patchApi(SAMPLE_MISSING, { textWarnChars: 30, textBlockChars: 80 });
    expect(patch.status).toBe(404);
  });
});

describe('C-04 GET copyright-settings(FR-442, FR-480 탭 3)', () => {
  it('AC-442-4 신규 프로젝트 → 기본값 20/50, defaults, 이력은 최신 순', async () => {
    const projectId = await seed();
    const fresh = (await (await getApi(projectId)).json()) as Json;
    expect(fresh).toEqual({
      settings: { textWarnChars: 20, textBlockChars: 50 },
      defaults: { textWarnChars: 20, textBlockChars: 50 },
      history: [],
    });

    await clock.advance(1_000);
    await patchApi(projectId, { textWarnChars: 30, textBlockChars: 80 });
    await clock.advance(1_000);
    await patchApi(projectId, { textWarnChars: 25, textBlockChars: 60 });

    const res = await getApi(projectId);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      settings: Json;
      history: { before: Json; after: Json }[];
    };
    expect(body.settings).toEqual({ textWarnChars: 25, textBlockChars: 60 });
    expect(body.history.map((h) => h.after)).toEqual([
      { textWarnChars: 25, textBlockChars: 60 },
      { textWarnChars: 30, textBlockChars: 80 },
    ]);
    expect(body.history[0]?.before).toEqual({ textWarnChars: 30, textBlockChars: 80 });
  });
});
