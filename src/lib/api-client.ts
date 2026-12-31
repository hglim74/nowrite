// 브라우저 → API 공통 요청 함수(11 10.4). 공통 에러 형식(08 1.5)을 `ApiError`로 바꿔 throw한다.
// lib-pure 규칙 때문에 서버 `ErrorBody`·`ErrorCode`를 import하지 않고 같은 구조를 여기서 검증한다(D-351).
import { z } from 'zod';

// zod 4는 첫 객체 파싱 때 `Function("")`로 eval 가능 여부를 떠보는데, nonce CSP(12 5.2, `'unsafe-eval'` 없음)에서는
// 이 시도가 CSP 위반으로 보고된다. 브라우저 번들의 zod 진입점인 이 모듈에서 JIT를 끈다(D-646).
z.config({ jitless: true });

export const DEFAULT_TIMEOUT_MS = 30_000;

// 에러 스키마가 아닌 비 2xx 응답(프록시 HTML 등)에 쓰는 클라이언트 전용 코드. 08 6.1 카탈로그에는 없다(D-351).
export const UNEXPECTED_RESPONSE = 'UNEXPECTED_RESPONSE';

const UNEXPECTED_SERVER_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';
const UNEXPECTED_CLIENT_MESSAGE = '요청을 처리할 수 없습니다.';

export const apiErrorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;

export class ApiError extends Error {
  override readonly name = 'ApiError';
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;
  readonly requestId: string;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown> | undefined;
    requestId: string;
  }) {
    super(init.message);
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.requestId = init.requestId;
  }
}

export type NetworkErrorKind = 'offline' | 'timeout';

const NETWORK_MESSAGES: Record<NetworkErrorKind, string> = {
  offline: '서버에 연결할 수 없습니다. 네트워크 상태를 확인하세요.',
  timeout: '응답이 늦어지고 있습니다. 다시 시도하세요.',
};

export class NetworkError extends Error {
  override readonly name = 'NetworkError';
  readonly kind: NetworkErrorKind;

  constructor(kind: NetworkErrorKind, options?: { cause?: unknown }) {
    super(NETWORK_MESSAGES[kind], options);
    this.kind = kind;
  }
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface ApiFetchOptions {
  method?: HttpMethod;
  body?: unknown;
  // 키 생성과 같은 키 재시도는 호출자(`useActionMutation`)가 맡는다(11 10.4, D-351).
  idempotencyKey?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const safeJsonParse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const unexpectedResponse = (response: Response): ApiError =>
  new ApiError({
    status: response.status,
    code: UNEXPECTED_RESPONSE,
    message: response.status >= 500 ? UNEXPECTED_SERVER_MESSAGE : UNEXPECTED_CLIENT_MESSAGE,
    requestId: response.headers.get('X-Request-Id') ?? '',
  });

const toApiError = (response: Response, text: string): ApiError => {
  const parsed = apiErrorBodySchema.safeParse(safeJsonParse(text));
  if (parsed.success) {
    const { code, message, details, requestId } = parsed.data.error;
    return new ApiError({ status: response.status, code, message, details, requestId });
  }
  return unexpectedResponse(response);
};

export const apiFetch = async <T>(path: string, options: ApiFetchOptions = {}): Promise<T> => {
  const { method = 'GET', body, idempotencyKey, signal, timeoutMs = DEFAULT_TIMEOUT_MS } = options;

  const headers = new Headers();
  if (body !== undefined) headers.set('Content-Type', 'application/json');
  if (idempotencyKey !== undefined) headers.set('Idempotency-Key', idempotencyKey);

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combined = signal === undefined ? timeoutSignal : AbortSignal.any([signal, timeoutSignal]);

  // 호출자 abort는 원래 에러를 그대로 던지고, 시간 초과와 그 밖의 fetch 실패만 NetworkError로 바꾼다.
  const toNetworkError = (error: unknown): unknown => {
    if (signal?.aborted === true) return error;
    if (timeoutSignal.aborted) return new NetworkError('timeout', { cause: error });
    return new NetworkError('offline', { cause: error });
  };

  let response: Response;
  let text: string;
  try {
    response = await fetch(path, {
      method,
      headers,
      signal: combined,
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    text = await response.text();
  } catch (error) {
    throw toNetworkError(error);
  }

  if (!response.ok) throw toApiError(response, text);
  if (response.status === 204 || text === '') return undefined as T;
  // 2xx인데 JSON이 아니면(프록시 오류 페이지 등) 에러 응답과 같은 방식으로 처리한다.
  const data = safeJsonParse(text);
  if (data === undefined) throw unexpectedResponse(response);
  return data as T;
};

// GET 자동 재시도 대상: 네트워크 오류와 5xx만(11 4.3). 4xx는 다시 보내도 결과가 같다.
export const isRetryableError = (error: unknown): boolean =>
  error instanceof NetworkError || (error instanceof ApiError && error.status >= 500);
