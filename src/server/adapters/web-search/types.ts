import 'server-only';

// 웹 검색 어댑터 인터페이스(01 6.2, 09 12.2, D-09·D-132). 구현은 WEB_SEARCH_PROVIDER로 고른다(index.ts).
import type { WebSearchHit } from '@/db/schema/json-types';
import type { LlmUsage } from '@/server/llm/client';

export type { WebSearchHit };

export interface WebSearchResult {
  hits: WebSearchHit[];
  provider: string;
  // 검색을 수행한 응답 모델. fake는 null
  model: string | null;
  searchedAt: string;
  // 검색 호출의 토큰·webSearchRequests(J5 usage 합산용). fake는 null
  usage: LlmUsage | null;
}

export interface WebSearchSearchOptions {
  maxResults: number;
  signal: AbortSignal;
  jobId: string;
}

export interface WebSearchProvider {
  readonly name: 'claude' | 'fake';
  // 1회 호출. 재시도·호출 타임아웃은 searchWithRetry가 감싼다
  search(query: string, opts: WebSearchSearchOptions): Promise<WebSearchResult>;
}

// X-02(15 7.2, D-132): 서버 도구 버전과 1질의 1호출 한도
export const WEB_SEARCH_TOOL_VERSION = 'web_search_20260209';
export const WEB_SEARCH_MAX_USES = 1;
// 09 5.3 웹 검색 호출 타임아웃, 09 5.1 웹 검색 일시 오류 재시도 2회
export const WEB_SEARCH_CALL_TIMEOUT_MS = 60_000;
export const WEB_SEARCH_MAX_RETRIES = 2;
// 09 12.2 발췌(cited_text) 최대 300자
export const WEB_SEARCH_SNIPPET_MAX = 300;
