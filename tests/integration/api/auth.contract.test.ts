// A-01~A-03 계약(08 3.1)과 로그인 실패 제한(NFR-403). 라우트 핸들러를 실제 DB·테스트 Redis로 직접 호출한다(14 5.1).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as sessionGet } from '@/app/api/auth/session/route';
import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { LOGIN_FAIL_LIMIT, LOGIN_FAIL_WINDOW_SEC } from '@/server/domain/auth';

import {
  authRequest,
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  TEST_SESSION_TTL_HOURS,
  type TestAuth,
} from '../../helpers/auth';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});
const sessionBodySchema = z.strictObject({
  user: z.strictObject({ id: z.uuid(), loginId: z.string() }),
  expiresAt: z.iso.datetime(),
});

const readError = async (response: Response) => errorBodySchema.parse(await response.json());

let auth: TestAuth;
let ownerId: string;

// Redis 키는 파일 시작 때만 비우므로 테스트마다 다른 IP를 써서 실패 카운터가 섞이지 않게 한다.
let ipSeq = 0;
const nextIp = () => `198.51.100.${String(++ipSeq)}`;

const login = (body: unknown, ip: string) => loginPost(loginRequest(body, { ip }), routeCtx());
const ownerLogin = (ip: string, password = TEST_OWNER_PASSWORD) =>
  login({ loginId: 'owner', password }, ip);

beforeEach(async () => {
  await getDb().delete(users);
  auth = installTestAuth();
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
});

afterEach(() => {
  auth.dispose();
});

describe('A-01 POST /api/auth/login', () => {
  it('A-01: 올바른 자격 증명 → 200 { user, expiresAt } + 세션 쿠키', async () => {
    const response = await ownerLogin(nextIp());

    expect(response.status).toBe(200);
    const body = sessionBodySchema.parse(await response.json());
    expect(body.user).toEqual({ id: ownerId, loginId: 'owner' });
    const expected = new Date(auth.clock.now() + TEST_SESSION_TTL_HOURS * 3_600_000);
    expect(body.expiresAt).toBe(expected.toISOString());

    const setCookie = response.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/^nowrite_session=[A-Za-z0-9_-]{43}; /);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain('Path=/');
    expect(setCookie).toContain(`Max-Age=${String(TEST_SESSION_TTL_HOURS * 3600)}`);
    expect(setCookie).not.toContain('Secure');

    const [user] = await getDb().select().from(users);
    expect(user?.lastLoginAt?.getTime()).toBe(auth.clock.now());
  });

  it('A-01: 대문자 loginId(OWNER)로 로그인 → 200, 저장된 소문자 loginId를 돌려준다(D-567)', async () => {
    const response = await login({ loginId: 'OWNER', password: TEST_OWNER_PASSWORD }, nextIp());

    expect(response.status).toBe(200);
    const body = sessionBodySchema.parse(await response.json());
    expect(body.user).toEqual({ id: ownerId, loginId: 'owner' });
  });

  it('A-01 INVALID_CREDENTIALS: 없는 계정과 틀린 비밀번호의 응답이 같다', async () => {
    const unknown = await login({ loginId: 'nobody', password: TEST_OWNER_PASSWORD }, nextIp());
    const wrong = await ownerLogin(nextIp(), 'wrong-password-123');

    expect(unknown.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(unknown.headers.get('set-cookie')).toBeNull();
    const [a, b] = [await readError(unknown), await readError(wrong)];
    expect(a.error.code).toBe('INVALID_CREDENTIALS');
    expect({ ...a.error, requestId: '' }).toEqual({ ...b.error, requestId: '' });
    expect(await getDb().select().from(sessions)).toHaveLength(0);
  });

  it.each([
    ['모르는 필드', { loginId: 'owner', password: TEST_OWNER_PASSWORD, remember: true }],
    ['loginId 101자', { loginId: 'a'.repeat(101), password: TEST_OWNER_PASSWORD }],
    ['password 201자', { loginId: 'owner', password: 'a'.repeat(201) }],
    ['빈 password', { loginId: 'owner', password: '' }],
  ])('A-01 VALIDATION_ERROR: %s → 400, 실패 횟수에 넣지 않는다', async (_name, body) => {
    const ip = nextIp();
    const response = await login(body, ip);

    expect(response.status).toBe(400);
    expect((await readError(response)).error.code).toBe('VALIDATION_ERROR');
    expect(await auth.redis.exists(`nowrite:login-fail:${ip}`)).toBe(0);
  });
});

describe('NFR-403 로그인 실패 제한', () => {
  it('NFR-403 TOO_MANY_LOGIN_ATTEMPTS: 같은 IP 5회 실패 후 6번째 로그인 → 429 + Retry-After', async () => {
    const ip = nextIp();
    for (let i = 1; i <= LOGIN_FAIL_LIMIT; i++) {
      const response = await ownerLogin(ip, `wrong-password-${String(i)}`);
      expect(response.status).toBe(401);
    }

    // 올바른 비밀번호여도 창이 끝날 때까지 429다(D-454).
    const locked = await ownerLogin(ip);
    expect(locked.status).toBe(429);
    expect(locked.headers.get('set-cookie')).toBeNull();
    const body = await readError(locked);
    expect(body.error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    const retryAfterSec = z.number().int().parse(body.error.details?.retryAfterSec);
    expect(retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(retryAfterSec).toBeLessThanOrEqual(LOGIN_FAIL_WINDOW_SEC);
    expect(locked.headers.get('retry-after')).toBe(String(retryAfterSec));

    // 실제 Redis 키: 접두 아래 `nowrite:login-fail:{ip}`, 고정 창 TTL ≤ 900초(01 5.4)
    const key = `nowrite:login-fail:${ip}`;
    expect(await auth.redis.get(key)).toBe(String(LOGIN_FAIL_LIMIT));
    const ttl = await auth.redis.ttl(key);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(LOGIN_FAIL_WINDOW_SEC);
    expect(await getDb().select().from(sessions)).toHaveLength(0);

    // 다른 IP는 영향이 없다.
    expect((await ownerLogin(nextIp())).status).toBe(200);
  });

  it('NFR-403: 실패·잠금 로그에 IP와 loginId 해시만 남고 원문은 없다', async () => {
    const ip = nextIp();
    for (let i = 0; i < LOGIN_FAIL_LIMIT; i++) {
      await login({ loginId: 'secret-login', password: 'secret-password-x' }, ip);
    }

    const failed = auth.log.lines('auth.login_failed');
    expect(failed).toHaveLength(LOGIN_FAIL_LIMIT);
    expect(failed[0]).toMatchObject({ level: 40, ip, count: 1 });
    expect(failed[0]?.loginIdSha256).toMatch(/^[0-9a-f]{12}$/);
    expect(auth.log.lines('auth.login_locked')).toEqual([
      expect.objectContaining({ level: 40, ip, count: LOGIN_FAIL_LIMIT }),
    ]);
    expect(auth.log.raw()).not.toContain('secret-login');
    expect(auth.log.raw()).not.toContain('secret-password-x');
  });
});

describe('A-02 POST /api/auth/logout', () => {
  it('A-02: 세션이 있으면 그 행을 지우고 204 + 만료 쿠키', async () => {
    const ip = nextIp();
    const first = sessionCookieFrom(await ownerLogin(ip));
    const second = sessionCookieFrom(await ownerLogin(ip));

    const response = await logoutPost(
      authRequest('/api/auth/logout', 'POST', { ip, cookie: first }),
      routeCtx(),
    );

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const cleared = response.headers.get('set-cookie') ?? '';
    expect(cleared).toMatch(/^nowrite_session=; /);
    expect(cleared).toContain('Max-Age=0');
    expect(await getDb().select().from(sessions)).toHaveLength(1);

    // 다른 세션은 그대로 유효하다.
    const other = await sessionGet(
      authRequest('/api/auth/session', 'GET', { ip, cookie: second }),
      routeCtx(),
    );
    expect(other.status).toBe(200);
  });

  it.each([
    ['쿠키 없음', null],
    ['형식이 틀린 쿠키', 'nowrite_session=not-a-token'],
    ['이미 지워진 세션', `nowrite_session=${'A'.repeat(43)}`],
  ])('A-02: %s → 204', async (_name, cookie) => {
    const response = await logoutPost(
      authRequest('/api/auth/logout', 'POST', { cookie }),
      routeCtx(),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('A-03 GET /api/auth/session', () => {
  const getSession = (cookie: string | null) =>
    sessionGet(authRequest('/api/auth/session', 'GET', { cookie }), routeCtx());

  it('A-03: 유효한 세션 → 200 { user, expiresAt }', async () => {
    const loginResponse = await ownerLogin(nextIp());
    const loginBody = sessionBodySchema.parse(await loginResponse.json());

    const response = await getSession(sessionCookieFrom(loginResponse));

    expect(response.status).toBe(200);
    expect(sessionBodySchema.parse(await response.json())).toEqual(loginBody);
  });

  it('A-03 UNAUTHENTICATED: 쿠키 없음 → 401', async () => {
    const response = await getSession(null);

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
  });

  it('A-03 UNAUTHENTICATED: 만료된 세션 → 401', async () => {
    const cookie = sessionCookieFrom(await ownerLogin(nextIp()));

    await auth.clock.advance(TEST_SESSION_TTL_HOURS * 3_600_000);
    const response = await getSession(cookie);

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
  });

  it('A-03 UNAUTHENTICATED: 로그아웃한 세션 → 401', async () => {
    const ip = nextIp();
    const cookie = sessionCookieFrom(await ownerLogin(ip));
    await logoutPost(authRequest('/api/auth/logout', 'POST', { ip, cookie }), routeCtx());

    const response = await getSession(cookie);

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
  });
});
