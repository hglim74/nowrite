import 'server-only';

// 웹 검색 어댑터 진입점(01 6.2, 09 12.2). WEB_SEARCH_PROVIDER로 구현을 고르고, searchWithRetry가
// 호출 타임아웃 60초(09 5.3)·일시 오류 재시도 2회(09 5.1)를 입힌다. 최종 실패는 06 FR-402 원인으로 바꾼다:
// 타임아웃은 reason `timeout`, 그 밖의 외부 오류는 `search_failed`(D-740).
import type { Env } from '@/server/config/env';
import { ExternalError, NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import type { Clock } from '@/server/lib/clock';
import type { LlmClient } from '@/server/llm/client';
import { type RetryLogger, retryTransient } from '@/server/llm/retry';

import { ClaudeWebSearchProvider } from './claude-web-search';
import { FakeWebSearchProvider } from './fake';
import {
  WEB_SEARCH_CALL_TIMEOUT_MS,
  WEB_SEARCH_MAX_RETRIES,
  type WebSearchProvider,
  type WebSearchResult,
  type WebSearchSearchOptions,
} from './types';

export interface CreateWebSearchProviderOptions {
  env: Pick<Env, 'WEB_SEARCH_PROVIDER'>;
  // claude 구현이 쓰는 LLM 클라이언트(재시도 없이 감싼 것)
  llm: LlmClient;
  clock?: Clock;
}

export function createWebSearchProvider({
  env,
  llm,
  clock,
}: CreateWebSearchProviderOptions): WebSearchProvider {
  switch (env.WEB_SEARCH_PROVIDER) {
    case 'claude':
      return new ClaudeWebSearchProvider(llm);
    case 'fake':
      return new FakeWebSearchProvider(clock === undefined ? {} : { clock });
  }
}

export interface SearchWithRetryDeps {
  clock: Clock;
  logger: RetryLogger;
  random?: () => number;
  timeoutMs?: number;
  maxRetries?: number;
}

// 1회 호출 + 시계 기반 타임아웃. 타임아웃은 일시 오류(reason timeout)로 바꿔 재시도 대상으로 둔다.
async function searchOnce(
  provider: WebSearchProvider,
  query: string,
  opts: WebSearchSearchOptions,
  clock: Clock,
  timeoutMs: number,
): Promise<WebSearchResult> {
  const local = new AbortController();
  const state = { timedOut: false };
  const timer = clock.sleep(timeoutMs, local.signal).then(
    () => {
      state.timedOut = true;
      local.abort(new RetryableExternalError('timeout'));
    },
    () => undefined,
  );
  try {
    return await provider.search(query, {
      ...opts,
      signal: AbortSignal.any([opts.signal, local.signal]),
    });
  } catch (error) {
    if (state.timedOut && !opts.signal.aborted) {
      throw new RetryableExternalError('timeout', { original: error });
    }
    throw error;
  } finally {
    local.abort();
    await timer;
  }
}

export async function searchWithRetry(
  provider: WebSearchProvider,
  query: string,
  opts: WebSearchSearchOptions,
  deps: SearchWithRetryDeps,
): Promise<WebSearchResult> {
  const { clock, logger } = deps;
  try {
    return await retryTransient(
      async () => {
        const startedAt = clock.now();
        const result = await searchOnce(
          provider,
          query,
          opts,
          clock,
          deps.timeoutMs ?? WEB_SEARCH_CALL_TIMEOUT_MS,
        );
        // 12-nfr 7.2: 질의 원문은 남기지 않는다
        logger.info(
          {
            event: 'web_search.call',
            jobId: opts.jobId,
            provider: provider.name,
            queryLength: query.length,
            hits: result.hits.length,
            durationMs: clock.now() - startedAt,
          },
          'web search finished',
        );
        return result;
      },
      {
        clock,
        logger,
        signal: opts.signal,
        maxRetries: deps.maxRetries ?? WEB_SEARCH_MAX_RETRIES,
        event: 'web_search.retry',
        logContext: { jobId: opts.jobId, provider: provider.name },
        ...(deps.random === undefined ? {} : { random: deps.random }),
      },
    );
  } catch (error) {
    if (opts.signal.aborted || !(error instanceof ExternalError)) throw error;
    if (error.reason === 'timeout') throw error;
    throw new NonRetryableExternalError('search_failed', {
      original: error,
      ...(error.status === undefined ? {} : { status: error.status }),
      details: { reason: error.reason },
    });
  }
}

export {
  ClaudeWebSearchProvider,
  extractWebSearchHits,
  WEB_SEARCH_MAX_TOKENS,
} from './claude-web-search';
export { FakeWebSearchProvider, type FakeWebSearchCall, type FakeWebSearchStep } from './fake';
export {
  WEB_SEARCH_CALL_TIMEOUT_MS,
  WEB_SEARCH_MAX_RETRIES,
  WEB_SEARCH_MAX_USES,
  WEB_SEARCH_SNIPPET_MAX,
  WEB_SEARCH_TOOL_VERSION,
  type WebSearchHit,
  type WebSearchProvider,
  type WebSearchResult,
  type WebSearchSearchOptions,
} from './types';
