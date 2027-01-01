// 두 버전 diff의 서버 쪽(05 FR-370·371·373, D-79). diff 계산은 브라우저가 하므로 서버는 D-06 원문 조회와
// S3 화면의 진입점 문맥(`getDocumentDiffContext`)만 확인한다. 버전은 D-04 서비스 경로로 만든다(14 2.5).
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { documents, documentVersions } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { computeDiff, orderVersions } from '@/lib/diff';
import {
  createDocumentVersionService,
  type DocumentVersionService,
  getDocumentDiffContext,
  loadDocumentSummary,
} from '@/server/domain/document';
import { NotFoundError } from '@/server/errors';

import { installTestAuth, TEST_OWNER_PASSWORD, type TestAuth } from '../../helpers/auth';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

let auth: TestAuth;
let clock: FakeClock;
let ownerId: string;
let service: DocumentVersionService;

const db = () => getDb();

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, createMemoryQueue()) }).then(
    (seeded) => seeded.projectId,
  );

// D-04 편집 저장으로 버전 n개를 만든다. 반환은 versionNo 순 버전 ID.
const saveVersions = async (projectId: string, docType: DocumentType, contents: string[]) => {
  const ids: string[] = [];
  for (const content of contents) {
    const saved = await service.saveContent(ownerId, projectId, docType, { content });
    if (!saved.changed) throw new Error('version not created');
    ids.push(saved.version.id);
  }
  return ids;
};

const docRow = async (projectId: string, type: DocumentType) => {
  const [row] = await db()
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.type, type)));
  if (row === undefined) throw new Error(`no ${type} row`);
  return row;
};

// 승인·stale 서비스(T-207·T-208) 전이라 승인본·stale 상태는 DB 제약을 지키는 UPDATE로 만든다(D-716과 같은 예외).
const forceApproved = async (projectId: string, type: DocumentType, versionId: string) => {
  const [version] = await db()
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.id, versionId));
  if (version === undefined) throw new Error('no version');
  await db()
    .update(documents)
    .set({
      status: 'approved',
      approvedVersionId: version.id,
      approvedContentHash: version.contentHash,
    })
    .where(eq(documents.id, (await docRow(projectId, type)).id));
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  auth = installTestAuth(clock);
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
  service = createDocumentVersionService({
    db: db(),
    clock,
    logger: createMemoryLogger().logger,
    publish: () => Promise.resolve(),
    loadSummary: loadDocumentSummary,
  });
});

afterAll(() => {
  auth.dispose();
});

describe('FR-370 버전 불변(GWT-370-1)', () => {
  it('GWT-370-1 AC-370-1: document_versions 행 UPDATE는 DB 오류다', async () => {
    const projectId = await seed();
    const [v1] = await saveVersions(projectId, 'project_brief', ['## 개요\n\nv1']);
    await expect(
      db()
        .update(documentVersions)
        .set({ content: 'x' })
        .where(eq(documentVersions.id, v1 ?? '')),
    ).rejects.toThrow();
  });
});

describe('FR-371 두 버전 원문 조회와 방향(GWT-371-1)', () => {
  it('GWT-371-1 AC-371-1: ② v5와 v2를 이 순서로 조회해 비교 → 왼쪽 v2, 오른쪽 v5', async () => {
    const projectId = await seed();
    const ids = await saveVersions(
      projectId,
      'worldbuilding',
      [1, 2, 3, 4, 5].map((n) => `## 세계관\n\n판본 ${String(n)}`),
    );
    const v5 = await service.getVersion(ownerId, projectId, 'worldbuilding', ids[4] ?? '');
    const v2 = await service.getVersion(ownerId, projectId, 'worldbuilding', ids[1] ?? '');
    const [left, right] = orderVersions(v5, v2);
    expect([left.versionNo, right.versionNo]).toEqual([2, 5]);
    const result = computeDiff({ kind: 'document', left: left.content, right: right.content });
    expect(result.status === 'ok' && result.kind === 'document' && result.stats.changedLines).toBe(
      1,
    );
  });

  it('GWT-371-1 AC-371-2 DOCUMENT_VERSION_NOT_FOUND: ③ 버전 ID를 ② 비교에 넣어 조회 → 404', async () => {
    const projectId = await seed();
    const [characters] = await saveVersions(projectId, 'characters', ['## 인물']);
    await expect(
      service.getVersion(ownerId, projectId, 'worldbuilding', characters ?? ''),
    ).rejects.toMatchObject({ code: 'DOCUMENT_VERSION_NOT_FOUND' });
  });
});

describe('FR-373 문서 diff 진입점 문맥', () => {
  it('AC-373-1: ③ stale(source ②, ③ basis의 ② = v2, ② 현재 승인 = v4) → 무엇이 바뀌었나 = ② v2 ↔ v4', async () => {
    const projectId = await seed();
    const world = await saveVersions(
      projectId,
      'worldbuilding',
      [1, 2, 3, 4].map((n) => `## 세계관\n\n판본 ${String(n)}`),
    );
    const [characters] = await saveVersions(projectId, 'characters', ['## 인물']);
    await forceApproved(projectId, 'worldbuilding', world[3] ?? '');
    await forceApproved(projectId, 'characters', characters ?? '');
    await db()
      .update(documents)
      .set({
        status: 'stale',
        staleReason: 'upstream_changed',
        staleSourceDocumentType: 'worldbuilding',
        basis: { project_settings_rev: 1, worldbuilding: world[1] },
      })
      .where(eq(documents.id, (await docRow(projectId, 'characters')).id));

    const context = await getDocumentDiffContext(ownerId, projectId, 'characters');
    expect(context.staleDiff).toEqual({
      docType: 'worldbuilding',
      leftVersionId: world[1],
      rightVersionId: world[3],
    });
    // ③ 현재 = 승인본이면 "승인본과 비교"는 없다.
    expect(context.approvedCompare).toBeNull();
    expect(context.currentVersionId).toBe(characters);
  });

  it('FR-373: 승인 뒤 편집해 현재 ≠ 승인본 → 승인본과 비교 = 승인본 ↔ 현재, stale 진입점 없음', async () => {
    const projectId = await seed();
    const [v1] = await saveVersions(projectId, 'project_brief', ['## 개요\n\nv1']);
    await forceApproved(projectId, 'project_brief', v1 ?? '');
    // approved 문서 편집 저장(TD-05) → draft, approved_version_id 유지
    const [v2] = await saveVersions(projectId, 'project_brief', ['## 개요\n\nv2']);

    const context = await getDocumentDiffContext(ownerId, projectId, 'project_brief');
    expect(context.approvedCompare).toEqual({ leftVersionId: v1, rightVersionId: v2 });
    expect(context.staleDiff).toBeNull();
  });

  it('PROJECT_NOT_FOUND: 다른 소유자의 프로젝트는 문맥을 돌려주지 않는다', async () => {
    const projectId = await seed();
    await expect(
      getDocumentDiffContext('01890000-0000-7000-8000-00000000ffff', projectId, 'project_brief'),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
