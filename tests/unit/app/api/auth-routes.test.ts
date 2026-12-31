import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as sessionGet } from '@/app/api/auth/session/route';
import type * as AuthModule from '@/server/domain/auth';
import { RateLimitError, UnauthenticatedError } from '@/server/errors';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

// 서비스 기본 인스턴스(DB·Redis)는 쓰지 않는다. 쿠키 파싱·IP 결정은 실제 구현을 쓴다.
const auth = vi.hoisted(() => ({
  login: vi.fn(),
  logout: vi.fn(),
  resolveSession: vi.fn(),
  buildSessionCookie: vi.fn(),
  buildClearedSessionCookie: vi.fn(),
}));
vi.mock('@/server/domain/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthModule>()),
  ...auth,
}));

const OWNER_ID = '0194d6f2-0000-7000-8000-0000000000aa';
const EXPIRES_AT = new Date('2027-01-06T00:00:00.000Z');
const TOKEN = 'a'.repeat(43);
// vitest env APP_BASE_URL(vitest.config.ts)
const ORIGIN = 'http://localhost:3000';
const SESSION_COOKIE = `nowrite_session=${TOKEN}; Path=/; HttpOnly; SameSite=Lax`;
const CLEARED_COOKIE = 'nowrite_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0';

const ctx = () => ({ params: Promise.resolve({}) });

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
const readError = async (response: Response) => errorBodySchema.parse(await response.json());

const loginRequest = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  auth.buildSessionCookie.mockReturnValue(SESSION_COOKIE);
  auth.buildClearedSessionCookie.mockReturnValue(CLEARED_COOKIE);
});

describe('A-01 POST /api/auth/login(08 3.1)', () => {
  it('A-01 성공 → 200 { user, expiresAt } + Set-Cookie, IP·User-Agent 전달', async () => {
    auth.login.mockResolvedValue({
      user: { id: OWNER_ID, loginId: 'owner' },
      expiresAt: EXPIRES_AT,
      token: TOKEN,
    });

    const response = await loginPost(
      loginRequest(
        { loginId: 'owner', password: 'correct horse battery' },
        { 'X-Forwarded-For': '1.1.1.1, 203.0.113.7', 'User-Agent': 'vitest' },
      ),
      ctx(),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: { id: OWNER_ID, loginId: 'owner' },
      expiresAt: '2027-01-06T00:00:00.000Z',
    });
    expect(response.headers.get('Set-Cookie')).toBe(SESSION_COOKIE);
    expect(auth.login).toHaveBeenCalledWith({
      loginId: 'owner',
      password: 'correct horse battery',
      ip: '203.0.113.7',
      userAgent: 'vitest',
    });
    expect(auth.buildSessionCookie).toHaveBeenCalledWith(TOKEN, EXPIRES_AT);
  });

  it('A-01 응답 본문에 세션 토큰 원문이 없다(NFR-402)', async () => {
    auth.login.mockResolvedValue({
      user: { id: OWNER_ID, loginId: 'owner' },
      expiresAt: EXPIRES_AT,
      token: TOKEN,
    });

    const response = await loginPost(loginRequest({ loginId: 'owner', password: 'pw' }), ctx());

    expect(await response.text()).not.toContain(TOKEN);
  });

  it('INVALID_CREDENTIALS 로그인 실패 → 401, Set-Cookie 없음', async () => {
    auth.login.mockRejectedValue(new UnauthenticatedError('INVALID_CREDENTIALS'));

    const response = await loginPost(loginRequest({ loginId: 'owner', password: 'x' }), ctx());

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('INVALID_CREDENTIALS');
    expect(response.headers.get('Set-Cookie')).toBeNull();
  });

  it('NFR-403 TOO_MANY_LOGIN_ATTEMPTS → 429 + details.retryAfterSec + Retry-After 헤더', async () => {
    auth.login.mockRejectedValue(
      new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', { details: { retryAfterSec: 840 } }),
    );

    const response = await loginPost(loginRequest({ loginId: 'owner', password: 'x' }), ctx());

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('840');
    const { error } = await readError(response);
    expect(error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    expect(error.details).toEqual({ retryAfterSec: 840 });
  });

  it.each([
    ['모르는 필드', { loginId: 'owner', password: 'x', remember: true }],
    ['loginId 101자', { loginId: 'a'.repeat(101), password: 'x' }],
    ['password 201자', { loginId: 'owner', password: 'p'.repeat(201) }],
    ['빈 password', { loginId: 'owner', password: '' }],
  ])('VALIDATION_ERROR %s → 400, 서비스 미호출', async (_name, body) => {
    const response = await loginPost(loginRequest(body), ctx());

    expect(response.status).toBe(400);
    expect((await readError(response)).error.code).toBe('VALIDATION_ERROR');
    expect(auth.login).not.toHaveBeenCalled();
  });
});

describe('A-02 POST /api/auth/logout(08 3.1, D-450)', () => {
  it('A-02 세션 쿠키 있음 → 그 토큰으로 logout, 204 + 만료 쿠키', async () => {
    auth.logout.mockResolvedValue(1);

    const response = await logoutPost(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { Origin: ORIGIN, Cookie: `theme=dark; nowrite_session=${TOKEN}` },
      }),
      ctx(),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('Set-Cookie')).toBe(CLEARED_COOKIE);
    expect(auth.logout).toHaveBeenCalledWith(TOKEN);
    expect(auth.resolveSession).not.toHaveBeenCalled();
  });

  it('A-02 세션이 이미 없어도 204 + 만료 쿠키', async () => {
    auth.logout.mockResolvedValue(0);

    const response = await logoutPost(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { Origin: ORIGIN },
      }),
      ctx(),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('Set-Cookie')).toBe(CLEARED_COOKIE);
    expect(auth.logout).toHaveBeenCalledWith(null);
  });
});

describe('A-03 GET /api/auth/session(08 3.1)', () => {
  it('A-03 유효 세션 → 200 { user, expiresAt }', async () => {
    auth.resolveSession.mockResolvedValue({
      sessionId: '0194d6f2-0000-7000-8000-0000000000bb',
      ownerId: OWNER_ID,
      loginId: 'owner',
      expiresAt: EXPIRES_AT,
    });

    const response = await sessionGet(new Request('http://localhost/api/auth/session'), ctx());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: { id: OWNER_ID, loginId: 'owner' },
      expiresAt: '2027-01-06T00:00:00.000Z',
    });
  });

  it('UNAUTHENTICATED 세션 없음·만료 → 401', async () => {
    auth.resolveSession.mockRejectedValue(new UnauthenticatedError('UNAUTHENTICATED'));

    const response = await sessionGet(new Request('http://localhost/api/auth/session'), ctx());

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
  });
});
