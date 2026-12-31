import { eq, getTableColumns } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';

import type { Db } from '@/db/client';
import { findOwned, getOwnedOrThrow, ownedBy, scoped } from '@/db/owner-scope';
import * as schema from '@/db/schema';
import { documents, episodes, projects, sessions, users } from '@/db/schema';
import { NotFoundError } from '@/server/errors';

// 헬퍼가 만드는 SQL을 DB 없이 본다(NFR-409). 실제 DB에서 타 소유자 행이 안 보이는지는 tests/integration/db/에서 확인한다(D-474).
// pg.Pool 대신 query()만 흉내 내는 가짜 클라이언트를 넣어 실행 경로의 SQL·파라미터를 기록한다(no-io).
const OWNER_A = '0190a000-0000-7000-8000-00000000000a';
const PROJECT_ID = '0190a000-0000-7000-8000-000000000001';

interface CapturedQuery {
  text: string;
  params: unknown[];
}

// 행은 select 경로면 rowMode 'array' 배열, count 경로면 { count } 객체다.
function createFakeDb(rows: unknown[] = []) {
  const queries: CapturedQuery[] = [];
  const client = {
    query(config: string | { text: string }, params: unknown[] = []) {
      queries.push({ text: typeof config === 'string' ? config : config.text, params });
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
  // drizzle은 pg.Pool 클라이언트 타입을 기대하지만 헬퍼 실행 경로는 query()만 부른다.
  const db: Db = drizzle({ client: client as unknown as Pool, schema, casing: 'snake_case' });
  return { db, queries };
}

// rowMode 'array' 응답 한 줄. 선택한 컬럼 순서대로 값을 채운다.
function projectRow(values: Record<string, unknown>): unknown[] {
  return Object.keys(getTableColumns(projects)).map((key) => values[key] ?? null);
}

describe('NFR-409 T-108① 소유자 범위 헬퍼 SQL', () => {
  it('NFR-409 ownedBy는 owner_id = $n 조건과 추가 조건을 and로 묶는다', () => {
    const { db } = createFakeDb();
    const query = db
      .select()
      .from(projects)
      .where(ownedBy(projects, OWNER_A, eq(projects.id, PROJECT_ID)))
      .toSQL();

    expect(query.sql).toContain('where ("projects"."owner_id" = $1 and "projects"."id" = $2)');
    expect(query.params).toEqual([OWNER_A, PROJECT_ID]);
  });

  it('NFR-409 ownedBy는 undefined 조건을 무시하고 owner_id 조건만 남긴다', () => {
    const { db } = createFakeDb();
    const query = db
      .select()
      .from(documents)
      .where(ownedBy(documents, OWNER_A, undefined))
      .toSQL();

    expect(query.sql).toContain('where "documents"."owner_id" = $1');
    expect(query.params).toEqual([OWNER_A]);
  });

  it('NFR-409 scoped().select().from()은 owner_id 조건을 붙이고 orderBy·limit을 이어 쓸 수 있다', () => {
    const { db } = createFakeDb();
    const query = scoped(db, OWNER_A)
      .select()
      .from(projects)
      .orderBy(projects.createdAt)
      .limit(10)
      .toSQL();

    expect(query.sql).toMatch(
      /^select .+ from "projects" where "projects"\."owner_id" = \$1 order by "projects"\."created_at" limit \$2$/,
    );
    expect(query.params).toEqual([OWNER_A, 10]);
  });

  it('NFR-409 scoped().select(fields).from(table, ...conditions)은 추가 조건을 owner_id 조건과 함께 건다', () => {
    const { db } = createFakeDb();
    const query = scoped(db, OWNER_A)
      .select({ id: episodes.id })
      .from(episodes, eq(episodes.projectId, PROJECT_ID))
      .toSQL();

    expect(query.sql).toBe(
      'select "id" from "episodes" where ("episodes"."owner_id" = $1 and "episodes"."project_id" = $2)',
    );
    expect(query.params).toEqual([OWNER_A, PROJECT_ID]);
  });

  it('NFR-409 scoped().selectDistinct()도 owner_id 조건을 붙인다', () => {
    const { db } = createFakeDb();
    const all = scoped(db, OWNER_A).selectDistinct().from(documents).toSQL();
    const picked = scoped(db, OWNER_A)
      .selectDistinct({ projectId: documents.projectId })
      .from(documents)
      .toSQL();

    expect(all.sql).toMatch(
      /^select distinct .+ from "documents" where "documents"\."owner_id" = \$1$/,
    );
    expect(all.params).toEqual([OWNER_A]);
    expect(picked.sql).toBe(
      'select distinct "project_id" from "documents" where "documents"."owner_id" = $1',
    );
    expect(picked.params).toEqual([OWNER_A]);
  });

  it('NFR-409 scoped().count()는 owner_id 조건으로 센다', async () => {
    const { db, queries } = createFakeDb([{ count: '3' }]);

    const count = await scoped(db, OWNER_A).count(projects, eq(projects.title, '제목'));

    expect(count).toBe(3);
    expect(queries).toEqual([
      {
        text: 'select count(*) as count from "projects" where ("projects"."owner_id" = $1 and "projects"."title" = $2);',
        params: [OWNER_A, '제목'],
      },
    ]);
  });

  it('NFR-409 findOwned는 owner_id와 id 조건으로 1건만 조회하고 행을 돌려준다', async () => {
    const { db, queries } = createFakeDb([
      projectRow({ id: PROJECT_ID, ownerId: OWNER_A, title: '제목' }),
    ]);

    const row = await findOwned(db, OWNER_A, projects, PROJECT_ID);

    expect(row).toMatchObject({ id: PROJECT_ID, ownerId: OWNER_A, title: '제목' });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.text).toMatch(
      /from "projects" where \("projects"\."owner_id" = \$1 and "projects"\."id" = \$2\) limit \$3$/,
    );
    expect(queries[0]?.params).toEqual([OWNER_A, PROJECT_ID, 1]);
  });

  it('NFR-409 findOwned는 행이 없으면(없거나 다른 소유자) null을 돌려준다', async () => {
    const { db } = createFakeDb([]);

    await expect(findOwned(db, OWNER_A, projects, PROJECT_ID)).resolves.toBeNull();
  });

  it('PROJECT_NOT_FOUND NFR-409 getOwnedOrThrow는 행이 없으면 지정한 404 코드의 NotFoundError를 던진다', async () => {
    const { db, queries } = createFakeDb([]);

    const error: unknown = await getOwnedOrThrow(
      db,
      OWNER_A,
      projects,
      PROJECT_ID,
      'PROJECT_NOT_FOUND',
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ code: 'PROJECT_NOT_FOUND', status: 404 });
    expect(queries[0]?.params).toEqual([OWNER_A, PROJECT_ID, 1]);
  });

  it('NFR-409 getOwnedOrThrow는 소유자의 행이 있으면 그대로 돌려준다', async () => {
    const { db } = createFakeDb([projectRow({ id: PROJECT_ID, ownerId: OWNER_A, title: '제목' })]);

    await expect(
      getOwnedOrThrow(db, OWNER_A, projects, PROJECT_ID, 'PROJECT_NOT_FOUND'),
    ).resolves.toMatchObject({ id: PROJECT_ID, ownerId: OWNER_A });
  });

  it('NFR-409 owner_id가 없는 users·sessions는 타입에서 거부한다(07 1.1)', () => {
    const { db } = createFakeDb();
    // 타입 검사만 본다. 호출 결과는 쓰지 않는다(pnpm typecheck가 @ts-expect-error를 확인한다).
    const assertTypes = () => {
      // @ts-expect-error users에는 owner_id가 없다
      scoped(db, OWNER_A).select().from(users);
      // @ts-expect-error sessions에는 owner_id가 없다
      scoped(db, OWNER_A).count(sessions);
      // @ts-expect-error sessions에는 owner_id가 없다
      ownedBy(sessions, OWNER_A);
      // @ts-expect-error users에는 owner_id가 없다
      void findOwned(db, OWNER_A, users, PROJECT_ID);
      // @ts-expect-error 404가 아닌 코드는 받지 않는다
      void getOwnedOrThrow(db, OWNER_A, projects, PROJECT_ID, 'COPYRIGHT_BLOCKED');
    };
    expect(typeof assertTypes).toBe('function');
  });
});
