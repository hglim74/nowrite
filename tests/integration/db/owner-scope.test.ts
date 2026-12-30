// 소유자 격리 통합 테스트(T-108①, NFR-409, D-474). 사용자 2명을 시드하고 B의 ownerId로 A의 리소스에 접근하면
// 없는 ID와 똑같은 404로 숨겨지는지 본다. HTTP 경로 전체 검증은 각 API 작업의 계약 테스트가 맡는다(14 5.1).
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { beforeAll, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { documents, episodes, projects, users } from '@/db/schema';
import { findOwned, getOwnedOrThrow, ownedBy, scoped } from '@/db/owner-scope';
import { NotFoundError } from '@/server/errors';
import { type ErrorBody, toErrorResponse } from '@/server/http/errors';

interface OwnerSeed {
  userId: string;
  projectId: string;
  documentId: string;
  episodeId: string;
}

// T-111 팩토리 전이라 파일 로컬 시드를 쓴다(D-475). 앱 계정으로 최소 행만 넣는다.
async function seedOwner(loginId: string, title: string): Promise<OwnerSeed> {
  const db = getDb();
  const seed: OwnerSeed = {
    userId: uuidv7(),
    projectId: uuidv7(),
    documentId: uuidv7(),
    episodeId: uuidv7(),
  };
  await db.insert(users).values({ id: seed.userId, loginId, passwordHash: 'x' });
  await db.insert(projects).values({
    id: seed.projectId,
    ownerId: seed.userId,
    title,
    genreTemplate: 'fantasy',
    keywords: ['키워드'],
    copyrightTextWarnChars: 50,
    copyrightTextBlockChars: 200,
  });
  await db.insert(documents).values({
    id: seed.documentId,
    ownerId: seed.userId,
    projectId: seed.projectId,
    type: 'characters',
  });
  await db.insert(episodes).values({
    id: seed.episodeId,
    ownerId: seed.userId,
    projectId: seed.projectId,
    number: 1,
  });
  return seed;
}

// 헬퍼가 던진 예외를 공통 에러 응답으로 바꾼다. requestId는 비교에서 빼려고 따로 돌려준다.
async function notFoundResponse(
  promise: Promise<unknown>,
): Promise<{ status: number; body: Omit<ErrorBody['error'], 'requestId'> }> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(NotFoundError);
  const response = toErrorResponse(error, uuidv7());
  const { requestId, ...body } = response.body.error;
  expect(requestId).toEqual(expect.any(String));
  return { status: response.status, body };
}

let a: OwnerSeed;
let b: OwnerSeed;

beforeAll(async () => {
  a = await seedOwner('owner-a', 'A 작품');
  b = await seedOwner('owner-b', 'B 작품');
});

const RESOURCES = [
  { name: 'projects', table: projects, id: () => a.projectId, code: 'PROJECT_NOT_FOUND' },
  { name: 'documents', table: documents, id: () => a.documentId, code: 'DOCUMENT_NOT_FOUND' },
  { name: 'episodes', table: episodes, id: () => a.episodeId, code: 'EPISODE_NOT_FOUND' },
] as const;

describe('T-108① NFR-409 사용자 2명 소유자 격리', () => {
  it('NFR-409 A의 ownerId로 A 프로젝트 findOwned → 행 반환(양성 대조)', async () => {
    const row = await findOwned(getDb(), a.userId, projects, a.projectId);
    expect(row).toMatchObject({ id: a.projectId, ownerId: a.userId, title: 'A 작품' });
  });

  it('NFR-409 B의 ownerId로 A 프로젝트 findOwned → null, scoped 목록에는 B 행만', async () => {
    const db = getDb();
    expect(await findOwned(db, b.userId, projects, a.projectId)).toBeNull();

    const rows = await scoped(db, b.userId).select({ id: projects.id }).from(projects);
    expect(rows).toEqual([{ id: b.projectId }]);
    expect(await scoped(db, b.userId).count(projects)).toBe(1);
    // 조건을 더해도 A 행은 나오지 않는다.
    expect(
      await scoped(db, b.userId).select().from(projects, eq(projects.id, a.projectId)),
    ).toEqual([]);
  });

  it.each(RESOURCES)(
    'NFR-409 $code B로 A의 $name 접근 → NotFoundError 404',
    async ({ table, id, code }) => {
      const { status, body } = await notFoundResponse(
        getOwnedOrThrow(getDb(), b.userId, table, id(), code),
      );
      expect(status).toBe(404);
      expect(body.code).toBe(code);
      // 양성 대조: 같은 ID를 A로는 읽을 수 있다.
      await expect(getOwnedOrThrow(getDb(), a.userId, table, id(), code)).resolves.toMatchObject({
        id: id(),
      });
    },
  );

  it.each(RESOURCES)(
    'NFR-409 $code 없는 ID와 타 소유자 $name ID의 응답이 같다(존재 여부 비노출)',
    async ({ table, id, code }) => {
      const db = getDb();
      const foreign = await notFoundResponse(getOwnedOrThrow(db, b.userId, table, id(), code));
      const missing = await notFoundResponse(getOwnedOrThrow(db, b.userId, table, uuidv7(), code));
      expect(foreign).toEqual(missing);
      expect(JSON.stringify(foreign.body)).toBe(JSON.stringify(missing.body));
    },
  );

  it('NFR-409 ownedBy 조건 update → B로는 A 행 0건 갱신, A로는 1건', async () => {
    const db = getDb();
    const foreign = await db
      .update(projects)
      .set({ title: '탈취' })
      .where(ownedBy(projects, b.userId, eq(projects.id, a.projectId)))
      .returning({ id: projects.id });
    expect(foreign).toEqual([]);
    expect(await findOwned(db, a.userId, projects, a.projectId)).toMatchObject({
      title: 'A 작품',
    });

    const own = await db
      .update(projects)
      .set({ title: 'A 작품' })
      .where(ownedBy(projects, a.userId, eq(projects.id, a.projectId)))
      .returning({ id: projects.id });
    expect(own).toEqual([{ id: a.projectId }]);
  });
});
