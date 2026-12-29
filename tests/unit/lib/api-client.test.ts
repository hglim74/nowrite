import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ApiError,
  NetworkError,
  UNEXPECTED_RESPONSE,
  apiFetch,
  isRetryableError,
} from '@/lib/api-client';

const REQUEST_ID = '0194d6f2-0000-7000-8000-0000000000aa';

const jsonResponse = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const stubFetch = (impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => {
  const fetchMock = vi.fn(impl);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

// 요청 signal이 abort될 때까지 응답하지 않는 fetch(시간 초과·호출자 취소 재현용)
const hangingFetch = (_input: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      reject(init.signal?.reason as Error);
    });
  });

const catchError = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('예외가 발생하지 않았습니다');
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('apiFetch 에러 변환(11 10.4)', () => {
  it('T-009 VALIDATION_ERROR 400 에러 본문 → ApiError code·message·details.fields·requestId·status 보존', async () => {
    const fields = [{ field: 'title', code: 'too_small', message: '제목을 입력하세요.' }];
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(400, {
          error: {
            code: 'VALIDATION_ERROR',
            message: '입력값을 확인하세요.',
            details: { fields },
            requestId: REQUEST_ID,
          },
        }),
      ),
    );

    const error = await catchError(apiFetch('/api/projects', { method: 'POST', body: {} }));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      name: 'ApiError',
      status: 400,
      code: 'VALIDATION_ERROR',
      message: '입력값을 확인하세요.',
      details: { fields },
      requestId: REQUEST_ID,
    });
  });

  it('T-009 UNAUTHENTICATED 401 → ApiError status 401', async () => {
    stubFetch(() =>
      Promise.resolve(
        jsonResponse(401, {
          error: {
            code: 'UNAUTHENTICATED',
            message: '로그인이 필요합니다.',
            requestId: REQUEST_ID,
          },
        }),
      ),
    );

    const error = await catchError(apiFetch('/api/projects'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 401, code: 'UNAUTHENTICATED', details: undefined });
  });

  it('T-009 JSON 아닌 502 응답 → ApiError UNEXPECTED_RESPONSE, X-Request-Id 사용', async () => {
    stubFetch(() =>
      Promise.resolve(
        new Response('<html>Bad Gateway</html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html', 'X-Request-Id': REQUEST_ID },
        }),
      ),
    );

    const error = await catchError(apiFetch('/api/projects'));

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 502,
      code: UNEXPECTED_RESPONSE,
      message: '요청을 처리하지 못했습니다. 다시 시도하세요.',
      requestId: REQUEST_ID,
    });
  });

  it('T-009 에러 스키마가 아닌 404 JSON, X-Request-Id 없음 → UNEXPECTED_RESPONSE, requestId 빈 문자열', async () => {
    stubFetch(() => Promise.resolve(jsonResponse(404, { message: 'not found' })));

    const error = await catchError(apiFetch('/api/unknown'));

    expect(error).toMatchObject({
      status: 404,
      code: UNEXPECTED_RESPONSE,
      message: '요청을 처리할 수 없습니다.',
      requestId: '',
    });
  });

  it('T-009 JSON 아닌 200 응답 → ApiError UNEXPECTED_RESPONSE', async () => {
    stubFetch(() => Promise.resolve(new Response('<html></html>', { status: 200 })));

    const error = await catchError(apiFetch('/api/projects'));

    expect(error).toMatchObject({ status: 200, code: UNEXPECTED_RESPONSE });
  });
});

describe('apiFetch 네트워크 오류', () => {
  it('T-009 fetch 거부 → NetworkError offline', async () => {
    stubFetch(() => Promise.reject(new TypeError('fetch failed')));

    const error = await catchError(apiFetch('/api/projects'));

    expect(error).toBeInstanceOf(NetworkError);
    expect(error).toMatchObject({ name: 'NetworkError', kind: 'offline' });
  });

  it('T-009 응답 시간 초과 → NetworkError timeout', async () => {
    stubFetch(hangingFetch);

    const error = await catchError(apiFetch('/api/projects', { timeoutMs: 10 }));

    expect(error).toBeInstanceOf(NetworkError);
    expect(error).toMatchObject({ kind: 'timeout' });
  });

  it('T-009 호출자 abort → NetworkError로 바꾸지 않고 원래 AbortError 전달', async () => {
    stubFetch(hangingFetch);
    const controller = new AbortController();

    const promise = catchError(apiFetch('/api/projects', { signal: controller.signal }));
    controller.abort();
    const error = await promise;

    expect(error).not.toBeInstanceOf(NetworkError);
    expect(error).toMatchObject({ name: 'AbortError' });
  });
});

describe('apiFetch 정상 응답·요청 헤더', () => {
  it('T-009 200 JSON → 파싱한 본문 반환', async () => {
    stubFetch(() => Promise.resolve(jsonResponse(200, { items: [1, 2] })));

    await expect(apiFetch<{ items: number[] }>('/api/projects')).resolves.toEqual({
      items: [1, 2],
    });
  });

  it('T-009 204 → undefined', async () => {
    stubFetch(() => Promise.resolve(new Response(null, { status: 204 })));

    await expect(apiFetch('/api/projects/1', { method: 'DELETE' })).resolves.toBeUndefined();
  });

  it('T-009 본문 있는 요청 → Content-Type JSON·직렬화 본문 전송, 본문 없으면 Content-Type 없음', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse(200, {})));

    await apiFetch('/api/projects', { method: 'POST', body: { title: '제목' } });
    await apiFetch('/api/projects');

    const [postInit, getInit] = fetchMock.mock.calls.map(([, init]) => init);
    expect(postInit?.method).toBe('POST');
    expect(postInit?.body).toBe(JSON.stringify({ title: '제목' }));
    expect(new Headers(postInit?.headers).get('Content-Type')).toBe('application/json');
    expect(getInit?.method).toBe('GET');
    expect(getInit?.body).toBeUndefined();
    expect(new Headers(getInit?.headers).has('Content-Type')).toBe(false);
  });

  it('T-009 idempotencyKey 지정 시에만 Idempotency-Key 헤더 전송', async () => {
    const fetchMock = stubFetch(() => Promise.resolve(jsonResponse(202, {})));
    const key = '0194d6f2-0000-7000-8000-0000000000bb';

    await apiFetch('/api/projects/1/jobs', { method: 'POST', body: {}, idempotencyKey: key });
    await apiFetch('/api/projects/1', { method: 'PATCH', body: {} });

    const [withKey, withoutKey] = fetchMock.mock.calls.map(
      ([, init]) => new Headers(init?.headers),
    );
    expect(withKey?.get('Idempotency-Key')).toBe(key);
    expect(withoutKey?.has('Idempotency-Key')).toBe(false);
  });
});

describe('isRetryableError(11 4.3)', () => {
  const apiError = (status: number) =>
    new ApiError({ status, code: 'X', message: 'x', requestId: REQUEST_ID });

  it('T-009 isRetryableError 네트워크·5xx만 true, 4xx false', () => {
    expect(isRetryableError(new NetworkError('offline'))).toBe(true);
    expect(isRetryableError(new NetworkError('timeout'))).toBe(true);
    expect(isRetryableError(apiError(500))).toBe(true);
    expect(isRetryableError(apiError(503))).toBe(true);
    expect(isRetryableError(apiError(400))).toBe(false);
    expect(isRetryableError(apiError(409))).toBe(false);
    expect(isRetryableError(new Error('other'))).toBe(false);
  });
});
