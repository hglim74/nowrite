// 테이블 공통 컬럼·CHECK·기본값 헬퍼(07 1.1, 12.2 스켈레톤, D-411).
// 순환 import를 막으려고 테이블을 import하지 않는다. `users`를 참조하는 `ownerId()`는 auth.ts에 둔다(D-419).
import { type SQL, sql } from 'drizzle-orm';
import { type AnyPgColumn, timestamp } from 'drizzle-orm/pg-core';

// 시각은 모두 timestamptz(07 1.1). 컬럼 이름은 drizzle `casing: 'snake_case'`가 정한다.
export function ts() {
  return timestamp({ withTimezone: true });
}

// created_at timestamptz NOT NULL DEFAULT now()
export function createdAt() {
  return ts().notNull().defaultNow();
}

// 변경 가능한 테이블만 둔다. UPDATE 때 앱이 now()를 넣는다(트리거 미사용, 07 1.1).
export function updatedAt() {
  return ts().notNull().defaultNow();
}

// SHA-256 hex 소문자 64자 CHECK 식(03 FR-125). check(name, sha256Check(t.col))로 쓴다.
export function sha256Check(column: AnyPgColumn): SQL {
  return sql`${column} ~ '^[0-9a-f]{64}$'`;
}

// 빈 배열·객체 기본값(07 1.1 배열·JSON)
export const emptyTextArray = sql`'{}'::text[]`;
export const emptyJsonbObject = sql`'{}'::jsonb`;
export const emptyJsonbArray = sql`'[]'::jsonb`;
