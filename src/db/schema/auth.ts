// 계정·세션 테이블(07 5.1·5.2, 파일 위치 12.1). 둘 다 운영 행이다(07 1.3).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  inet,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { createdAt, sha256Check, ts, updatedAt } from './columns';

// 07 5.1. MVP는 1행이다(앱 규칙, DB 제약 아님 — D-19).
export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey(),
    loginId: text().notNull(),
    passwordHash: text().notNull(),
    lastLoginAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_login_id_uq').on(t.loginId),
    check(
      'users_login_id_ck',
      sql`char_length(${t.loginId}) BETWEEN 3 AND 50 AND ${t.loginId} ~ '^[a-z0-9_.-]+$'`,
    ),
  ],
);

// owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT(07 1.1, NFR-901).
// `users`를 참조하므로 columns.ts가 아닌 여기에 둔다(D-419).
export function ownerId() {
  return uuid()
    .notNull()
    .references((): AnyPgColumn => users.id, { onDelete: 'restrict' });
}

// 07 5.2. owner_id 대신 user_id를 쓰고, 계정 삭제 시 함께 지운다(07 1.4 CASCADE 2곳 중 하나).
export const sessions = pgTable(
  'sessions',
  {
    id: uuid().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text().notNull(),
    expiresAt: ts().notNull(),
    ip: inet(),
    userAgent: text(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    index('sessions_expires_at_idx').on(t.expiresAt),
    check('sessions_token_hash_ck', sha256Check(t.tokenHash)),
    check('sessions_user_agent_len_ck', sql`char_length(${t.userAgent}) <= 500`),
  ],
);
