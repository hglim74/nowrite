import { Writable } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { GateError, RateLimitError, UnauthenticatedError } from '@/server/errors';
import { createLogger } from '@/server/infra/logger';
import { createWithRoute, json, type ResolveSession } from '@/server/http/route';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const OWNER_ID = '0194d6f2-0000-7000-8000-0000000000aa';
const SESSION = {
  sessionId: '0194d6f2-0000-7000-8000-0000000000bb',
  ownerId: OWNER_ID,
  loginId: 'owner',
  expiresAt: new Date('2027-01-06T00:00:00.000Z'),
};
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

const setup = ({ resolveSession }: { resolveSession?: ResolveSession } = {}) => {
  let output = '';
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'web', level: 'info', destination });
  let clock = 1000;
  const now = () => (clock += 5);
  const withRoute = createWithRoute({ logger, now, ...(resolveSession && { resolveSession }) });
  const logs = () =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { withRoute, logs };
};

const ctx = (params: Record<string, string> = {}) => ({ params: Promise.resolve(params) });

const readError = async (response: Response) => errorBodySchema.parse(await response.json());

describe('withRoute(08 1.3·1.5, D-262)', () => {
  it('X-Request-Id 헤더 = 에러 본문 requestId, Cache-Control no-store', async () => {
    const { withRoute } = setup();
    const handler = withRoute({ route: '/api/ping', auth: 'none' }, () =>
      Promise.reject(new GateError('COPYRIGHT_BLOCKED')),
    );

    const response = await handler(new Request('http://localhost/api/ping'), ctx());

    const requestId = response.headers.get('X-Request-Id');
    expect(requestId).toMatch(UUID_V7);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await readError(response)).error.requestId).toBe(requestId);
  });

  it('TOO_MANY_LOGIN_ATTEMPTS 429 에러 응답에 Retry-After 헤더', async () => {
    const { withRoute } = setup();
    const handler = withRoute({ route: '/api/auth/login', auth: 'none' }, () =>
      Promise.reject(
        new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', { details: { retryAfterSec: 300 } }),
      ),
    );

    const response = await handler(new Request('http://localhost/api/auth/login'), ctx());

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('300');
    expect(response.headers.get('X-Request-Id')).toMatch(UUID_V7);
  });

  it('X-Request-Id·Cache-Control 성공 응답에도 부여, json 헬퍼 Content-Length', async () => {
    const { withRoute } = setup();
    const handler = withRoute({ route: '/api/ping', auth: 'none' }, () =>
      Promise.resolve(json(200, { ok: '한글' })),
    );

    const response = await handler(new Request('http://localhost/api/ping'), ctx());

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Request-Id')).toMatch(UUID_V7);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Content-Length')).toBe(String(Buffer.byteLength('{"ok":"한글"}')));
    expect(await response.json()).toEqual({ ok: '한글' });
  });

  it('VALIDATION_ERROR body zod 실패 → 400 details.fields', async () => {
    const { withRoute } = setup();
    const handler = withRoute(
      {
        route: '/api/projects',
        auth: 'none',
        body: z.object({ title: z.string().min(1), settings: z.object({ max: z.number() }) }),
      },
      () => Promise.resolve(json(201, {})),
    );

    const response = await handler(
      new Request('http://localhost/api/projects', {
        method: 'POST',
        body: JSON.stringify({ title: '', settings: { max: 'x' } }),
      }),
      ctx(),
    );

    expect(response.status).toBe(400);
    const { error } = await readError(response);
    expect(error.code).toBe('VALIDATION_ERROR');
    const fields = z
      .array(z.object({ field: z.string(), code: z.string(), message: z.string() }))
      .parse(error.details?.fields);
    expect(fields.map((f) => f.field).sort()).toEqual(['settings.max', 'title']);
  });

  it('VALIDATION_ERROR JSON 파싱 실패 → 400', async () => {
    const { withRoute } = setup();
    const handler = withRoute(
      { route: '/api/projects', auth: 'none', body: z.object({ title: z.string() }) },
      () => Promise.resolve(json(201, {})),
    );

    const response = await handler(
      new Request('http://localhost/api/projects', { method: 'POST', body: '{not json' }),
      ctx(),
    );

    expect(response.status).toBe(400);
    expect((await readError(response)).error.code).toBe('VALIDATION_ERROR');
  });

  it('VALIDATION_ERROR params·query 파싱 결과를 handler에 전달, 실패 시 400', async () => {
    const { withRoute } = setup();
    const handler = withRoute(
      {
        route: '/api/projects/[projectId]',
        auth: 'none',
        params: z.object({ projectId: z.uuid() }),
        query: z.object({ limit: z.coerce.number().int(), tag: z.array(z.string()) }),
      },
      ({ params, query }) => Promise.resolve(json(200, { params, query })),
    );

    const ok = await handler(
      new Request('http://localhost/api/projects/x?limit=5&tag=a&tag=b'),
      ctx({ projectId: OWNER_ID }),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      params: { projectId: OWNER_ID },
      query: { limit: 5, tag: ['a', 'b'] },
    });

    const bad = await handler(
      new Request('http://localhost/api/projects/x?limit=5&tag=a&tag=b'),
      ctx({ projectId: 'nope' }),
    );
    expect(bad.status).toBe(400);
    const { error } = await readError(bad);
    expect(error.details?.fields).toEqual([expect.objectContaining({ field: 'projectId' })]);
  });

  it('UNAUTHENTICATED auth required 기본값 → 401', async () => {
    const { withRoute } = setup();
    const inner = vi.fn(() => Promise.resolve(json(200, {})));
    const handler = withRoute({ route: '/api/projects' }, inner);

    const response = await handler(new Request('http://localhost/api/projects'), ctx());

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
    expect(inner).not.toHaveBeenCalled();
  });

  it('UNAUTHENTICATED 세션 해석기가 주는 세션을 ctx.session·ctx.ownerId로 전달(D-451)', async () => {
    const resolveSession = vi.fn<ResolveSession>(() => Promise.resolve(SESSION));
    const { withRoute } = setup({ resolveSession });
    const handler = withRoute({ route: '/api/me' }, ({ ownerId, session }) =>
      Promise.resolve(json(200, { ownerId, session })),
    );
    const request = new Request('http://localhost/api/me');

    const response = await handler(request, ctx());

    expect(response.status).toBe(200);
    expect(resolveSession).toHaveBeenCalledWith(request);
    expect(await response.json()).toEqual({
      ownerId: OWNER_ID,
      session: { ...SESSION, expiresAt: SESSION.expiresAt.toISOString() },
    });
  });

  it('UNAUTHENTICATED auth none이면 세션 해석기를 부르지 않고 session·ownerId null', async () => {
    const resolveSession = vi.fn<ResolveSession>(() => Promise.resolve(SESSION));
    const { withRoute } = setup({ resolveSession });
    const handler = withRoute({ route: '/api/auth/login', auth: 'none' }, ({ ownerId, session }) =>
      Promise.resolve(json(200, { ownerId, session })),
    );

    const response = await handler(new Request('http://localhost/api/auth/login'), ctx());

    expect(response.status).toBe(200);
    expect(resolveSession).not.toHaveBeenCalled();
    expect(await response.json()).toEqual({ ownerId: null, session: null });
  });

  it('UNAUTHENTICATED 세션 해석기가 401을 던지면 handler 미호출', async () => {
    const { withRoute } = setup({
      resolveSession: () => Promise.reject(new UnauthenticatedError('UNAUTHENTICATED')),
    });
    const inner = vi.fn(() => Promise.resolve(json(200, {})));
    const handler = withRoute({ route: '/api/me' }, inner);

    const response = await handler(new Request('http://localhost/api/me'), ctx());

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
    expect(inner).not.toHaveBeenCalled();
  });

  it('GateError → 422 봉투 그대로', async () => {
    const { withRoute } = setup();
    const details = { blocks: [{ checkId: 'c1', kind: 'proper_noun' }] };
    const handler = withRoute({ route: '/api/approve', auth: 'none' }, () =>
      Promise.reject(
        new GateError('COPYRIGHT_BLOCKED', { message: '해결이 필요합니다.', details }),
      ),
    );

    const response = await handler(new Request('http://localhost/api/approve'), ctx());

    expect(response.status).toBe(422);
    const { error } = await readError(response);
    expect(error).toEqual({
      code: 'COPYRIGHT_BLOCKED',
      message: '해결이 필요합니다.',
      details,
      requestId: response.headers.get('X-Request-Id'),
    });
  });

  it('INTERNAL_ERROR handler 예외 → 500, 로그 error 레벨에 err 포함, 응답에 내부 메시지 없음', async () => {
    const { withRoute, logs } = setup();
    const handler = withRoute({ route: '/api/boom', auth: 'none' }, () =>
      Promise.reject(new Error('db password leaked in stack')),
    );

    const response = await handler(new Request('http://localhost/api/boom'), ctx());

    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain('db password');
    expect(errorBodySchema.parse(JSON.parse(text)).error.code).toBe('INTERNAL_ERROR');
    const [line] = logs();
    expect(line).toMatchObject({ level: 50, event: 'http.request', status: 500 });
    expect(line?.err).toMatchObject({ type: 'Error', message: 'db password leaked in stack' });
  });

  it('NFR-601 http.request 로그 1줄: method·route·status·durationMs·bytesOut·requestId, 쿼리 문자열 미기록', async () => {
    const { withRoute, logs } = setup();
    const handler = withRoute({ route: '/api/projects/[projectId]', auth: 'none' }, () =>
      Promise.resolve(json(200, { ok: true })),
    );

    const response = await handler(
      new Request('http://localhost/api/projects/p1?secret=shh', { method: 'GET' }),
      ctx({ projectId: 'p1' }),
    );

    const entries = logs();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: 30,
      event: 'http.request',
      method: 'GET',
      route: '/api/projects/[projectId]',
      status: 200,
      durationMs: 5,
      bytesOut: Number(response.headers.get('Content-Length')),
      requestId: response.headers.get('X-Request-Id'),
    });
    expect(JSON.stringify(entries[0])).not.toContain('secret');
    expect(JSON.stringify(entries[0])).not.toContain('?');
  });

  it('NFR-601 DomainError 4xx는 info 레벨이고 err를 남기지 않음', async () => {
    const { withRoute, logs } = setup();
    const handler = withRoute({ route: '/api/projects' }, () => Promise.resolve(json(200, {})));

    await handler(new Request('http://localhost/api/projects'), ctx());

    const [line] = logs();
    expect(line).toMatchObject({ level: 30, status: 401 });
    expect(line).not.toHaveProperty('err');
  });
});
