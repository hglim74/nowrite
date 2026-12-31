import 'server-only';

// users·sessions 쿼리(07 5.1·5.2). 첫 인자는 Db 또는 트랜잭션이고, 시각은 앱 Clock 값을 받는다(14 1.1-5).
import { and, count, desc, eq, gt, lte, notInArray } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { sessions, users } from '@/db/schema';

import type { SessionUser } from './types';

// 기존 import 경로를 유지하려고 다시 내보낸다(D-471).
export type { DbOrTx } from '@/db/client';

// 사용자당 활성 세션 상한(D-170). 로그인 성공 시 넘는 세션은 오래된 것부터 지운다.
export const MAX_ACTIVE_SESSIONS = 10;

export type UserRow = typeof users.$inferSelect;

export interface NewUser {
  id: string;
  loginId: string;
  passwordHash: string;
  now: Date;
}

export interface NewSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
  // DB 기본값 대신 앱 시각을 넣어 FakeClock으로 정리 순서를 재현한다.
  now: Date;
}

export async function countUsers(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ value: count() }).from(users);
  return row?.value ?? 0;
}

export async function findUserByLoginId(db: DbOrTx, loginId: string): Promise<UserRow | null> {
  const [row] = await db.select().from(users).where(eq(users.loginId, loginId)).limit(1);
  return row ?? null;
}

export async function insertUser(db: DbOrTx, user: NewUser): Promise<UserRow> {
  const [row] = await db
    .insert(users)
    .values({
      id: user.id,
      loginId: user.loginId,
      passwordHash: user.passwordHash,
      createdAt: user.now,
      updatedAt: user.now,
    })
    .returning();
  if (!row) throw new Error('insertUser returned no row');
  return row;
}

// 갱신한 행 수(0이면 그 사용자가 없다).
export async function updatePasswordHash(
  db: DbOrTx,
  userId: string,
  passwordHash: string,
  now: Date,
): Promise<number> {
  const rows = await db
    .update(users)
    .set({ passwordHash, updatedAt: now })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  return rows.length;
}

export async function touchLastLogin(db: DbOrTx, userId: string, now: Date): Promise<void> {
  await db.update(users).set({ lastLoginAt: now, updatedAt: now }).where(eq(users.id, userId));
}

export async function insertSession(db: DbOrTx, session: NewSession): Promise<void> {
  await db.insert(sessions).values({
    id: session.id,
    userId: session.userId,
    tokenHash: session.tokenHash,
    expiresAt: session.expiresAt,
    ip: session.ip,
    userAgent: session.userAgent,
    createdAt: session.now,
  });
}

// 만료 시각이 지난(`expires_at <= now`) 그 사용자의 세션을 지운다. 지운 행 수를 돌려준다.
export async function deleteExpiredSessions(
  db: DbOrTx,
  userId: string,
  now: Date,
): Promise<number> {
  const rows = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, now)))
    .returning({ id: sessions.id });
  return rows.length;
}

// `created_at DESC, id DESC`로 앞 `keep`개만 남기고 지운다. id는 uuidv7이라 같은 시각이면 나중 행이 앞선다.
export async function deleteSessionsBeyondLimit(
  db: DbOrTx,
  userId: string,
  keep = MAX_ACTIVE_SESSIONS,
): Promise<number> {
  const kept = db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.userId, userId))
    .orderBy(desc(sessions.createdAt), desc(sessions.id))
    .limit(keep);
  const rows = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), notInArray(sessions.id, kept)))
    .returning({ id: sessions.id });
  return rows.length;
}

// 만료되지 않은(`expires_at > now`) 세션만 찾는다.
export async function findActiveSessionByTokenHash(
  db: DbOrTx,
  tokenHash: string,
  now: Date,
): Promise<SessionUser | null> {
  const [row] = await db
    .select({
      sessionId: sessions.id,
      ownerId: users.id,
      loginId: users.loginId,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
    .limit(1);
  return row ?? null;
}

export async function deleteSessionByTokenHash(db: DbOrTx, tokenHash: string): Promise<number> {
  const rows = await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .returning({ id: sessions.id });
  return rows.length;
}

export async function deleteAllSessions(db: DbOrTx, userId: string): Promise<number> {
  const rows = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id });
  return rows.length;
}
