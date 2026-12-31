// 인증 통합 테스트 헬퍼(T-106). 라우트가 쓰는 기본 인스턴스(getAuthService)를 테스트 의존으로 바꿔 끼운다.
// 실패 제한 키는 fork별 접두(`nowrite:test:<id>:`) 아래에만 쓰고(14 2.2-4), 시각은 FakeClock으로 고정한다.
// T-111 `seedOwner`가 재사용할 수 있도록 요청·쿠키 빌더만 최소로 둔다.
import type { Redis } from 'ioredis';

import { getDb } from '@/db/client';
import { type AuthService, createAuthService, SESSION_COOKIE_NAME } from '@/server/domain/auth';
import { createRedisLoginLimiter } from '@/server/domain/auth/login-limiter';

import { FakeClock } from './fake-clock';
import { createMemoryLogger, type MemoryLogger } from './memory-logger';
import { createTestRedis } from './redis';

export const TEST_SESSION_TTL_HOURS = 168;
export const TEST_OWNER_PASSWORD = 'correct-horse-battery';

export interface TestAuth {
  service: AuthService;
  clock: FakeClock;
  log: MemoryLogger;
  redis: Redis;
  // 바꿔 끼운 인스턴스를 치우고 Redis 연결을 닫는다.
  dispose: () => void;
}

const globalForAuth = globalThis as typeof globalThis & { __nowriteAuthService?: AuthService };

export function installTestAuth(clock: FakeClock = new FakeClock()): TestAuth {
  const redis = createTestRedis();
  const log = createMemoryLogger();
  const service = createAuthService({
    db: getDb(),
    limiter: createRedisLoginLimiter(redis),
    clock,
    logger: log.logger,
    sessionTtlHours: TEST_SESSION_TTL_HOURS,
    secureCookie: false,
  });
  globalForAuth.__nowriteAuthService = service;
  return {
    service,
    clock,
    log,
    redis,
    dispose: () => {
      delete globalForAuth.__nowriteAuthService;
      redis.disconnect();
    },
  };
}

// 라우트 핸들러 두 번째 인자(Next App Router 컨텍스트)
export const routeCtx = () => ({ params: Promise.resolve({}) });

export interface AuthRequestOptions {
  ip?: string;
  cookie?: string | null;
  userAgent?: string;
}

const headersFor = ({ ip = '203.0.113.10', cookie = null, userAgent }: AuthRequestOptions) => {
  // 상태 변경 요청 Origin 검사(NFR-406)를 통과하도록 vitest env APP_BASE_URL 출처를 붙인다.
  const headers = new Headers({ 'x-forwarded-for': ip, origin: 'http://localhost:3000' });
  if (cookie !== null) headers.set('cookie', cookie);
  if (userAgent !== undefined) headers.set('user-agent', userAgent);
  return headers;
};

export function loginRequest(body: unknown, options: AuthRequestOptions = {}): Request {
  const headers = headersFor(options);
  headers.set('content-type', 'application/json');
  return new Request('http://localhost:3000/api/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
}

export function authRequest(
  path: '/api/auth/logout' | '/api/auth/session',
  method: 'GET' | 'POST',
  options: AuthRequestOptions = {},
): Request {
  return new Request(`http://localhost:3000${path}`, { method, headers: headersFor(options) });
}

// Set-Cookie 첫 조각(`nowrite_session=<token>`)을 다음 요청의 Cookie 헤더로 쓴다.
export function sessionCookieFrom(response: Response): string {
  const setCookie = response.headers.get('set-cookie');
  if (setCookie === null) throw new Error('[test-auth] Set-Cookie가 없습니다');
  const pair = setCookie.split(';')[0] ?? '';
  if (!pair.startsWith(`${SESSION_COOKIE_NAME}=`)) {
    throw new Error('[test-auth] 세션 쿠키가 아닙니다');
  }
  return pair;
}

export const sessionTokenFrom = (response: Response): string =>
  sessionCookieFrom(response).slice(SESSION_COOKIE_NAME.length + 1);
