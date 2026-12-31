import { describe, expect, it, vi } from 'vitest';

import type { Db } from '@/db/client';
import { SESSION_COOKIE_NAME } from '@/server/domain/auth';
import type { LoginLimiter } from '@/server/domain/auth/login-limiter';
import type { NewSession, UserRow } from '@/server/domain/auth/repository';
import {
  type AuthRepository,
  createAuthService,
  type LoginInput,
  type PasswordHasher,
  USER_AGENT_MAX_LENGTH,
} from '@/server/domain/auth/service';
import { generateSessionToken, hashSessionToken } from '@/server/domain/auth/token';
import type { SessionUser } from '@/server/domain/auth/types';
import { RateLimitError, UnauthenticatedError } from '@/server/errors';

import { FakeClock } from '../../../../helpers/fake-clock';
import { createMemoryLogger } from '../../../../helpers/memory-logger';

const PASSWORD = 'correct horse battery';
const TTL_HOURS = 168;

// 메모리 리포지토리. DB 경로는 통합 테스트(T-106 Step 10)가 검증한다.
const fakeRepo = () => {
  const users: UserRow[] = [];
  const sessions: NewSession[] = [];
  const calls: string[] = [];
  const repo: AuthRepository = {
    countUsers: () => Promise.resolve(users.length),
    findUserByLoginId: (_db, loginId) =>
      Promise.resolve(users.find((u) => u.loginId === loginId) ?? null),
    insertUser: (_db, { id, loginId, passwordHash, now }) => {
      const row: UserRow = {
        id,
        loginId,
        passwordHash,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      };
      users.push(row);
      return Promise.resolve(row);
    },
    updatePasswordHash: (_db, userId, passwordHash) => {
      const user = users.find((u) => u.id === userId);
      if (user) user.passwordHash = passwordHash;
      return Promise.resolve(user ? 1 : 0);
    },
    touchLastLogin: (_db, userId, now) => {
      calls.push('touchLastLogin');
      const user = users.find((u) => u.id === userId);
      if (user) user.lastLoginAt = now;
      return Promise.resolve();
    },
    insertSession: (_db, session) => {
      calls.push('insertSession');
      sessions.push(session);
      return Promise.resolve();
    },
    deleteExpiredSessions: () => {
      calls.push('deleteExpiredSessions');
      return Promise.resolve(0);
    },
    deleteSessionsBeyondLimit: () => {
      calls.push('deleteSessionsBeyondLimit');
      return Promise.resolve(0);
    },
    findActiveSessionByTokenHash: (_db, tokenHash, now) => {
      const s = sessions.find((x) => x.tokenHash === tokenHash && x.expiresAt > now);
      const user = s && users.find((u) => u.id === s.userId);
      const found: SessionUser | null =
        s && user
          ? { sessionId: s.id, ownerId: user.id, loginId: user.loginId, expiresAt: s.expiresAt }
          : null;
      return Promise.resolve(found);
    },
    deleteSessionByTokenHash: (_db, tokenHash) => {
      const before = sessions.length;
      sessions.splice(0, sessions.length, ...sessions.filter((s) => s.tokenHash !== tokenHash));
      return Promise.resolve(before - sessions.length);
    },
    deleteAllSessions: (_db, userId) => {
      const before = sessions.length;
      sessions.splice(0, sessions.length, ...sessions.filter((s) => s.userId !== userId));
      return Promise.resolve(before - sessions.length);
    },
  };
  return { repo, users, sessions, calls };
};

// argon2 대신 쓰는 빠른 가짜 해시. 호출 여부를 스파이로 확인한다.
const fakeHasher = () =>
  ({
    hash: vi.fn((plain: string) => Promise.resolve(`hashed:${plain}`)),
    verify: vi.fn((passwordHash: string, plain: string) =>
      Promise.resolve(passwordHash === `hashed:${plain}`),
    ),
  }) satisfies PasswordHasher;

const fakeLimiter = (locked = false) => {
  let count = 0;
  return {
    check: vi.fn<LoginLimiter['check']>(() =>
      Promise.resolve(locked ? { locked: true, retryAfterSec: 321 } : { locked: false }),
    ),
    recordFailure: vi.fn<LoginLimiter['recordFailure']>(() => {
      count += 1;
      return Promise.resolve({ count, lockedNow: count === 5, retryAfterSec: 900 });
    }),
  } satisfies LoginLimiter;
};

const setup = ({ locked = false, secureCookie = false } = {}) => {
  const store = fakeRepo();
  const hasher = fakeHasher();
  const limiter = fakeLimiter(locked);
  const clock = new FakeClock();
  const memory = createMemoryLogger();
  // 트랜잭션은 콜백을 그대로 실행한다. 가짜 리포지토리는 db 인자를 쓰지 않는다.
  const transaction = vi.fn((fn: (tx: unknown) => Promise<unknown>) => fn({}));
  const db = { transaction } as unknown as Db;
  let seq = 0;
  const service = createAuthService({
    db,
    limiter,
    clock,
    logger: memory.logger,
    sessionTtlHours: TTL_HOURS,
    secureCookie,
    repo: store.repo,
    hasher,
    newId: () => `id-${String(++seq)}`,
  });
  const seedOwner = () => service.createOwner('owner', PASSWORD);
  return { service, store, hasher, limiter, clock, memory, transaction, seedOwner };
};

const loginInput = (overrides: Partial<LoginInput> = {}): LoginInput => ({
  loginId: 'owner',
  password: PASSWORD,
  ip: '203.0.113.7',
  userAgent: 'vitest',
  ...overrides,
});

describe('auth 서비스 로그인(08 3.1 A-01)', () => {
  it('A-01 로그인 성공 시 토큰·만료 시각을 돌려주고 DB에는 토큰 해시만 넘긴다', async () => {
    const { service, store, clock, seedOwner } = setup();
    const owner = await seedOwner();

    const result = await service.login(loginInput());

    expect(result.user).toEqual({ id: owner.id, loginId: 'owner' });
    expect(result.expiresAt.getTime()).toBe(clock.now() + TTL_HOURS * 3_600_000);
    expect(store.sessions).toHaveLength(1);
    const [session] = store.sessions;
    expect(session?.tokenHash).toBe(hashSessionToken(result.token));
    expect(JSON.stringify(store.sessions)).not.toContain(result.token);
    expect(session).toMatchObject({ userId: owner.id, ip: '203.0.113.7', userAgent: 'vitest' });
    expect(session?.now.getTime()).toBe(clock.now());
  });

  it('NFR-402 만료 정리 → 새 세션 → 상한 정리 → 마지막 로그인 갱신을 한 트랜잭션에서 한다', async () => {
    const { service, store, transaction, seedOwner } = setup();
    await seedOwner();
    transaction.mockClear();

    await service.login(loginInput());

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(store.calls).toEqual([
      'deleteExpiredSessions',
      'insertSession',
      'deleteSessionsBeyondLimit',
      'touchLastLogin',
    ]);
    expect(store.users[0]?.lastLoginAt).not.toBeNull();
  });

  it('A-01 IP가 inet 형식이 아니면 null로, User-Agent는 500자로 잘라 저장한다', async () => {
    const { service, store, seedOwner } = setup();
    await seedOwner();

    await service.login(loginInput({ ip: 'unknown', userAgent: '가'.repeat(600) }));

    expect(store.sessions[0]?.ip).toBeNull();
    expect(Array.from(store.sessions[0]?.userAgent ?? '')).toHaveLength(USER_AGENT_MAX_LENGTH);
  });

  it('A-01 대문자 loginId(Owner)로 로그인하면 소문자 계정을 조회하고 실패 로그 해시도 소문자 기준이다(D-567)', async () => {
    const { service, seedOwner, memory } = setup();
    await seedOwner();

    await expect(service.login(loginInput({ loginId: 'Owner' }))).resolves.toMatchObject({
      user: { loginId: 'owner' },
    });
    await expect(
      service.login(loginInput({ loginId: 'OWNER', password: 'wrong-password' })),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(
      service.login(loginInput({ loginId: 'owner', password: 'wrong-password' })),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const hashes = memory.lines('auth.login_failed').map((line) => line.loginIdSha256);
    expect(hashes).toHaveLength(2);
    expect(hashes[0]).toBe(hashes[1]);
  });

  it('INVALID_CREDENTIALS 없는 계정과 틀린 비밀번호는 같은 코드·메시지이고 둘 다 해시 검증을 거친다', async () => {
    const { service, hasher, limiter, seedOwner } = setup();
    await seedOwner();
    hasher.verify.mockClear();

    const noUser = await service.login(loginInput({ loginId: 'ghost' })).catch((e: unknown) => e);
    const wrong = await service
      .login(loginInput({ password: 'wrong password!' }))
      .catch((e: unknown) => e);

    for (const error of [noUser, wrong]) {
      expect(error).toBeInstanceOf(UnauthenticatedError);
      expect(error).toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });
    }
    expect((noUser as Error).message).toBe((wrong as Error).message);
    expect(hasher.verify).toHaveBeenCalledTimes(2);
    expect(limiter.recordFailure).toHaveBeenCalledTimes(2);
  });

  it('TOO_MANY_LOGIN_ATTEMPTS 잠금 중이면 비밀번호를 검사하지 않고 retryAfterSec를 담아 429를 던진다', async () => {
    const { service, hasher, limiter, store, seedOwner } = setup({ locked: true });
    await seedOwner();

    const error = await service.login(loginInput()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(RateLimitError);
    expect(error).toMatchObject({
      code: 'TOO_MANY_LOGIN_ATTEMPTS',
      status: 429,
      details: { retryAfterSec: 321 },
    });
    expect(hasher.verify).not.toHaveBeenCalled();
    expect(limiter.recordFailure).not.toHaveBeenCalled();
    expect(store.sessions).toHaveLength(0);
  });

  it('NFR-403 실패 로그는 IP·loginId 해시 앞 12자리만 남기고 5회째에 auth.login_locked를 한 번 남긴다', async () => {
    const { service, memory, seedOwner } = setup();
    await seedOwner();
    const secretLoginId = 'secret-login-id';
    const secretPassword = 'super secret password';

    for (let i = 0; i < 5; i++) {
      await service
        .login(loginInput({ loginId: secretLoginId, password: secretPassword }))
        .catch(() => undefined);
    }

    const failed = memory.lines('auth.login_failed');
    expect(failed).toHaveLength(5);
    expect(failed[0]).toMatchObject({ level: 40, ip: '203.0.113.7', count: 1 });
    expect(failed[0]?.loginIdSha256).toMatch(/^[0-9a-f]{12}$/);
    const locked = memory.lines('auth.login_locked');
    expect(locked).toHaveLength(1);
    expect(locked[0]).toMatchObject({ level: 40, count: 5, retryAfterSec: 900 });
    expect(memory.raw()).not.toContain(secretLoginId);
    expect(memory.raw()).not.toContain(secretPassword);
  });
});

describe('auth 서비스 세션(08 3.1 A-02·A-03)', () => {
  const cookieRequest = (token: string) =>
    new Request('http://localhost/api/auth/session', {
      headers: { cookie: `other=1; ${SESSION_COOKIE_NAME}=${token}` },
    });

  it('A-03 유효한 세션 쿠키면 세션 사용자를 돌려준다', async () => {
    const { service, seedOwner } = setup();
    const owner = await seedOwner();
    const { token, expiresAt } = await service.login(loginInput());

    await expect(service.resolveSession(cookieRequest(token))).resolves.toEqual({
      sessionId: expect.any(String) as string,
      ownerId: owner.id,
      loginId: 'owner',
      expiresAt,
    });
  });

  it('UNAUTHENTICATED 쿠키 없음·모르는 토큰·만료 세션은 401을 던진다', async () => {
    const { service, clock, seedOwner } = setup();
    await seedOwner();
    const { token } = await service.login(loginInput());
    const expectUnauthenticated = (request: Request) =>
      expect(service.resolveSession(request)).rejects.toMatchObject({
        code: 'UNAUTHENTICATED',
        status: 401,
      });

    await expectUnauthenticated(new Request('http://localhost/api/auth/session'));
    await expectUnauthenticated(cookieRequest(generateSessionToken()));
    await clock.advance(TTL_HOURS * 3_600_000);
    await expectUnauthenticated(cookieRequest(token));
  });

  it('A-02 로그아웃은 그 토큰의 세션만 지우고, 토큰이 없거나 이미 지워졌으면 0이다', async () => {
    const { service, store, seedOwner } = setup();
    await seedOwner();
    const first = await service.login(loginInput());
    await service.login(loginInput());

    await expect(service.logout(first.token)).resolves.toBe(1);
    await expect(service.logout(first.token)).resolves.toBe(0);
    await expect(service.logout(null)).resolves.toBe(0);
    expect(store.sessions).toHaveLength(1);
    await expect(service.getSessionUser(first.token)).resolves.toBeNull();
  });

  it('A-01 세션 쿠키는 운영에서만 Secure이고 만료 쿠키는 Max-Age=0이다', () => {
    const dev = setup().service;
    const prod = setup({ secureCookie: true }).service;
    const token = generateSessionToken();
    const expiresAt = new Date(Date.UTC(2026, 0, 2));

    expect(dev.sessionCookie(token, expiresAt)).not.toContain('Secure');
    expect(prod.sessionCookie(token, expiresAt)).toContain('; Secure');
    expect(prod.sessionCookie(token, expiresAt)).toContain('Max-Age=86400');
    expect(prod.clearedSessionCookie()).toContain('Max-Age=0');
  });
});

describe('auth 서비스 소유자 관리(01 5.4 CLI)', () => {
  it('NFR-402 소유자를 argon2 해시로 만들고, 이미 1명 있으면 오류를 던진다', async () => {
    const { service, store, hasher } = setup();

    await expect(service.createOwner('owner', PASSWORD)).resolves.toEqual({
      id: 'id-1',
      loginId: 'owner',
    });
    expect(hasher.hash).toHaveBeenCalledWith(PASSWORD);
    expect(store.users[0]?.passwordHash).toBe(`hashed:${PASSWORD}`);
    await expect(service.createOwner('second', PASSWORD)).rejects.toThrow('owner already exists');
    expect(store.users).toHaveLength(1);
  });

  it('NFR-402 loginId 규칙(07 5.1)·비밀번호 길이(12~128) 위반은 값 없이 사유만 담아 거부한다', async () => {
    const { service, store } = setup();

    await expect(service.createOwner('Owner!', PASSWORD)).rejects.toThrow(/loginId/);
    const short = await service.createOwner('owner', 'short-pw').catch((e: unknown) => e);
    expect((short as Error).message).toMatch(/at least 12/);
    expect((short as Error).message).not.toContain('short-pw');
    expect(store.users).toHaveLength(0);
  });

  it('T-106 createOwner·resetPassword는 loginId를 소문자로 바꿔 저장·조회한다(07 5.1, D-567)', async () => {
    const { service, store } = setup();

    await expect(service.createOwner('Owner.Main', PASSWORD)).resolves.toEqual({
      id: 'id-1',
      loginId: 'owner.main',
    });
    expect(store.users[0]?.loginId).toBe('owner.main');
    await expect(service.resetPassword('OWNER.MAIN', 'brand new password')).resolves.toEqual({
      deletedSessions: 0,
    });
    expect(store.users[0]?.passwordHash).toBe('hashed:brand new password');
    await expect(service.resetPassword('Owner!', PASSWORD)).rejects.toThrow(/loginId/);
  });

  it('NFR-402 비밀번호 재설정은 해시를 바꾸고 그 사용자 세션을 모두 지운다', async () => {
    const { service, store, seedOwner } = setup();
    await seedOwner();
    await service.login(loginInput());
    await service.login(loginInput());
    const newPassword = 'brand new password';

    await expect(service.resetPassword('owner', newPassword)).resolves.toEqual({
      deletedSessions: 2,
    });
    expect(store.sessions).toHaveLength(0);
    await expect(service.login(loginInput({ password: newPassword }))).resolves.toBeDefined();
    await expect(service.login(loginInput())).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('없는 loginId의 비밀번호 재설정은 오류를 던진다', async () => {
    const { service } = setup();

    await expect(service.resetPassword('ghost', PASSWORD)).rejects.toThrow('user not found');
  });
});
