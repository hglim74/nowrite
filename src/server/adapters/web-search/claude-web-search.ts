import 'server-only';

// Claude API web_search 서버 도구 구현(09 12.2, D-132). P-CR-WS 고정 문구 + 질의 문자열만 보낸다(01 6.1-7, NFR-802).
// 1회 호출이다. 재시도·호출 타임아웃은 searchWithRetry, llm.call 로그는 호출부가 감싼 withRetry가 맡는다.
import type { WebSearchHit } from '@/db/schema/json-types';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import type { LlmClient, LlmMessage, LlmResult, LlmUsage } from '@/server/llm/client';
import { PROMPT_VERSION, renderWebSearchInstruction } from '@/server/llm/prompts';

import {
  WEB_SEARCH_MAX_USES,
  WEB_SEARCH_SNIPPET_MAX,
  WEB_SEARCH_TOOL_VERSION,
  type WebSearchProvider,
  type WebSearchResult,
  type WebSearchSearchOptions,
} from './types';

// 10 1.2 P-CR-WS max_tokens, 09 8.2 effort low
export const WEB_SEARCH_MAX_TOKENS = 4_000;
// 09 10.1 pause_turn 이어 보내기 최대 2회
export const WEB_SEARCH_MAX_CONTINUATIONS = 2;

// 09 12.2 결과 블록 오류 분류
const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set(['too_many_requests', 'unavailable']);

interface ResultItem {
  type?: unknown;
  title?: unknown;
  url?: unknown;
  page_age?: unknown;
}

interface Citation {
  url?: unknown;
  cited_text?: unknown;
}

const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

const addUsage = (a: LlmUsage, b: LlmUsage): LlmUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
  cacheWrite5mTokens: a.cacheWrite5mTokens + b.cacheWrite5mTokens,
  cacheWrite1hTokens: a.cacheWrite1hTokens + b.cacheWrite1hTokens,
  webSearchRequests: a.webSearchRequests + b.webSearchRequests,
});

const blockType = (block: unknown): unknown => (block as { type?: unknown } | null)?.type;

// 응답 content → 검색 결과. 결과 블록 content가 객체(error_code)면 오류로 던진다(09 12.2).
export function extractWebSearchHits(
  content: readonly unknown[],
  maxResults: number,
): WebSearchHit[] {
  const hits: WebSearchHit[] = [];
  const citedText = new Map<string, string>();
  for (const block of content) {
    if (blockType(block) === 'text') {
      const citations = (block as { citations?: unknown }).citations;
      if (!Array.isArray(citations)) continue;
      for (const citation of citations as Citation[]) {
        if (typeof citation.url !== 'string' || typeof citation.cited_text !== 'string') continue;
        if (!citedText.has(citation.url)) citedText.set(citation.url, citation.cited_text);
      }
      continue;
    }
    if (blockType(block) !== 'web_search_tool_result') continue;
    const result = (block as { content?: unknown }).content;
    if (!Array.isArray(result)) {
      const code = (result as { error_code?: unknown } | null)?.error_code;
      const errorCode = typeof code === 'string' ? code : 'unknown';
      const options = { type: errorCode, details: { errorCode } };
      throw RETRYABLE_ERROR_CODES.has(errorCode)
        ? new RetryableExternalError(`web_search_${errorCode}`, options)
        : new NonRetryableExternalError(`web_search_${errorCode}`, options);
    }
    for (const item of result as ResultItem[]) {
      if (item.type !== 'web_search_result' || typeof item.url !== 'string') continue;
      if (hits.some((hit) => hit.url === item.url)) continue;
      hits.push({
        title: typeof item.title === 'string' ? item.title : '',
        url: item.url,
        snippet: '',
        pageAge: typeof item.page_age === 'string' ? item.page_age : null,
      });
    }
  }
  return hits.slice(0, maxResults).map((hit) => ({
    ...hit,
    snippet: clip(citedText.get(hit.url) ?? '', WEB_SEARCH_SNIPPET_MAX),
  }));
}

export class ClaudeWebSearchProvider implements WebSearchProvider {
  readonly name = 'claude' as const;

  constructor(
    private readonly llm: LlmClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async search(query: string, opts: WebSearchSearchOptions): Promise<WebSearchResult> {
    const messages: LlmMessage[] = [
      { role: 'user', content: [{ text: renderWebSearchInstruction({ query }) }] },
    ];
    const content: unknown[] = [];
    let usage: LlmUsage | null = null;
    let last: LlmResult | null = null;
    for (let turn = 0; ; turn++) {
      last = await this.llm.generate({
        task: 'copyright_review',
        system: [],
        messages,
        tools: [
          { type: WEB_SEARCH_TOOL_VERSION, name: 'web_search', max_uses: WEB_SEARCH_MAX_USES },
        ],
        effort: 'low',
        maxTokens: WEB_SEARCH_MAX_TOKENS,
        signal: opts.signal,
        meta: { jobId: opts.jobId, attempt: 1, purpose: 'initial', promptVersion: PROMPT_VERSION },
      });
      usage = usage === null ? last.usage : addUsage(usage, last.usage);
      content.push(...last.content);
      if (last.stopReason !== 'pause_turn') break;
      if (turn >= WEB_SEARCH_MAX_CONTINUATIONS) {
        throw new NonRetryableExternalError('web_search_pause_turn');
      }
      // 같은 요청에 응답 content를 붙여 이어 보낸다(추가 user 메시지 없음, 09 10.1)
      messages.push({ role: 'assistant', content: last.content });
    }
    if (last.stopReason === 'refusal' || last.stopReason === 'max_tokens') {
      throw new NonRetryableExternalError(`web_search_${last.stopReason}`);
    }
    return {
      hits: extractWebSearchHits(content, opts.maxResults),
      provider: this.name,
      model: last.model,
      searchedAt: this.now().toISOString(),
      usage,
    };
  }
}
