// 소유자 범위 조회 헬퍼(01 7.7, 12 5.8 NFR-409, D-471~D-472). 모든 조회는 기준 테이블의 owner_id 조건을 거친다.
// 없는 행과 다른 소유자의 행은 구분하지 않고 같은 NotFoundError(404)로 숨긴다(01 7.3).
import { and, eq, type SQL } from 'drizzle-orm';
import type {
  AnyPgColumn,
  PgSelectBuilder,
  PgTable,
  SelectedFields,
  TableLikeHasEmptySelection,
} from 'drizzle-orm/pg-core';

import { type ErrorCodeWithStatus, NotFoundError } from '@/server/errors';

import type { DbOrTx } from './client';

// owner_id 컬럼이 있는 테이블만 받는다. users(자기 자신)·sessions(user_id)는 타입 오류다(07 1.1).
export type OwnedTable = PgTable & { ownerId: AnyPgColumn<{ data: string; notNull: true }> };

// 단건 조회용. 소유 테이블은 모두 uuid 기본 키 `id`를 가진다(07 1.1).
export type OwnedTableWithId = OwnedTable & { id: AnyPgColumn<{ data: string }> };

// `owner_id = :ownerId AND ...conditions`. update·delete·조인 조건에도 쓴다.
export function ownedBy(
  table: OwnedTable,
  ownerId: string,
  ...conditions: (SQL | undefined)[]
): SQL {
  const owner = eq(table.ownerId, ownerId);
  // owner가 항상 있으므로 and()는 undefined를 돌려주지 않는다. `??`는 타입을 좁히려는 것이다.
  return and(owner, ...conditions) ?? owner;
}

// `from()`이 소유자 조건을 붙인 빌더를 돌려준다. where()는 이미 호출된 상태라 타입에서 다시 부를 수 없다.
// 조인할 때는 조인 대상의 조건에도 ownedBy()를 쓴다(D-472).
function scopedFrom<TSelection extends SelectedFields | undefined>(
  builder: PgSelectBuilder<TSelection>,
  ownerId: string,
) {
  return {
    from<TTable extends OwnedTable>(table: TTable, ...conditions: (SQL | undefined)[]) {
      // 테이블은 하위 쿼리가 아니므로 Drizzle의 빈 선택 검사 분기에 걸리지 않는다. 제네릭이라 TS가 풀지 못해 단언한다.
      const source = table as TableLikeHasEmptySelection<TTable> extends true ? never : TTable;
      return builder.from(source).where(ownedBy(table, ownerId, ...conditions));
    },
  };
}

export function scoped(db: DbOrTx, ownerId: string) {
  function select(): ReturnType<typeof scopedFrom<undefined>>;
  function select<TSelection extends SelectedFields>(
    fields: TSelection,
  ): ReturnType<typeof scopedFrom<TSelection>>;
  function select(fields?: SelectedFields) {
    return scopedFrom(fields ? db.select(fields) : db.select(), ownerId);
  }

  function selectDistinct(): ReturnType<typeof scopedFrom<undefined>>;
  function selectDistinct<TSelection extends SelectedFields>(
    fields: TSelection,
  ): ReturnType<typeof scopedFrom<TSelection>>;
  function selectDistinct(fields?: SelectedFields) {
    return scopedFrom(fields ? db.selectDistinct(fields) : db.selectDistinct(), ownerId);
  }

  return {
    select,
    selectDistinct,
    count(table: OwnedTable, ...conditions: (SQL | undefined)[]) {
      return db.$count(table, ownedBy(table, ownerId, ...conditions));
    },
  };
}

// 소유자의 행 하나. 없거나 다른 소유자의 행이면 null.
export async function findOwned<TTable extends OwnedTableWithId>(
  db: DbOrTx,
  ownerId: string,
  table: TTable,
  id: string,
): Promise<TTable['$inferSelect'] | null> {
  const [row] = await scoped(db, ownerId).select().from(table, eq(table.id, id)).limit(1);
  return (row as TTable['$inferSelect'] | undefined) ?? null;
}

// 소유자의 행 하나. 없거나 다른 소유자의 행이면 같은 NotFoundError로 존재 여부를 숨긴다(NFR-409).
export async function getOwnedOrThrow<TTable extends OwnedTableWithId>(
  db: DbOrTx,
  ownerId: string,
  table: TTable,
  id: string,
  notFoundCode: ErrorCodeWithStatus<404>,
): Promise<TTable['$inferSelect']> {
  const row = await findOwned(db, ownerId, table, id);
  if (!row) throw new NotFoundError(notFoundCode);
  return row;
}
