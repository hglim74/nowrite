// 모든 /api 핸들러가 쓰는 공통 래퍼(01 7.3, 08 1.3·1.5, D-262). 기본 인스턴스는 auth 세션 해석기를 쓴다(T-106, D-451).
// Origin·본문 크기는 T-107이 얹는다.
import { connection } from 'next/server';
import { uuidv7 } from 'uuidv7';
import type { z } from 'zod';

import { resolveSession as resolveAuthSession, type SessionUser } from '@/server/domain/auth';
import { UnauthenticatedError, ValidationError } from '@/server/errors';
import { logger as defaultLogger, type Logger } from '@/server/infra/logger';

import { errorHeaders, fromZodError, toErrorResponse } from './errors';

export type AuthMode = 'none' | 'required';

// 쿠키로 찾은 유효 세션(D-451).
export type Session = SessionUser;

export type ResolveSession = (request: Request) => Promise<Session>;

// 해석기를 주입하지 않은 createWithRoute의 안전한 기본값. 항상 401(D-262).
export const rejectAllSessions: ResolveSession = () =>
  Promise.reject(new UnauthenticatedError('UNAUTHENTICATED'));

type Schema = z.ZodType | undefined;
type Parsed<S extends Schema> = S extends z.ZodType ? z.output<S> : undefined;

export interface RouteOptions<
  A extends AuthMode,
  P extends Schema,
  Q extends Schema,
  B extends Schema,
> {
  // 로그용 라우트 패턴(예: `/api/projects/[projectId]`). Next.js가 패턴을 주지 않는다(D-262).
  route: string;
  auth?: A;
  params?: P;
  query?: Q;
  body?: B;
}

export interface RouteContext<
  A extends AuthMode,
  P extends Schema,
  Q extends Schema,
  B extends Schema,
> {
  request: Request;
  requestId: string;
  params: Parsed<P>;
  query: Parsed<Q>;
  body: Parsed<B>;
  ownerId: A extends 'required' ? string : null;
  session: A extends 'required' ? Session : null;
  logger: Logger;
}

export interface NextRouteContext {
  params: Promise<Record<string, string | string[]>>;
}

export type RouteHandler = (request: Request, ctx: NextRouteContext) => Promise<Response>;

export function json(status: number, body: unknown, init: ResponseInit = {}): Response {
  const text = JSON.stringify(body);
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Content-Length', String(Buffer.byteLength(text, 'utf8')));
  return new Response(text, { ...init, status, headers });
}

// 같은 키가 여러 번 오면 배열로 모은다.
function searchParamsToObject(params: URLSearchParams): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  for (const [key, value] of params) {
    const prev = result[key];
    if (prev === undefined) result[key] = value;
    else result[key] = Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  return result;
}

async function parseWith(schema: Schema, input: unknown): Promise<unknown> {
  if (schema === undefined) return undefined;
  const result = await schema.safeParseAsync(input);
  if (!result.success) throw fromZodError(result.error);
  return result.data;
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return (await request.json()) as unknown;
  } catch (error) {
    // 본문 원문은 details·로그에 넣지 않는다(01 7.5).
    throw new ValidationError('VALIDATION_ERROR', {
      details: { fields: [{ field: '', code: 'invalid_json', message: 'JSON 본문이 아닙니다.' }] },
      cause: error,
    });
  }
}

// Response.redirect 등은 헤더가 불변이라 새 Response로 감싼다.
function withCommonHeaders(response: Response, requestId: string): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Request-Id', requestId);
  headers.set('Cache-Control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// 스트리밍(SSE 등)처럼 길이를 미리 모르면 null.
function contentLength(response: Response): number | null {
  const value = response.headers.get('Content-Length');
  if (value === null) return null;
  const bytes = Number(value);
  return Number.isFinite(bytes) ? bytes : null;
}

export interface WithRouteDeps {
  logger?: Logger;
  resolveSession?: ResolveSession;
  // 밀리초 단조 시계
  now?: () => number;
}

export function createWithRoute({
  logger = defaultLogger,
  resolveSession = rejectAllSessions,
  now = () => performance.now(),
}: WithRouteDeps = {}) {
  return function withRoute<
    A extends AuthMode = 'required',
    P extends Schema = undefined,
    Q extends Schema = undefined,
    B extends Schema = undefined,
  >(
    options: RouteOptions<A, P, Q, B>,
    handler: (ctx: RouteContext<A, P, Q, B>) => Promise<Response>,
  ): RouteHandler {
    const { route, auth = 'required' } = options;

    return async (request, nextCtx) => {
      await connection();
      const requestId = uuidv7();
      const startedAt = now();
      const child = logger.child({ requestId });

      let response: Response;
      let failure: unknown;
      try {
        const session = auth === 'required' ? await resolveSession(request) : null;
        const params = await parseWith(options.params, await nextCtx.params);
        const query = await parseWith(
          options.query,
          searchParamsToObject(new URL(request.url).searchParams),
        );
        const body = await parseWith(
          options.body,
          options.body === undefined ? undefined : await readJsonBody(request),
        );
        response = await handler({
          request,
          requestId,
          params: params as Parsed<P>,
          query: query as Parsed<Q>,
          body: body as Parsed<B>,
          ownerId: (session?.ownerId ?? null) as RouteContext<A, P, Q, B>['ownerId'],
          session: session as RouteContext<A, P, Q, B>['session'],
          logger: child,
        });
      } catch (error) {
        failure = error;
        const { status, body } = toErrorResponse(error, requestId);
        response = json(status, body, { headers: errorHeaders(error) });
      }

      response = withCommonHeaders(response, requestId);

      // 12-nfr 7.2: 쿼리 문자열은 남기지 않고 라우트 패턴만 남긴다.
      const fields = {
        event: 'http.request',
        method: request.method,
        route,
        status: response.status,
        durationMs: Math.round(now() - startedAt),
        bytesOut: contentLength(response),
      };
      if (response.status >= 500) {
        child.error(failure === undefined ? fields : { ...fields, err: failure }, 'http request');
      } else {
        child.info(fields, 'http request');
      }
      return response;
    };
  };
}

export const withRoute = createWithRoute({
  resolveSession: (request) => resolveAuthSession(request),
});
