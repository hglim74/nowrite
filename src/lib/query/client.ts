// TanStack Query 공통 기본값(11 10.2·4.3, D-159·D-352). 쿼리별 staleTime 예외(목록 30초, 버전·보고서·요약
// Infinity 등)와 키 팩토리(`src/lib/query/keys.ts`)는 각 화면 작업이 쿼리 옵션에서 정한다.
import { QueryClient } from '@tanstack/react-query';

import { isRetryableError } from '@/lib/api-client';

export const QUERY_STALE_TIME_MS = 60_000;
export const QUERY_GC_TIME_MS = 300_000;
export const RETRY_DELAYS_MS = [1_000, 3_000] as const;

const MAX_QUERY_RETRIES = RETRY_DELAYS_MS.length;
const LAST_RETRY_DELAY_MS = 3_000;

// TanStack은 첫 실패 때 failureCount 0으로 호출한다. 0·1에서만 재시도하므로 최대 2회다.
export const shouldRetryQuery = (failureCount: number, error: unknown): boolean =>
  failureCount < MAX_QUERY_RETRIES && isRetryableError(error);

export const queryRetryDelay = (failureCount: number): number =>
  RETRY_DELAYS_MS[failureCount] ?? LAST_RETRY_DELAY_MS;

export const makeQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: QUERY_STALE_TIME_MS,
        gcTime: QUERY_GC_TIME_MS,
        // SSE가 갱신을 맡는다. 프로젝트 목록·SSE offline 예외는 해당 화면 작업이 켠다(11 10.2).
        refetchOnWindowFocus: false,
        refetchOnReconnect: true,
        retry: shouldRetryQuery,
        retryDelay: queryRetryDelay,
      },
      mutations: {
        // 변경 요청 재시도(같은 Idempotency-Key로 1회 등, 11 10.4)는 `useActionMutation`이 맡는다.
        retry: false,
      },
    },
  });
