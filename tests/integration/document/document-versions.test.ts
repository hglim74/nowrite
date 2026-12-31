// D-04~D-07 문서 버전·직접 편집·되돌리기 계약(08 3.3, 03 FR-124~126, 05 FR-370, T-205). 큐는 메모리 QueuePort,
// 시각은 FakeClock을 쓴다(14 2.4). 버전은 D-04·D-07 서비스 경로로 만든다(14 2.5).
import { and, asc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { PUT as contentPut } from '@/app/api/projects/[projectId]/documents/[docType]/content/route';
import { POST as revertPost } from '@/app/api/projects/[projectId]/documents/[docType]/revert/route';
import { GET as versionGet } from '@/app/api/projects/[projectId]/documents/[docType]/versions/[versionId]/route';
import { GET as versionsGet } from '@/app/api/projects/[projectId]/documents/[docType]/versions/route';
import { GET as projectGet } from '@/app/api/projects/[projectId]/route';
import { getDb } from '@/db/client';
import { documents, documentVersions, projects, users } from '@/db/schema';
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import {
  createDocumentVersionService,
  type DocumentVersionService,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';
import type { EventData } from '@/server/events/schemas';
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
import { createMemoryLogger } from '../../helpers/memory-logger';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteJobService?: JobService;
  __nowriteDocumentVersionService?: DocumentVersionService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let otherOwnerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let published: EventData<'entity.updated'>[];

const db = () => getDb();

type Json = Record<string, unknown>;
type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const call = (
  handler: Handler,
  path: string,
  init: { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; params?: Record<string, string> } = {},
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

const base = (projectId: string, docType: DocumentType) =>
  `/api/projects/${projectId}/documents/${docType}`;

const putContent = (projectId: string, docType: DocumentType, body: unknown) =>
  call(contentPut, `${base(projectId, docType)}/content`, {
    method: 'PUT',
    body,
    params: { projectId, docType },
  });

const postRevert = (projectId: string, docType: DocumentType, body: unknown) =>
  call(revertPost, `${base(projectId, docType)}/revert`, {
    method: 'POST',
    body,
    params: { projectId, docType },
  });

const getVersions = (projectId: string, docType: DocumentType, search = '') =>
  call(versionsGet, `${base(projectId, docType)}/versions${search}`, {
    params: { projectId, docType },
  });

const getVersion = (projectId: string, docType: DocumentType, versionId: string) =>
  call(versionGet, `${base(projectId, docType)}/versions/${versionId}`, {
    params: { projectId, docType, versionId },
  });

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

const docRow = async (projectId: string, type: DocumentType) => {
  const [row] = await db()
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.type, type)));
  if (row === undefined) throw new Error(`no ${type} row`);
  return row;
};

const versionsOf = async (projectId: string, type: DocumentType) => {
  const doc = await docRow(projectId, type);
  return db()
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.documentId, doc.id))
    .orderBy(asc(documentVersions.versionNo));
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

// 편집 저장(D-04) 후 응답 본문. 실패하면 테스트를 멈춘다.
const save = async (projectId: string, type: DocumentType, content: string) => {
  const res = await putContent(projectId, type, { content });
  expect(res.status).toBe(200);
  return (await res.json()) as { changed: boolean; version?: { id: string; versionNo: number } };
};

// 승인·검사 서비스(T-207·T-208)가 아직 없어 승인·stale 상태는 DB 제약을 지키는 UPDATE로 만든다(D-712·D-716).
// 현재 버전은 D-04로 만든 버전이다.
const forceApproved = async (projectId: string, type: DocumentType) => {
  const doc = await docRow(projectId, type);
  const [current] = await db()
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.id, doc.currentVersionId ?? ''));
  if (current === undefined) throw new Error('no current version');
  await db()
    .update(documents)
    .set({
      status: 'approved',
      approvedVersionId: current.id,
      approvedContentHash: current.contentHash,
      basis: { project_settings_rev: 1 },
    })
    .where(eq(documents.id, doc.id));
  return current;
};

const createGenerationJob = async (projectId: string, type: DocumentType) => {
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

const finishJob = async (jobId: string) => {
  await markJobRunning(db(), jobId, new Date(clock.now()));
  await finishJobRow(db(), jobId, { status: 'succeeded', now: new Date(clock.now()) });
};

// AI 생성 버전 v1(TD-02 결과). 생성 작업(T-206)이 아직 없어 끝난 작업 행과 버전 행을 직접 넣는다(D-716).
const addAiVersion = async (projectId: string, type: DocumentType, content: string) => {
  const jobId = await createGenerationJob(projectId, type);
  await finishJob(jobId);
  const doc = await docRow(projectId, type);
  const id = uuidv7();
  const { createHash } = await import('node:crypto');
  await db()
    .insert(documentVersions)
    .values({
      id,
      ownerId,
      projectId,
      documentId: doc.id,
      documentType: type,
      versionNo: 1,
      content,
      contentHash: createHash('sha256').update(content, 'utf8').digest('hex'),
      charCount: Array.from(content).length,
      createdBy: 'ai',
      source: 'ai_generate',
      jobId,
      model: 'claude-fake',
    });
  await db().update(documents).set({ currentVersionId: id }).where(eq(documents.id, doc.id));
  return id;
};

const errorOf = async (res: Response) => ((await res.json()) as { error: Json }).error;

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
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
  published = [];
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteJobService = createJobService({
    db: db(),
    queue,
    clock,
    publish: () => Promise.resolve(),
    logger: createMemoryLogger().logger,
  });
  globals.__nowriteDocumentVersionService = createDocumentVersionService({
    db: db(),
    clock,
    logger: createMemoryLogger().logger,
    publish: (_projectId, type, data) => {
      if (type === 'entity.updated') published.push(data as EventData<'entity.updated'>);
      return Promise.resolve();
    },
    loadSummary: loadDocumentSummary,
  });
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteJobService;
  delete globals.__nowriteDocumentVersionService;
});

describe('D-04 PUT …/content(FR-124 직접 편집 저장, TD-05)', () => {
  it('FR-125 TD-05: 빈 문서 첫 저장 → v1(created_by human, source human_edit), 줄바꿈 \\n 정규화, char_count는 줄바꿈 제외, 해시는 정규화 본문 SHA-256', async () => {
    const projectId = await seed();
    const res = await putContent(projectId, 'project_brief', { content: '가나\r\n다\r라' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      changed: boolean;
      document: Json;
      version: { id: string; versionNo: number };
      structureWarnings: unknown[];
    };
    expect(body.changed).toBe(true);
    expect(body.version.versionNo).toBe(1);
    expect(body.document).toMatchObject({
      type: 'project_brief',
      status: 'draft',
      currentVersionNo: 1,
      nextAction: 'submit',
    });
    const [version] = await versionsOf(projectId, 'project_brief');
    const { createHash } = await import('node:crypto');
    expect(version).toMatchObject({
      id: body.version.id,
      content: '가나\n다\n라',
      charCount: 4,
      contentHash: createHash('sha256').update('가나\n다\n라', 'utf8').digest('hex'),
      createdBy: 'human',
      source: 'human_edit',
      instruction: null,
      revertedFromVersionId: null,
      jobId: null,
      model: null,
    });
    expect((await docRow(projectId, 'project_brief')).currentVersionId).toBe(body.version.id);
  });

  it('FR-124 FR-110: 저장 응답에 구조 검사 경고를 싣고 같은 값을 버전의 structure_warnings에 남긴다', async () => {
    const projectId = await seed();
    const res = await putContent(projectId, 'worldbuilding', { content: '# 제목만' });
    const body = (await res.json()) as {
      version: { id: string };
      structureWarnings: { code: string }[];
    };
    expect(body.structureWarnings.length).toBeGreaterThan(0);
    expect(body.structureWarnings.map((w) => w.code)).toContain('section_missing');
    const [version] = await versionsOf(projectId, 'worldbuilding');
    expect(version?.structureWarnings).toEqual(body.structureWarnings);
  });

  it('GWT-124-1 AC-124-1 TD-05: approved ② 편집 저장 → ② draft, 새 버전 created_by human, approved_version_id 불변, 집필 게이트 닫힘, ③~⑥ 상태 불변', async () => {
    const projectId = await seed();
    for (const type of DOCUMENT_TYPES) {
      await save(projectId, type, `## ${type}\n\n승인본`);
      await forceApproved(projectId, type);
    }
    const approvedBefore = (await docRow(projectId, 'worldbuilding')).approvedVersionId;
    published = [];
    const res = await putContent(projectId, 'worldbuilding', { content: '## 세계관\n\n고친 내용' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { changed: boolean; document: Json };
    expect(body.changed).toBe(true);
    expect(body.document).toMatchObject({
      status: 'draft',
      currentVersionNo: 2,
      approvedVersionNo: 1,
    });

    const row = await docRow(projectId, 'worldbuilding');
    expect(row.status).toBe('draft');
    expect(row.approvedVersionId).toBe(approvedBefore);
    expect(row.basis).toEqual({ project_settings_rev: 1 });
    const versions = await versionsOf(projectId, 'worldbuilding');
    expect(versions.map((v) => [v.versionNo, v.createdBy])).toEqual([
      [1, 'human'],
      [2, 'human'],
    ]);
    const statuses = await docStatuses(projectId);
    for (const type of DOCUMENT_TYPES.filter((t) => t !== 'worldbuilding')) {
      expect(statuses[type]).toBe('approved');
    }
    const view = (await (
      await call(projectGet, `/api/projects/${projectId}`, { params: { projectId } })
    ).json()) as { project: { writingGate: { open: boolean; blockingDocuments: Json[] } } };
    expect(view.project.writingGate).toEqual({
      open: false,
      blockingDocuments: [{ type: 'worldbuilding', status: 'draft' }],
    });
    expect(published).toEqual([
      expect.objectContaining({
        entityType: 'document',
        entityId: row.id,
        docType: 'worldbuilding',
        status: 'draft',
        prevStatus: 'approved',
        transition: 'TD-05',
        cause: { kind: 'user' },
      }),
    ]);
  });

  it('GWT-124-2 AC-124-2 D-53: 현재 버전과 같은 내용(줄바꿈만 \\r\\n) 저장 → 200 changed false, 버전 수·상태·이벤트 불변', async () => {
    const projectId = await seed();
    await save(projectId, 'characters', '## 인물\n\n첫 줄');
    await forceApproved(projectId, 'characters');
    published = [];
    const res = await putContent(projectId, 'characters', { content: '## 인물\r\n\r\n첫 줄' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Json;
    expect(body.changed).toBe(false);
    expect(body.version).toBeUndefined();
    expect(body.document).toMatchObject({ type: 'characters', status: 'approved' });
    expect(await versionsOf(projectId, 'characters')).toHaveLength(1);
    expect((await docRow(projectId, 'characters')).status).toBe('approved');
    expect(published).toEqual([]);
  });

  it('GWT-124-3 AC-124-3 JOB_ALREADY_RUNNING: copyright_check(활성 검사 작업) 상태에서 저장 → 409, 버전 증가 0', async () => {
    const projectId = await seed();
    await save(projectId, 'style_guide', '## 문체\n\n초안');
    const doc = await docRow(projectId, 'style_guide');
    const jobId = uuidv7();
    await db().transaction((tx) =>
      createJobRow(tx, {
        id: jobId,
        ownerId,
        projectId,
        now: new Date(clock.now()),
        type: 'copyright_check',
        target: { type: 'document', id: doc.id },
        payload: {
          type: 'copyright_check',
          target: {
            targetType: 'document',
            targetId: doc.id,
            versionId: doc.currentVersionId ?? '',
          },
          settingsSnapshot: {
            textWarnChars: 20,
            textBlockChars: 50,
            properNounMaxSearch: 10,
            searchCacheDays: 7,
            splitChars: 3000,
          },
          pairJobId: null,
        },
      }),
    );
    await db()
      .update(documents)
      .set({ status: 'copyright_check', checkEntry: 'draft' })
      .where(eq(documents.id, doc.id));

    const res = await putContent(projectId, 'style_guide', { content: '## 문체\n\n바꿈' });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('JOB_ALREADY_RUNNING');
    expect(await versionsOf(projectId, 'style_guide')).toHaveLength(1);
    expect((await docRow(projectId, 'style_guide')).status).toBe('copyright_check');
  });

  it('TD-05 JOB_ALREADY_RUNNING: draft 문서에 생성 작업이 queued면 409(G-NOJOB), 작업이 끝나면 저장된다', async () => {
    const projectId = await seed();
    const jobId = await createGenerationJob(projectId, 'arc_structure');
    const blocked = await putContent(projectId, 'arc_structure', { content: '## 구성' });
    expect(blocked.status).toBe(409);
    expect((await errorOf(blocked)).code).toBe('JOB_ALREADY_RUNNING');
    await finishJob(jobId);
    expect((await save(projectId, 'arc_structure', '## 구성')).changed).toBe(true);
  });

  it('TD-05 VERSION_CONFLICT: baseVersionId가 현재 버전과 다르면 409(details currentVersionId·currentVersionNo), 같으면 저장', async () => {
    const projectId = await seed();
    const first = await save(projectId, 'project_brief', '## 개요\n\nv1');
    const second = await save(projectId, 'project_brief', '## 개요\n\nv2');
    const res = await putContent(projectId, 'project_brief', {
      content: '## 개요\n\nv3',
      baseVersionId: first.version?.id,
    });
    expect(res.status).toBe(409);
    const error = await errorOf(res);
    expect(error.code).toBe('VERSION_CONFLICT');
    expect(error.details).toEqual({ currentVersionId: second.version?.id, currentVersionNo: 2 });
    expect(await versionsOf(projectId, 'project_brief')).toHaveLength(2);

    const ok = await putContent(projectId, 'project_brief', {
      content: '## 개요\n\nv3',
      baseVersionId: second.version?.id,
    });
    expect(ok.status).toBe(200);
  });

  it('TD-05 VALIDATION_ERROR: 200,001자 본문 → 400(field content), 200,000자는 저장', async () => {
    const projectId = await seed();
    const tooLong = await putContent(projectId, 'project_brief', { content: '가'.repeat(200_001) });
    expect(tooLong.status).toBe(400);
    const error = await errorOf(tooLong);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect((error.details as { fields: { field: string }[] }).fields[0]?.field).toBe('content');
    expect(await versionsOf(projectId, 'project_brief')).toHaveLength(0);

    expect((await save(projectId, 'project_brief', '가'.repeat(200_000))).changed).toBe(true);
  });

  it('FR-124: 빈 본문 저장은 허용한다(char_count 0 버전, 제출 시 G-NONEMPTY가 막음)', async () => {
    const projectId = await seed();
    await save(projectId, 'characters', '## 인물');
    const body = await save(projectId, 'characters', '');
    expect(body.changed).toBe(true);
    const versions = await versionsOf(projectId, 'characters');
    expect(versions.at(-1)).toMatchObject({ versionNo: 2, content: '', charCount: 0 });
  });

  it('TD-05 07 5.5: stale(upstream_changed) 문서 편집 → draft, stale_reason·stale_source는 유지', async () => {
    const projectId = await seed();
    await save(projectId, 'characters', '## 인물\n\nv1');
    const current = await forceApproved(projectId, 'characters');
    await db()
      .update(documents)
      .set({
        status: 'stale',
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'worldbuilding',
      })
      .where(eq(documents.id, current.documentId));
    await save(projectId, 'characters', '## 인물\n\nv2');
    const row = await docRow(projectId, 'characters');
    expect(row).toMatchObject({
      status: 'draft',
      staleReason: 'upstream_changed',
      staleSourceDocumentType: 'worldbuilding',
      approvedVersionId: current.id,
    });
  });

  it('AC-104-2 D-712: 편집 저장은 프로젝트 updated_at을 저장 시각으로 갱신한다', async () => {
    const projectId = await seed();
    await clock.advance(60_000);
    await save(projectId, 'project_brief', '## 개요');
    const [row] = await db().select().from(projects).where(eq(projects.id, projectId));
    expect(row?.updatedAt.getTime()).toBe(clock.now());
  });

  it('AC-108-3 PROJECT_ARCHIVED: 보관 프로젝트의 편집 저장 409, 버전 증가 0', async () => {
    const projectId = await seed();
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const res = await putContent(projectId, 'project_brief', { content: '## 개요' });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('PROJECT_ARCHIVED');
    expect(await versionsOf(projectId, 'project_brief')).toHaveLength(0);
  });

  it('PROJECT_NOT_FOUND: 없는 프로젝트·다른 소유자 프로젝트 → 404', async () => {
    const missing = await putContent(uuidv7(), 'project_brief', { content: 'x' });
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('PROJECT_NOT_FOUND');

    const other = await seedProject({
      ownerId: otherOwnerId,
      service: createTestProjectService(clock, queue),
    });
    const foreign = await putContent(other.projectId, 'project_brief', { content: 'x' });
    expect(foreign.status).toBe(404);
  });

  it('VALIDATION_ERROR: 잘못된 docType·정의되지 않은 필드 → 400', async () => {
    const projectId = await seed();
    const badType = await call(contentPut, `/api/projects/${projectId}/documents/nope/content`, {
      method: 'PUT',
      body: { content: 'x' },
      params: { projectId, docType: 'nope' },
    });
    expect(badType.status).toBe(400);
    const extra = await putContent(projectId, 'project_brief', { content: 'x', foo: 1 });
    expect(extra.status).toBe(400);
  });
});

describe('D-07 POST …/revert(FR-126 되돌리기, TD-05 reverted)', () => {
  it('GWT-126-1 AC-126-1 TD-05: v5(current)에서 v2로 되돌리기 → v6(revertedFromVersionId v2, content v2), 상태 draft', async () => {
    const projectId = await seed();
    const ids: string[] = [];
    for (let n = 1; n <= 5; n += 1) {
      const body = await save(projectId, 'episode_outline', `## 회차\n\nv${String(n)}`);
      ids.push(body.version?.id ?? '');
    }
    await forceApproved(projectId, 'episode_outline');
    const res = await postRevert(projectId, 'episode_outline', { versionId: ids[1] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      changed: boolean;
      version: { versionNo: number };
      document: Json;
    };
    expect(body.changed).toBe(true);
    expect(body.version.versionNo).toBe(6);
    expect(body.document).toMatchObject({ status: 'draft', currentVersionNo: 6 });
    const v6 = (await versionsOf(projectId, 'episode_outline')).at(-1);
    expect(v6).toMatchObject({
      versionNo: 6,
      source: 'revert',
      revertedFromVersionId: ids[1],
      content: '## 회차\n\nv2',
      createdBy: 'human',
    });
    expect((await docRow(projectId, 'episode_outline')).status).toBe('draft');
    expect(published.at(-1)).toMatchObject({ transition: 'TD-05', prevStatus: 'approved' });
  });

  it('AC-125-1 D-54: AI 생성 v1 → 직접 편집 v2 → v1로 되돌리기 v3 → versionNo 1·2·3, createdBy ai·human·ai(원본 복사)', async () => {
    const projectId = await seed();
    const v1 = await addAiVersion(projectId, 'worldbuilding', '## 세계관\n\nAI 초안');
    await save(projectId, 'worldbuilding', '## 세계관\n\n사람 편집');
    const res = await postRevert(projectId, 'worldbuilding', { versionId: v1 });
    expect(res.status).toBe(200);
    const versions = await versionsOf(projectId, 'worldbuilding');
    expect(versions.map((v) => [v.versionNo, v.createdBy, v.source])).toEqual([
      [1, 'ai', 'ai_generate'],
      [2, 'human', 'human_edit'],
      [3, 'ai', 'revert'],
    ]);
    // 되돌리기 버전은 작업·모델이 없다(AI 버전만, 03 FR-125).
    expect(versions[2]).toMatchObject({ jobId: null, model: null, revertedFromVersionId: v1 });
  });

  it('FR-126 D-53: 현재 버전과 같은 내용의 버전으로 되돌리기 → 200 changed false, 버전 수 불변', async () => {
    const projectId = await seed();
    const v1 = await save(projectId, 'project_brief', '## 개요\n\n같음');
    await save(projectId, 'project_brief', '## 개요\n\n다름');
    await save(projectId, 'project_brief', '## 개요\n\n같음');
    const res = await postRevert(projectId, 'project_brief', { versionId: v1.version?.id });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Json).changed).toBe(false);
    expect(await versionsOf(projectId, 'project_brief')).toHaveLength(3);
  });

  it('GWT-126-2 AC-126-2 DOCUMENT_VERSION_NOT_FOUND: 다른 문서·없는 버전 ID로 요청 → 404, 버전 증가 0', async () => {
    const projectId = await seed();
    const other = await save(projectId, 'worldbuilding', '## 세계관');
    await save(projectId, 'project_brief', '## 개요');
    for (const versionId of [other.version?.id, uuidv7()]) {
      const res = await postRevert(projectId, 'project_brief', { versionId });
      expect(res.status).toBe(404);
      expect((await errorOf(res)).code).toBe('DOCUMENT_VERSION_NOT_FOUND');
    }
    expect(await versionsOf(projectId, 'project_brief')).toHaveLength(1);
  });

  it('08 3.3 D-07 가드 순서: 보관 프로젝트에서 없는 버전 → 404 DOCUMENT_VERSION_NOT_FOUND, 있는 버전 → 409 PROJECT_ARCHIVED', async () => {
    const projectId = await seed();
    const v1 = await save(projectId, 'project_brief', '## 개요\n\nv1');
    await save(projectId, 'project_brief', '## 개요\n\nv2');
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const missing = await postRevert(projectId, 'project_brief', { versionId: uuidv7() });
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('DOCUMENT_VERSION_NOT_FOUND');
    const archived = await postRevert(projectId, 'project_brief', { versionId: v1.version?.id });
    expect(archived.status).toBe(409);
    expect((await errorOf(archived)).code).toBe('PROJECT_ARCHIVED');
  });

  it('TD-05 VERSION_CONFLICT·JOB_ALREADY_RUNNING: 되돌리기도 baseVersionId 불일치 409, 활성 작업 409', async () => {
    const projectId = await seed();
    const v1 = await save(projectId, 'characters', '## 인물\n\nv1');
    await save(projectId, 'characters', '## 인물\n\nv2');
    const conflict = await postRevert(projectId, 'characters', {
      versionId: v1.version?.id,
      baseVersionId: v1.version?.id,
    });
    expect(conflict.status).toBe(409);
    expect((await errorOf(conflict)).code).toBe('VERSION_CONFLICT');

    await createGenerationJob(projectId, 'characters');
    const running = await postRevert(projectId, 'characters', { versionId: v1.version?.id });
    expect(running.status).toBe(409);
    expect((await errorOf(running)).code).toBe('JOB_ALREADY_RUNNING');
    expect(await versionsOf(projectId, 'characters')).toHaveLength(2);
  });
});

describe('D-05·D-06 버전 목록·원문(FR-126, FR-370)', () => {
  it('FR-126 FR-370: versionNo 내림차순 커서 페이지, isApproved는 approved_version_id, verdict는 보고서 없으면 null', async () => {
    const projectId = await seed();
    for (let n = 1; n <= 3; n += 1)
      await save(projectId, 'project_brief', `## 개요\n\nv${String(n)}`);
    const approved = await forceApproved(projectId, 'project_brief');

    const first = await getVersions(projectId, 'project_brief', '?limit=2');
    expect(first.status).toBe(200);
    const page1 = (await first.json()) as {
      items: Json[];
      nextCursor: string | null;
    };
    expect(page1.items.map((item) => item.versionNo)).toEqual([3, 2]);
    expect(page1.items[0]).toEqual({
      id: approved.id,
      versionNo: 3,
      createdBy: 'human',
      source: 'human_edit',
      charCount: approved.charCount,
      contentHash: approved.contentHash,
      verdict: null,
      isApproved: true,
      instruction: null,
      createdAt: approved.createdAt.toISOString(),
    });
    expect(page1.items[1]?.isApproved).toBe(false);
    expect(page1.nextCursor).not.toBeNull();

    const second = await getVersions(
      projectId,
      'project_brief',
      `?limit=2&cursor=${page1.nextCursor ?? ''}`,
    );
    const page2 = (await second.json()) as { items: Json[]; nextCursor: string | null };
    expect(page2.items.map((item) => item.versionNo)).toEqual([1]);
    expect(page2.nextCursor).toBeNull();
  });

  it('D-111 VALIDATION_ERROR: 변조 커서·limit 101 → 400', async () => {
    const projectId = await seed();
    for (const search of [
      '?cursor=%%%',
      `?cursor=${Buffer.from('[0]').toString('base64url')}`,
      '?limit=101',
    ]) {
      const res = await getVersions(projectId, 'project_brief', search);
      expect(res.status).toBe(400);
      expect((await errorOf(res)).code).toBe('VALIDATION_ERROR');
    }
  });

  it('D-05: 버전이 없으면 빈 목록, 보관 프로젝트도 조회된다, 없는 프로젝트는 404', async () => {
    const projectId = await seed();
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const res = await getVersions(projectId, 'style_guide');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], nextCursor: null });
    const missing = await getVersions(uuidv7(), 'style_guide');
    expect(missing.status).toBe(404);
    expect((await errorOf(missing)).code).toBe('PROJECT_NOT_FOUND');
  });

  it('D-06 FR-371: 버전 원문 DocumentVersion 형태로 반환', async () => {
    const projectId = await seed();
    const saved = await save(projectId, 'project_brief', '## 개요\n\n원문');
    const res = await getVersion(projectId, 'project_brief', saved.version?.id ?? '');
    expect(res.status).toBe(200);
    const { version } = (await res.json()) as { version: Json };
    expect(Object.keys(version).sort()).toEqual(
      [
        'id',
        'versionNo',
        'content',
        'contentHash',
        'charCount',
        'createdBy',
        'source',
        'revertedFromVersionId',
        'basisSnapshot',
        'inputFilterResult',
        'jobId',
        'createdAt',
      ].sort(),
    );
    expect(version).toMatchObject({
      versionNo: 1,
      content: '## 개요\n\n원문',
      source: 'human_edit',
    });
  });

  it('AC-371-2 DOCUMENT_VERSION_NOT_FOUND: 다른 문서·다른 프로젝트 버전 ID → 404', async () => {
    const projectId = await seed();
    const otherProjectId = await seed();
    const otherDoc = await save(projectId, 'worldbuilding', '## 세계관');
    const otherProject = await save(otherProjectId, 'project_brief', '## 개요');
    for (const versionId of [otherDoc.version?.id ?? '', otherProject.version?.id ?? '']) {
      const res = await getVersion(projectId, 'project_brief', versionId);
      expect(res.status).toBe(404);
      expect((await errorOf(res)).code).toBe('DOCUMENT_VERSION_NOT_FOUND');
    }
  });
});

describe('FR-370 append-only(AC-125-2·AC-370-1)', () => {
  it('AC-125-2 AC-370-1: document_versions 리포지토리에 update·delete 함수가 없다', async () => {
    const repository = await import('@/server/domain/document/version-repository');
    expect(Object.keys(repository).filter((name) => /update|delete|remove/i.test(name))).toEqual(
      [],
    );
  });

  it('AC-370-1 07 9.1: 편집·되돌리기 뒤에도 기존 버전 행은 그대로이고 DB 트리거가 UPDATE를 막는다', async () => {
    const projectId = await seed();
    const v1 = await save(projectId, 'project_brief', '## 개요\n\nv1');
    const [before] = await db()
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, v1.version?.id ?? ''));
    await save(projectId, 'project_brief', '## 개요\n\nv2');
    await postRevert(projectId, 'project_brief', { versionId: v1.version?.id });
    const [after] = await db()
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.id, v1.version?.id ?? ''));
    expect(after).toEqual(before);
    await expect(
      db()
        .update(documentVersions)
        .set({ content: 'x' })
        .where(eq(documentVersions.id, v1.version?.id ?? '')),
    ).rejects.toThrow();
  });
});
