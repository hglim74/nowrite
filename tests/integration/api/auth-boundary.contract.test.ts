// API 인증 경계(NFR-401·405·406, 14 5.1). `src/app/api/**/route.ts`를 파일 시스템에서 모아 무세션 401을 확인하고(D-635),
// Origin 403·본문 413은 실제 라우트 핸들러로 확인한다. 허용 목록은 아래 상수 한 곳에만 둔다(D-450).
import { existsSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { POST as logoutPost } from '@/app/api/auth/logout/route';
import { GET as sessionGet } from '@/app/api/auth/session/route';
import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';
import { MAX_BODY_BYTES } from '@/server/http/route';

import {
  authRequest,
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import { APP_ROOT, collectApiRoutes } from '../../helpers/route-list';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const PUBLIC_API_ROUTES = ['/api/auth/login', '/api/auth/logout', '/api/health'];

const ORIGIN = 'http://localhost:3000';
const EVIL_ORIGIN = 'https://evil.example';
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;

type Handler = (
  request: Request,
  ctx: { params: Promise<Record<string, string>> },
) => Promise<Response>;

const routes = collectApiRoutes();

const cases = (
  await Promise.all(
    routes.map(async (route) => {
      const mod = (await import(route.file)) as Partial<Record<(typeof METHODS)[number], Handler>>;
      return METHODS.flatMap((method) => {
        const handler = mod[method];
        return handler === undefined ? [] : [{ ...route, method, handler }];
      });
    }),
  )
).flat();

const protectedCases = cases.filter((c) => !PUBLIC_API_ROUTES.includes(c.pattern));
const publicCases = cases.filter((c) => PUBLIC_API_ROUTES.includes(c.pattern));

const errorBodySchema = z.object({ error: z.object({ code: z.string(), requestId: z.string() }) });
const readErrorCode = async (response: Response) =>
  errorBodySchema.parse(await response.json()).error.code;

// 쿠키 없이, 상태 변경 메서드는 정상 Origin + 빈 JSON 본문으로 호출한다.
const callWithoutSession = (c: (typeof cases)[number]) => {
  const headers = new Headers({ 'x-forwarded-for': '203.0.113.50' });
  const init: RequestInit = { method: c.method, headers };
  if (STATE_CHANGING.has(c.method)) {
    headers.set('origin', ORIGIN);
    headers.set('content-type', 'application/json');
    init.body = '{}';
  }
  return c.handler(new Request(`${ORIGIN}${c.url}`, init), {
    params: Promise.resolve(c.params),
  });
};

let auth: TestAuth;

beforeEach(async () => {
  await getDb().delete(users);
  auth = installTestAuth();
  await auth.service.createOwner('owner', TEST_OWNER_PASSWORD);
});

afterEach(() => {
  auth.dispose();
});

describe('NFR-401 API 라우트 목록 무세션 경계', () => {
  it('NFR-401 D-450: 수집한 라우트가 1개 이상이고 허용 목록 라우트가 모두 실제 파일로 있다', () => {
    expect(cases.length).toBeGreaterThan(0);
    for (const publicRoute of PUBLIC_API_ROUTES) {
      expect(existsSync(path.join(APP_ROOT, publicRoute, 'route.ts'))).toBe(true);
    }
    expect(protectedCases.length).toBeGreaterThan(0);
  });

  it.each(protectedCases.map((c) => [c.method, c.pattern, c] as const))(
    'NFR-401 UNAUTHENTICATED: 무세션 %s %s → 401',
    async (_method, _pattern, c) => {
      const response = await callWithoutSession(c);

      expect(response.status).toBe(401);
      expect(await readErrorCode(response)).toBe('UNAUTHENTICATED');
    },
  );

  it.each(publicCases.map((c) => [c.method, c.pattern, c] as const))(
    'NFR-401 D-450: 허용 목록 %s %s는 무세션이어도 401이 아니다',
    async (_method, _pattern, c) => {
      const response = await callWithoutSession(c);

      expect(response.status).not.toBe(401);
    },
  );
});

describe('NFR-406 상태 변경 요청 Origin 검사', () => {
  it('NFR-406 FORBIDDEN: A-01 다른 Origin → 403', async () => {
    const request = loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD });
    request.headers.set('origin', EVIL_ORIGIN);

    const response = await loginPost(request, routeCtx());

    expect(response.status).toBe(403);
    expect(await readErrorCode(response)).toBe('FORBIDDEN');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await getDb().select().from(sessions)).toHaveLength(0);
  });

  it('NFR-406 FORBIDDEN: 세션 + 다른 Origin A-02 POST → 403, 세션은 남는다', async () => {
    const cookie = sessionCookieFrom(
      await loginPost(
        loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD }),
        routeCtx(),
      ),
    );
    const request = authRequest('/api/auth/logout', 'POST', { cookie });
    request.headers.set('origin', EVIL_ORIGIN);

    const response = await logoutPost(request, routeCtx());

    expect(response.status).toBe(403);
    expect(await readErrorCode(response)).toBe('FORBIDDEN');
    expect(await getDb().select().from(sessions)).toHaveLength(1);
    // 세션이 그대로라 A-03은 여전히 200이다.
    const session = await sessionGet(
      authRequest('/api/auth/session', 'GET', { cookie }),
      routeCtx(),
    );
    expect(session.status).toBe(200);
  });
});

describe('NFR-405 D-172 요청 본문 1MiB 제한', () => {
  // `{"loginId":"aaa…","password":"x"}`가 정확히 bytes 바이트가 되도록 loginId를 채운다.
  const loginBodyOfSize = (bytes: number): string => {
    const empty = JSON.stringify({ loginId: '', password: 'x' });
    return JSON.stringify({ loginId: 'a'.repeat(bytes - empty.length), password: 'x' });
  };
  const rawLoginRequest = (body: string) =>
    new Request(`${ORIGIN}/api/auth/login`, {
      method: 'POST',
      headers: {
        origin: ORIGIN,
        'content-type': 'application/json',
        'x-forwarded-for': '203.0.113.60',
      },
      body,
    });

  it('NFR-405 PAYLOAD_TOO_LARGE: A-01 본문 1MiB+1B → 413', async () => {
    const body = loginBodyOfSize(MAX_BODY_BYTES + 1);
    expect(Buffer.byteLength(body)).toBe(1_048_577);

    const response = await loginPost(rawLoginRequest(body), routeCtx());

    expect(response.status).toBe(413);
    expect(await readErrorCode(response)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('NFR-405 VALIDATION_ERROR: A-01 본문 정확히 1MiB → 413이 아니라 400', async () => {
    const body = loginBodyOfSize(MAX_BODY_BYTES);
    expect(Buffer.byteLength(body)).toBe(1_048_576);

    const response = await loginPost(rawLoginRequest(body), routeCtx());

    expect(response.status).toBe(400);
    expect(await readErrorCode(response)).toBe('VALIDATION_ERROR');
  });
});
