import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiError, NetworkError } from '@/lib/api-client';
import {
  QUERY_GC_TIME_MS,
  QUERY_STALE_TIME_MS,
  makeQueryClient,
  queryRetryDelay,
  shouldRetryQuery,
} from '@/lib/query/client';

const REQUEST_ID = '0194d6f2-0000-7000-8000-0000000000bb';

const apiError = (status: number, code: string) =>
  new ApiError({ status, code, message: '실패', requestId: REQUEST_ID });

afterEach(() => {
  vi.useRealTimers();
});

describe('makeQueryClient', () => {
  it('T-009 D-159 쿼리 기본값 → staleTime 60초·gcTime 5분·focus 재조회 끔·reconnect 재조회 켬', () => {
    const queries = makeQueryClient().getDefaultOptions().queries;

    expect(QUERY_STALE_TIME_MS).toBe(60_000);
    expect(QUERY_GC_TIME_MS).toBe(300_000);
    expect(queries?.staleTime).toBe(60_000);
    expect(queries?.gcTime).toBe(300_000);
    expect(queries?.refetchOnWindowFocus).toBe(false);
    expect(queries?.refetchOnReconnect).toBe(true);
  });

  it('T-009 GET 재시도 판정 → 네트워크·5xx만 최대 2회, 4xx 재시도 없음', () => {
    const offline = new NetworkError('offline');

    expect(shouldRetryQuery(0, offline)).toBe(true);
    expect(shouldRetryQuery(1, new NetworkError('timeout'))).toBe(true);
    expect(shouldRetryQuery(2, offline)).toBe(false);
    expect(shouldRetryQuery(0, apiError(503, 'INTERNAL_ERROR'))).toBe(true);
    expect(shouldRetryQuery(0, apiError(400, 'VALIDATION_ERROR'))).toBe(false);
    expect(shouldRetryQuery(0, apiError(401, 'UNAUTHENTICATED'))).toBe(false);
    expect(shouldRetryQuery(0, apiError(404, 'NOT_FOUND'))).toBe(false);
    expect(shouldRetryQuery(0, new Error('unknown'))).toBe(false);
  });

  it('T-009 재시도 간격 → 1초·3초', () => {
    expect(queryRetryDelay(0)).toBe(1_000);
    expect(queryRetryDelay(1)).toBe(3_000);
    expect(queryRetryDelay(5)).toBe(3_000);
  });

  it('T-009 5xx 쿼리 → 1초·3초 뒤 2회 재시도 후 ApiError로 실패', async () => {
    vi.useFakeTimers();
    const client = makeQueryClient();
    const queryFn = vi.fn(() => Promise.reject(apiError(500, 'INTERNAL_ERROR')));

    const result = client.query({ queryKey: ['t-009-5xx'], queryFn });
    const settled = expect(result).rejects.toBeInstanceOf(ApiError);

    await vi.advanceTimersByTimeAsync(0);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(queryFn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(queryFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(queryFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(queryFn).toHaveBeenCalledTimes(3);
    await settled;
  });

  it('T-009 VALIDATION_ERROR 4xx 쿼리 → 재시도 없이 바로 실패', async () => {
    const client = makeQueryClient();
    const queryFn = vi.fn(() => Promise.reject(apiError(400, 'VALIDATION_ERROR')));

    await expect(client.query({ queryKey: ['t-009-4xx'], queryFn })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('T-009 변경 요청 네트워크 오류 → 자동 재시도 없음', async () => {
    const client = makeQueryClient();
    const mutationFn = vi.fn(() => Promise.reject(new NetworkError('offline')));

    expect(client.getDefaultOptions().mutations?.retry).toBe(false);
    const mutation = client.getMutationCache().build(client, { mutationFn });
    await expect(mutation.execute(undefined)).rejects.toBeInstanceOf(NetworkError);
    expect(mutationFn).toHaveBeenCalledTimes(1);
  });
});
