// 웹 검색 어댑터(01 6.2, 09 12.2, D-132, X-02, NFR-802, T-303 B). 실제 API 없이 FakeLlmClient·FakeWebSearchProvider만 쓴다.
import { describe, expect, it } from 'vitest';

import {
  ClaudeWebSearchProvider,
  createWebSearchProvider,
  extractWebSearchHits,
  FakeWebSearchProvider,
  searchWithRetry,
  WEB_SEARCH_CALL_TIMEOUT_MS,
  WEB_SEARCH_SNIPPET_MAX,
  WEB_SEARCH_TOOL_VERSION,
} from '@/server/adapters/web-search';
import type { ExternalError } from '@/server/errors';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { failureCauseOf } from '@/server/domain/copyright';
import { FakeLlmClient } from '@/server/llm';
import type { LlmResult } from '@/server/llm/client';

import { FakeClock } from '../../../helpers/fake-clock';
import { createMemoryLogger } from '../../../helpers/memory-logger';

const QUERY = '"은빛 바람 검법" 웹소설 OR 웹툰 OR 등장인물 OR 세계관';

const searchResultBlock = (...urls: string[]) => ({
  type: 'web_search_tool_result',
  tool_use_id: 'srvtoolu_1',
  content: urls.map((url, i) => ({
    type: 'web_search_result',
    title: `결과 ${String(i + 1)}`,
    url,
    page_age: '2026-11-01',
    encrypted_content: 'x',
  })),
});

const llmResult = (content: unknown[], stopReason = 'end_turn'): LlmResult => ({
  text: '',
  content,
  model: 'claude-sonnet-5-5',
  stopReason,
  usage: {
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 1,
  },
  durationMs: 10,
});

const opts = (signal = new AbortController().signal) => ({ maxResults: 5, signal, jobId: 'job-1' });

describe('09 12.2 결과 추출', () => {
  it('web_search_result마다 title·url·pageAge, snippet은 같은 URL 인용(≤300자), 상위 maxResults개', () => {
    const long = '가'.repeat(400);
    const hits = extractWebSearchHits(
      [
        { type: 'server_tool_use', id: 'srvtoolu_1', name: 'web_search', input: { query: QUERY } },
        searchResultBlock('https://a.example/1', 'https://b.example/2', 'https://c.example/3'),
        {
          type: 'text',
          text: '요약',
          citations: [
            { type: 'web_search_result_location', url: 'https://a.example/1', cited_text: long },
            { type: 'web_search_result_location', url: 'https://a.example/1', cited_text: '둘째' },
          ],
        },
      ],
      2,
    );
    expect(hits).toEqual([
      {
        title: '결과 1',
        url: 'https://a.example/1',
        snippet: '가'.repeat(WEB_SEARCH_SNIPPET_MAX),
        pageAge: '2026-11-01',
      },
      { title: '결과 2', url: 'https://b.example/2', snippet: '', pageAge: '2026-11-01' },
    ]);
  });

  it('EC-CR-03 결과 블록 content가 빈 배열이면 정상 0건이다', () => {
    expect(extractWebSearchHits([searchResultBlock()], 5)).toEqual([]);
  });

  it('결과 블록 오류: too_many_requests·unavailable은 일시 오류, invalid_input·max_uses_exceeded·query_too_long은 비재시도', () => {
    const errorOf = (code: string) => {
      try {
        extractWebSearchHits(
          [{ type: 'web_search_tool_result', content: { type: 'x', error_code: code } }],
          5,
        );
      } catch (error) {
        return error;
      }
      return null;
    };
    for (const code of ['too_many_requests', 'unavailable']) {
      expect(errorOf(code)).toBeInstanceOf(RetryableExternalError);
    }
    for (const code of ['invalid_input', 'max_uses_exceeded', 'query_too_long']) {
      expect(errorOf(code)).toBeInstanceOf(NonRetryableExternalError);
    }
  });
});

describe('ClaudeWebSearchProvider(X-02 web_search_20260209, max_uses 1)', () => {
  it('NFR-802 P-CR-WS: system 없이 도구 1개·effort low·4,000 토큰, 메시지는 고정 문구 + 질의뿐이다', async () => {
    const llm = new FakeLlmClient();
    llm.script('copyright_review', [{ ok: llmResult([searchResultBlock('https://a.example/1')]) }]);
    const result = await new ClaudeWebSearchProvider(llm).search(QUERY, opts());
    expect(result.hits.map((h) => h.url)).toEqual(['https://a.example/1']);
    expect(result.provider).toBe('claude');
    expect(result.usage?.webSearchRequests).toBe(1);
    const [call] = llm.calls;
    expect(call?.system).toEqual([]);
    expect(call?.tools).toEqual([
      { type: WEB_SEARCH_TOOL_VERSION, name: 'web_search', max_uses: 1 },
    ]);
    expect(WEB_SEARCH_TOOL_VERSION).toBe('web_search_20260209');
    expect(call?.effort).toBe('low');
    expect(call?.maxTokens).toBe(4_000);
    expect(call?.messages).toEqual([
      {
        role: 'user',
        content: [
          {
            text: `다음 질의로 web_search를 정확히 1번 실행하고, 결과를 요약하지 말고 끝내라: ${QUERY}`,
          },
        ],
      },
    ]);
  });

  it('09 10.1 pause_turn이면 응답 content를 붙여 이어 보내고, 2회 뒤에도 pause_turn이면 검색 실패다', async () => {
    const paused = llmResult([{ type: 'server_tool_use', id: 's1' }], 'pause_turn');
    const llm = new FakeLlmClient();
    llm.script('copyright_review', [
      { ok: paused },
      { ok: llmResult([searchResultBlock('https://a.example/1')]) },
    ]);
    const result = await new ClaudeWebSearchProvider(llm).search(QUERY, opts());
    expect(result.hits).toHaveLength(1);
    expect(llm.calls[1]?.messages.at(-1)).toEqual({ role: 'assistant', content: paused.content });
    expect(result.usage?.inputTokens).toBe(200);

    const stuck = new FakeLlmClient();
    stuck.script('copyright_review', [{ ok: paused }, { ok: paused }, { ok: paused }]);
    await expect(new ClaudeWebSearchProvider(stuck).search(QUERY, opts())).rejects.toBeInstanceOf(
      NonRetryableExternalError,
    );
    expect(stuck.calls).toHaveLength(3);
  });

  it('WEB_SEARCH_PROVIDER로 구현을 고른다', () => {
    const llm = new FakeLlmClient();
    expect(createWebSearchProvider({ env: { WEB_SEARCH_PROVIDER: 'claude' }, llm }).name).toBe(
      'claude',
    );
    expect(createWebSearchProvider({ env: { WEB_SEARCH_PROVIDER: 'fake' }, llm }).name).toBe(
      'fake',
    );
  });
});

describe('searchWithRetry(09 5.1·5.3, 06 FR-402)', () => {
  const deps = (clock: FakeClock) => ({
    clock,
    logger: createMemoryLogger().logger,
    random: () => 0.5,
  });

  it('CF-PN-09 EC-CR-01 503×3(최초+재시도 2회) → search_failed', async () => {
    const clock = new FakeClock();
    const provider = new FakeWebSearchProvider({ clock }).script([
      { error: 503 },
      { error: 503 },
      { error: 503 },
    ]);
    const pending = searchWithRetry(provider, QUERY, opts(), deps(clock)).catch((e: unknown) => e);
    await clock.runAll();
    const error = await pending;
    expect(error).toBeInstanceOf(NonRetryableExternalError);
    expect((error as ExternalError).reason).toBe('search_failed');
    expect(failureCauseOf(error)).toBe('search_failed');
    expect(provider.calls).toHaveLength(3);
    expect(clock.sleeps.filter((ms) => ms !== WEB_SEARCH_CALL_TIMEOUT_MS)).toEqual([2_000, 8_000]);
  });

  it('CF-PN-10 EC-CR-02 60초 무응답(재시도 포함 모두) → cause timeout', async () => {
    const clock = new FakeClock();
    const provider = new FakeWebSearchProvider({ clock }).script([
      { delayMs: 61_000 },
      { delayMs: 61_000 },
      { delayMs: 61_000 },
    ]);
    const pending = searchWithRetry(provider, QUERY, opts(), deps(clock)).catch((e: unknown) => e);
    await clock.runAll();
    const error = await pending;
    expect(error).toBeInstanceOf(RetryableExternalError);
    expect(failureCauseOf(error)).toBe('timeout');
    expect(provider.calls).toHaveLength(3);
  });

  it('R-EX-CR-8 정상 0건은 실패가 아니고, 일시 오류 1회 뒤 성공하면 결과를 돌려준다', async () => {
    const clock = new FakeClock();
    const provider = new FakeWebSearchProvider({ clock }).script([
      { hits: [] },
      { error: 529 },
      { hits: [{ title: 't', url: 'https://a.example/1', snippet: 's' }] },
    ]);
    const log = createMemoryLogger();
    expect(
      (await searchWithRetry(provider, QUERY, opts(), { clock, logger: log.logger })).hits,
    ).toEqual([]);
    const pending = searchWithRetry(provider, QUERY, opts(), {
      clock,
      logger: log.logger,
      random: () => 0.5,
    });
    await clock.runAll();
    expect((await pending).hits).toHaveLength(1);
    // 12-nfr 7.2: 검색 로그에 질의 원문을 남기지 않는다
    expect(log.lines('web_search.call')).toHaveLength(2);
    expect(log.lines('web_search.retry')).toHaveLength(1);
    expect(log.raw()).not.toContain('은빛 바람 검법');
  });

  it('비재시도 오류(max_uses_exceeded)는 재시도 없이 search_failed', async () => {
    const clock = new FakeClock();
    const provider = new FakeWebSearchProvider({ clock }).script([
      { errorCode: 'max_uses_exceeded' },
    ]);
    const error = await searchWithRetry(provider, QUERY, opts(), deps(clock)).catch(
      (e: unknown) => e,
    );
    expect((error as ExternalError).reason).toBe('search_failed');
    expect(provider.calls).toHaveLength(1);
  });

  it('작업 취소 신호면 원래 사유를 그대로 던진다', async () => {
    const clock = new FakeClock();
    const controller = new AbortController();
    const provider = new FakeWebSearchProvider({ clock }).script([{ delayMs: 10_000 }]);
    const pending = searchWithRetry(provider, QUERY, opts(controller.signal), deps(clock)).catch(
      (e: unknown) => e,
    );
    await clock.advance(1_000);
    controller.abort('canceled');
    expect(await pending).toBe('canceled');
  });
});
