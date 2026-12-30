// 세션 저장 규칙(NFR-402, D-170): 활성 세션 상한 10개, 만료 세션 정리, DB에 토큰·비밀번호 원문 없음.
import { createHash } from 'node:crypto';

import { asc, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { MAX_ACTIVE_SESSIONS } from '@/server/domain/auth';

import {
  installTestAuth,
  TEST_OWNER_PASSWORD,
  TEST_SESSION_TTL_HOURS,
  type TestAuth,
} from '../../helpers/auth';

let auth: TestAuth;
let ipSeq = 0;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

// FakeClock을 1초씩 진행해 created_at 순서를 확정한다.
async function loginTimes(count: number, userAgent = 'vitest'): Promise<string[]> {
  const tokens: string[] = [];
  for (let i = 0; i < count; i++) {
    await auth.clock.advance(1000);
    const { token } = await auth.service.login({
      loginId: 'owner',
      password: TEST_OWNER_PASSWORD,
      ip: `192.0.2.${String(++ipSeq)}`,
      userAgent,
    });
    tokens.push(token);
  }
  return tokens;
}

const sessionHashes = async () =>
  (
    await getDb()
      .select({ tokenHash: sessions.tokenHash })
      .from(sessions)
      .orderBy(asc(sessions.createdAt))
  ).map((row) => row.tokenHash);

beforeEach(async () => {
  await getDb().delete(users);
  auth = installTestAuth();
  await auth.service.createOwner('owner', TEST_OWNER_PASSWORD);
});

afterEach(() => {
  auth.dispose();
});

describe('NFR-402 세션 상한·정리', () => {
  it('NFR-402: 세션 11개째 생성 시 created_at 가장 오래된 세션 삭제', async () => {
    const tokens = await loginTimes(MAX_ACTIVE_SESSIONS);
    expect(await sessionHashes()).toEqual(tokens.map(sha256));

    const [eleventh] = await loginTimes(1);

    const hashes = await sessionHashes();
    expect(hashes).toHaveLength(MAX_ACTIVE_SESSIONS);
    expect(hashes).not.toContain(sha256(tokens[0] ?? ''));
    expect(hashes).toEqual([...tokens.slice(1), eleventh].map((t) => sha256(t ?? '')));
    expect(await auth.service.getSessionUser(tokens[0] ?? null)).toBeNull();
    expect(await auth.service.getSessionUser(tokens[1] ?? null)).not.toBeNull();
  });

  it('NFR-402: 로그인 성공 시 같은 사용자의 만료 세션을 지운다', async () => {
    const [old] = await loginTimes(2);
    await auth.clock.advance(TEST_SESSION_TTL_HOURS * 3_600_000);

    const [fresh] = await loginTimes(1);

    expect(await sessionHashes()).toEqual([sha256(fresh ?? '')]);
    expect(await auth.service.getSessionUser(old ?? null)).toBeNull();
  });

  it('NFR-402: 세션 행에 IP(inet)와 500자로 자른 User-Agent를 저장한다', async () => {
    await loginTimes(1, 'U'.repeat(600));

    const [row] = await getDb().select().from(sessions);
    expect(row?.ip).toBe(`192.0.2.${String(ipSeq)}`);
    expect(row?.userAgent).toHaveLength(500);
    expect(row?.createdAt.getTime()).toBe(auth.clock.now());
    expect(row?.expiresAt.getTime()).toBe(auth.clock.now() + TEST_SESSION_TTL_HOURS * 3_600_000);
  });
});

describe('NFR-402 원문 미저장', () => {
  it('NFR-402: users·sessions 행에 비밀번호·토큰 원문 0건', async () => {
    const tokens = await loginTimes(3);

    // 모든 컬럼을 텍스트로 이어 붙여 원문이 어디에도 없는지 본다.
    const dump = await getDb().execute<{ row: string }>(
      sql`select row_to_json(t)::text as row from ${users} t
          union all select row_to_json(s)::text from ${sessions} s`,
    );
    const text = dump.rows.map((r) => r.row).join('\n');
    expect(dump.rows).toHaveLength(1 + tokens.length);
    for (const secret of [TEST_OWNER_PASSWORD, ...tokens]) {
      expect(text).not.toContain(secret);
    }

    // token_hash = sha256(token) 소문자 hex 64자, 비밀번호는 argon2id 해시만
    expect(await sessionHashes()).toEqual(tokens.map(sha256));
    const [user] = await getDb().select({ passwordHash: users.passwordHash }).from(users);
    expect(user?.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});

describe('NFR-402 비밀번호 재설정', () => {
  it('NFR-402: resetPassword는 해시 갱신과 그 사용자 세션 전부 삭제를 함께 한다', async () => {
    await loginTimes(3);
    const newPassword = 'another-long-password';

    await expect(auth.service.resetPassword('owner', newPassword)).resolves.toEqual({
      deletedSessions: 3,
    });

    expect(await sessionHashes()).toEqual([]);
    await expect(
      auth.service.login({
        loginId: 'owner',
        password: TEST_OWNER_PASSWORD,
        ip: '192.0.2.250',
        userAgent: null,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(
      auth.service.login({
        loginId: 'owner',
        password: newPassword,
        ip: '192.0.2.251',
        userAgent: null,
      }),
    ).resolves.toMatchObject({ user: { loginId: 'owner' } });
  });

  it('NFR-402: 없는 loginId 재설정은 오류이고 기존 해시·세션을 바꾸지 않는다', async () => {
    await loginTimes(1);
    const before = await getDb().select({ passwordHash: users.passwordHash }).from(users);

    await expect(auth.service.resetPassword('ghost', 'another-long-password')).rejects.toThrow(
      'user not found: ghost',
    );

    expect(await getDb().select({ passwordHash: users.passwordHash }).from(users)).toEqual(before);
    expect(await sessionHashes()).toHaveLength(1);
  });
});
