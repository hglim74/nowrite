import { Writable } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { GateError, RateLimitError, UnauthenticatedError } from '@/server/errors';
import { createLogger } from '@/server/infra/logger';
import { createWithRoute, json, MAX_BODY_BYTES, type ResolveSession } from '@/server/http/route';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const OWNER_ID = '0194d6f2-0000-7000-8000-0000000000aa';
const SESSION = {
  sessionId: '0194d6f2-0000-7000-8000-0000000000bb',
  ownerId: OWNER_ID,
  loginId: 'owner',
  expiresAt: new Date('2027-01-06T00:00:00.000Z'),
};
const ORIGIN = 'http://localhost';
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

const setup = ({
  resolveSession,
  allowedOrigin = ORIGIN,
}: { resolveSession?: ResolveSession; allowedOrigin?: string | null } = {}) => {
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
  const withRoute = createWithRoute({
    logger,
    now,
    ...(resolveSession && { resolveSession }),
    ...(allowedOrigin !== null && { allowedOrigin }),
  });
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

  it('S-01 D-704 핸들러가 정한 Cache-Control(SSE no-cache, no-transform)은 덮어쓰지 않는다', async () => {
    const { withRoute } = setup();
    const handler = withRoute({ route: '/api/sse', auth: 'none' }, () =>
      Promise.resolve(
        new Response('retry: 3000\n\n', {
          headers: { 'Cache-Control': 'no-cache, no-transform' },
        }),
      ),
    );

    const response = await handler(new Request('http://localhost/api/sse'), ctx());

    expect(response.headers.get('Cache-Control')).toBe('no-cache, no-transform');
    expect(response.headers.get('X-Request-Id')).toMatch(UUID_V7);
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
        headers: { Origin: ORIGIN },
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
      new Request('http://localhost/api/projects', {
        method: 'POST',
        headers: { Origin: ORIGIN },
        body: '{not json',
      }),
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

describe('withRoute Origin 검사(08 1.3·1.4, NFR-406, D-633)', () => {
  const post = (headers: Record<string, string> = {}, method = 'POST') =>
    new Request('http://localhost/api/projects', { method, headers });

  const setupHandler = (options: Parameters<typeof setup>[0] = {}, auth?: 'none') => {
    const { withRoute } = setup(options);
    const handler = vi.fn(() => Promise.resolve(json(200, { ok: true })));
    return {
      handler,
      route: withRoute({ route: '/api/projects', ...(auth && { auth }) }, handler),
    };
  };
  const withSession = { resolveSession: () => Promise.resolve(SESSION) };

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'NFR-406 FORBIDDEN 다른 출처 %s → 403, handler 미호출',
    async (method) => {
      const { route, handler } = setupHandler(withSession);

      const response = await route(post({ Origin: 'http://evil.example' }, method), ctx());

      expect(response.status).toBe(403);
      expect((await readError(response)).error.code).toBe('FORBIDDEN');
      expect(handler).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['누락', {}],
    ['null', { Origin: 'null' }],
    ['포트 다름', { Origin: 'http://localhost:3001' }],
    ['스킴 다름', { Origin: 'https://localhost' }],
  ])('NFR-406 FORBIDDEN Origin %s → 403', async (_label, headers: Record<string, string>) => {
    const { route } = setupHandler(withSession);

    const response = await route(post(headers), ctx());

    expect(response.status).toBe(403);
    expect((await readError(response)).error.code).toBe('FORBIDDEN');
  });

  it('NFR-406 같은 출처 POST → handler 실행, ownerId 전달', async () => {
    const { route, handler } = setupHandler(withSession);

    const response = await route(post({ Origin: ORIGIN }), ctx());

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(expect.objectContaining({ ownerId: OWNER_ID }));
  });

  it.each(['GET', 'HEAD', 'OPTIONS'])(
    'NFR-406 %s는 Origin이 달라도 검사하지 않음',
    async (method) => {
      const { route } = setupHandler(withSession);

      const response = await route(post({ Origin: 'http://evil.example' }, method), ctx());

      expect(response.status).toBe(200);
    },
  );

  it('08 1.4 UNAUTHENTICATED 무세션 + 다른 출처 → 401이 403보다 먼저', async () => {
    const { route } = setupHandler();

    const response = await route(post({ Origin: 'http://evil.example' }), ctx());

    expect(response.status).toBe(401);
    expect((await readError(response)).error.code).toBe('UNAUTHENTICATED');
  });

  it('08 1.4 FORBIDDEN 다른 출처 → body zod 검증보다 먼저 403', async () => {
    const { withRoute } = setup(withSession);
    const route = withRoute({ route: '/api/projects', body: z.object({ title: z.string() }) }, () =>
      Promise.resolve(json(201, {})),
    );

    const response = await route(
      new Request('http://localhost/api/projects', {
        method: 'POST',
        headers: { Origin: 'http://evil.example' },
        body: '{not json',
      }),
      ctx(),
    );

    expect(response.status).toBe(403);
  });

  it("NFR-406 FORBIDDEN auth:'none' POST(A-01 로그인 CSRF)도 다른 출처면 403", async () => {
    const { route, handler } = setupHandler({}, 'none');

    const response = await route(post({ Origin: 'http://evil.example' }), ctx());

    expect(response.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });

  it('NFR-406 FORBIDDEN allowedOrigin 미주입 createWithRoute → 같은 출처여도 상태 변경 403', async () => {
    const { route } = setupHandler({ ...withSession, allowedOrigin: null });

    const rejected = await route(post({ Origin: ORIGIN }), ctx());
    const read = await route(post({}, 'GET'), ctx());

    expect(rejected.status).toBe(403);
    expect(read.status).toBe(200);
  });
});

describe('withRoute 본문 크기 제한(08 1.4, 12 5.4, NFR-405, D-172·D-634)', () => {
  const bodySchema = z.object({ text: z.string() });

  // Content-Length 없이 청크로 흘려보내는 본문. 요청받을 때만 청크를 내준다.
  const streamOf = (chunks: Uint8Array[]) => {
    const queue = [...chunks];
    return new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          const next = queue.shift();
          if (next === undefined) controller.close();
          else controller.enqueue(next);
        },
      },
      { highWaterMark: 0 },
    );
  };

  const request = (
    body: BodyInit,
    {
      headers = {},
      path = '/api/projects',
    }: { headers?: Record<string, string>; path?: string } = {},
  ) =>
    new Request(`http://localhost${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, ...headers },
      body,
      duplex: 'half',
    } as RequestInit);

  // 바이트 수가 정확히 n인 유효 JSON `{"text":"aaa…"}`
  const jsonOfBytes = (n: number) => JSON.stringify({ text: 'a'.repeat(n - '{"text":""}'.length) });

  const setupBodyRoute = (options: Parameters<typeof setup>[0] = {}) => {
    const { withRoute } = setup(options);
    const handler = vi.fn(() => Promise.resolve(json(201, { ok: true })));
    return {
      handler,
      route: withRoute(
        {
          route: '/api/projects/[projectId]',
          auth: 'none',
          params: z.object({ projectId: z.uuid() }),
          body: bodySchema,
        },
        handler,
      ),
    };
  };

  it('NFR-405 D-172 PAYLOAD_TOO_LARGE 상수는 1MiB', () => {
    expect(MAX_BODY_BYTES).toBe(1024 * 1024);
  });

  it('NFR-405 D-172 PAYLOAD_TOO_LARGE Content-Length 1048577 → 413, 본문을 읽지 않음', async () => {
    const { route, handler } = setupBodyRoute();
    const pull = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });

    const response = await route(
      request(body, { headers: { 'Content-Length': String(MAX_BODY_BYTES + 1) } }),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(413);
    expect((await readError(response)).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(handler).not.toHaveBeenCalled();
    expect(pull).not.toHaveBeenCalled();
  });

  it('NFR-405 D-172 PAYLOAD_TOO_LARGE body 스키마 없는 라우트도 Content-Length 초과면 413', async () => {
    const { withRoute } = setup();
    const route = withRoute({ route: '/api/x', auth: 'none' }, () =>
      Promise.resolve(json(200, {})),
    );

    const response = await route(
      request(streamOf([]), { headers: { 'Content-Length': String(MAX_BODY_BYTES + 1) } }),
      ctx(),
    );

    expect(response.status).toBe(413);
  });

  it('NFR-405 D-172 PAYLOAD_TOO_LARGE Content-Length 없이 스트림 1MiB+1B → 413, 읽기 취소', async () => {
    const { route, handler } = setupBodyRoute();
    const cancel = vi.fn();
    const chunk = new Uint8Array(64 * 1024).fill(0x61);
    let pulled = 0;
    // 끝나지 않는 스트림. 상한을 넘으면 읽기를 취소해야 응답이 나온다.
    const endless = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += chunk.byteLength;
          controller.enqueue(chunk);
        },
        cancel,
      },
      { highWaterMark: 0 },
    );

    const response = await route(request(endless), ctx({ projectId: OWNER_ID }));

    expect(response.status).toBe(413);
    expect((await readError(response)).error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(handler).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalled();
    expect(pulled).toBeLessThanOrEqual(MAX_BODY_BYTES + 2 * chunk.byteLength);
  });

  it('NFR-405 D-172 정확히 1MiB 유효 JSON → 413 아님, handler 실행', async () => {
    const { route, handler } = setupBodyRoute();
    const text = jsonOfBytes(MAX_BODY_BYTES);
    expect(Buffer.byteLength(text)).toBe(MAX_BODY_BYTES);

    const response = await route(
      request(streamOf([new TextEncoder().encode(text)])),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(201);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('NFR-405 D-172 PAYLOAD_TOO_LARGE 거짓 Content-Length(작게 선언)여도 실제 바이트로 413', async () => {
    const { route } = setupBodyRoute();

    const response = await route(
      request(streamOf([new Uint8Array(MAX_BODY_BYTES + 1).fill(0x61)]), {
        headers: { 'Content-Length': '10' },
      }),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(413);
  });

  it('08 1.4 FORBIDDEN 다른 출처 + 대용량 → 403이 413보다 먼저', async () => {
    const { route } = setupBodyRoute();

    const response = await route(
      request(streamOf([]), {
        headers: { Origin: 'http://evil.example', 'Content-Length': String(MAX_BODY_BYTES + 1) },
      }),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(403);
  });

  it('08 1.4 PAYLOAD_TOO_LARGE 대용량 + 잘못된 params → 413이 400보다 먼저', async () => {
    const { route } = setupBodyRoute();

    const response = await route(
      request(streamOf([new Uint8Array(MAX_BODY_BYTES + 1).fill(0x61)])),
      ctx({ projectId: 'nope' }),
    );

    expect(response.status).toBe(413);
  });

  it('VALIDATION_ERROR 잘못된 UTF-8 본문 → 400 invalid_json', async () => {
    const { route } = setupBodyRoute();

    const response = await route(
      request(streamOf([new Uint8Array([0x7b, 0xff, 0xfe, 0x7d])])),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(400);
    const { error } = await readError(response);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.details?.fields).toEqual([expect.objectContaining({ code: 'invalid_json' })]);
  });

  it('VALIDATION_ERROR 빈 본문 → 400 invalid_json', async () => {
    const { route } = setupBodyRoute();

    const response = await route(
      new Request('http://localhost/api/projects', { method: 'POST', headers: { Origin: ORIGIN } }),
      ctx({ projectId: OWNER_ID }),
    );

    expect(response.status).toBe(400);
    expect((await readError(response)).error.details?.fields).toEqual([
      expect.objectContaining({ code: 'invalid_json' }),
    ]);
  });
});
