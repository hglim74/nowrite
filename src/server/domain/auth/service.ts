import 'server-only';

// 인증 서비스(01 5.4, 08 3.1 A-01~A-03, 12 5.1). 의존은 createAuthService로 주입하고,
// 앱 기본 인스턴스는 getAuthService()가 처음 부를 때 만든다(D-302).
import { uuidv7 } from 'uuidv7';
import type { z } from 'zod';

import { type Db, getDb } from '@/db/client';
import { env } from '@/server/config/env';
import { RateLimitError, UnauthenticatedError } from '@/server/errors';
import { getRedis } from '@/server/infra/redis';
import { type Logger, logger as defaultLogger, textFingerprint } from '@/server/infra/logger';
import { type Clock, systemClock } from '@/server/lib/clock';

import { toInetOrNull } from './client-ip';
import { buildClearedSessionCookie, buildSessionCookie, readSessionToken } from './cookie';
import { createRedisLoginLimiter, type LoginLimiter } from './login-limiter';
import { hashPassword, verifyPassword } from './password';
import * as repository from './repository';
import { loginIdSchema, newPasswordSchema, normalizeLoginId } from './schemas';
import { generateSessionToken, hashSessionToken } from './token';
import type { AuthUser, SessionUser } from './types';

// 07 5.2 `sessions.user_agent` CHECK(char_length ≤ 500)
export const USER_AGENT_MAX_LENGTH = 500;

export type AuthRepository = Pick<
  typeof repository,
  | 'countUsers'
  | 'findUserByLoginId'
  | 'insertUser'
  | 'updatePasswordHash'
  | 'touchLastLogin'
  | 'insertSession'
  | 'deleteExpiredSessions'
  | 'deleteSessionsBeyondLimit'
  | 'findActiveSessionByTokenHash'
  | 'deleteSessionByTokenHash'
  | 'deleteAllSessions'
>;

export interface PasswordHasher {
  hash(plain: string): Promise<string>;
  verify(passwordHash: string, plain: string): Promise<boolean>;
}

export interface AuthServiceDeps {
  db: Db;
  limiter: LoginLimiter;
  clock: Clock;
  logger: Logger;
  sessionTtlHours: number;
  // 운영(`NODE_ENV=production`)에서만 true(01 5.4)
  secureCookie: boolean;
  // 아래는 단위 테스트 주입용이다. 기본값은 실제 구현이다.
  repo?: AuthRepository;
  hasher?: PasswordHasher;
  newId?: () => string;
}

export interface LoginInput {
  loginId: string;
  password: string;
  ip: string;
  userAgent: string | null;
}

export interface LoginResult {
  user: AuthUser;
  expiresAt: Date;
  // 쿠키에만 싣는 원문. DB·로그에는 남기지 않는다(NFR-402).
  token: string;
}

export interface AuthService {
  login(input: LoginInput): Promise<LoginResult>;
  // 지운 세션 행 수. 토큰이 없거나 이미 지워졌으면 0이다(08 A-02).
  logout(token: string | null): Promise<number>;
  getSessionUser(token: string | null): Promise<SessionUser | null>;
  // withRoute 세션 해석기(D-262). 쿠키가 없거나 세션이 무효·만료면 UNAUTHENTICATED.
  resolveSession(request: Pick<Request, 'headers'>): Promise<SessionUser>;
  // CLI 전용(01 5.4). 실패는 일반 Error다(D-458).
  createOwner(loginId: string, password: string): Promise<AuthUser>;
  resetPassword(loginId: string, password: string): Promise<{ deletedSessions: number }>;
  sessionCookie(token: string, expiresAt: Date): string;
  clearedSessionCookie(): string;
}

const defaultHasher: PasswordHasher = { hash: hashPassword, verify: verifyPassword };

const truncateUserAgent = (userAgent: string | null): string | null => {
  if (userAgent === null || userAgent === '') return null;
  const chars = Array.from(userAgent);
  return chars.length > USER_AGENT_MAX_LENGTH
    ? chars.slice(0, USER_AGENT_MAX_LENGTH).join('')
    : userAgent;
};

// CLI 입력을 서비스에서도 한 번 더 검사한다. 사유만 담고 값은 담지 않는다.
const assertValid = (schema: z.ZodType<string>, value: string) => {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(result.error.issues.map((i) => i.message).join('; '));
};

export function createAuthService(deps: AuthServiceDeps): AuthService {
  const { db, limiter, clock, logger, sessionTtlHours, secureCookie } = deps;
  const repo = deps.repo ?? repository;
  const hasher = deps.hasher ?? defaultHasher;
  const newId = deps.newId ?? uuidv7;
  const now = () => new Date(clock.now());

  // 없는 계정도 argon2 검증을 한 번 돌려 응답 시간으로 계정 유무가 드러나지 않게 한다. 처음 필요할 때 1회 만든다.
  let dummyHash: Promise<string> | undefined;
  const getDummyHash = () => (dummyHash ??= hasher.hash(`nowrite-dummy-${newId()}`));

  const getSessionUser = async (token: string | null): Promise<SessionUser | null> => {
    if (token === null) return null;
    return repo.findActiveSessionByTokenHash(db, hashSessionToken(token), now());
  };

  return {
    async login({ loginId: rawLoginId, password, ip, userAgent }) {
      // 대소문자만 다른 입력도 같은 계정으로 본다(07 5.1, D-567). 로그 해시도 정규화 값 기준이다.
      const loginId = normalizeLoginId(rawLoginId);
      // 잠금 중이면 비밀번호를 검사하지 않는다(D-454).
      const status = await limiter.check(ip);
      if (status.locked) {
        throw new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', {
          details: { retryAfterSec: status.retryAfterSec },
        });
      }

      const user = await repo.findUserByLoginId(db, loginId);
      const passwordOk = await hasher.verify(
        user?.passwordHash ?? (await getDummyHash()),
        password,
      );

      if (user === null || !passwordOk) {
        const failure = await limiter.recordFailure(ip);
        // 입력 loginId는 SHA-256 앞 12자리만 남긴다(12 5.1). 비밀번호는 남기지 않는다.
        const loginIdSha256 = textFingerprint(loginId).textSha256;
        logger.warn(
          { event: 'auth.login_failed', ip, loginIdSha256, count: failure.count },
          'login failed',
        );
        if (failure.lockedNow) {
          logger.warn(
            {
              event: 'auth.login_locked',
              ip,
              count: failure.count,
              retryAfterSec: failure.retryAfterSec,
            },
            'login locked',
          );
        }
        // 계정 없음과 비밀번호 틀림을 구별하지 않는다(08 A-01).
        throw new UnauthenticatedError('INVALID_CREDENTIALS');
      }

      const issuedAt = now();
      const expiresAt = new Date(issuedAt.getTime() + sessionTtlHours * 3_600_000);
      const token = generateSessionToken();
      // 만료 정리 → 새 세션 → 상한 정리 → 마지막 로그인 시각을 한 트랜잭션으로(D-170).
      await db.transaction(async (tx) => {
        await repo.deleteExpiredSessions(tx, user.id, issuedAt);
        await repo.insertSession(tx, {
          id: newId(),
          userId: user.id,
          tokenHash: hashSessionToken(token),
          expiresAt,
          ip: toInetOrNull(ip),
          userAgent: truncateUserAgent(userAgent),
          now: issuedAt,
        });
        await repo.deleteSessionsBeyondLimit(tx, user.id);
        await repo.touchLastLogin(tx, user.id, issuedAt);
      });

      return { user: { id: user.id, loginId: user.loginId }, expiresAt, token };
    },

    async logout(token) {
      if (token === null) return 0;
      return repo.deleteSessionByTokenHash(db, hashSessionToken(token));
    },

    getSessionUser,

    async resolveSession(request) {
      const session = await getSessionUser(readSessionToken(request));
      if (session === null) throw new UnauthenticatedError('UNAUTHENTICATED');
      return session;
    },

    async createOwner(rawLoginId, password) {
      const loginId = normalizeLoginId(rawLoginId);
      assertValid(loginIdSchema, loginId);
      assertValid(newPasswordSchema, password);
      const passwordHash = await hasher.hash(password);
      return db.transaction(async (tx) => {
        if ((await repo.countUsers(tx)) > 0) {
          throw new Error('owner already exists');
        }
        const row = await repo.insertUser(tx, { id: newId(), loginId, passwordHash, now: now() });
        return { id: row.id, loginId: row.loginId };
      });
    },

    async resetPassword(rawLoginId, password) {
      const loginId = normalizeLoginId(rawLoginId);
      assertValid(loginIdSchema, loginId);
      assertValid(newPasswordSchema, password);
      const passwordHash = await hasher.hash(password);
      // 해시 갱신과 그 사용자 세션 전부 삭제를 한 트랜잭션으로(12 5.1, D-170).
      return db.transaction(async (tx) => {
        const user = await repo.findUserByLoginId(tx, loginId);
        if (user === null) throw new Error(`user not found: ${loginId}`);
        await repo.updatePasswordHash(tx, user.id, passwordHash, now());
        return { deletedSessions: await repo.deleteAllSessions(tx, user.id) };
      });
    },

    sessionCookie: (token, expiresAt) =>
      buildSessionCookie(token, expiresAt, { secure: secureCookie, now: now() }),

    clearedSessionCookie: () => buildClearedSessionCookie({ secure: secureCookie }),
  };
}

const globalForAuth = globalThis as typeof globalThis & { __nowriteAuthService?: AuthService };

// dev HMR에서 중복 생성을 막으려고 globalThis에 캐시한다.
export function getAuthService(): AuthService {
  globalForAuth.__nowriteAuthService ??= createAuthService({
    db: getDb(),
    limiter: createRedisLoginLimiter(getRedis()),
    clock: systemClock,
    logger: defaultLogger,
    sessionTtlHours: env.SESSION_TTL_HOURS,
    secureCookie: env.NODE_ENV === 'production',
  });
  return globalForAuth.__nowriteAuthService;
}
