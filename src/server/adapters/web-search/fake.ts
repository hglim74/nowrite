import 'server-only';

// 가짜 웹 검색(14 3.1, 01 6.2-2). U·I·E 테스트와 WEB_SEARCH_PROVIDER=fake에서 실제 검색 대신 쓴다.
// 응답 선택 순서: ① script()로 등록한 step(호출 순서대로 소비) ② 질의 문자열 → 결과 표 ③ 정상 0건.
// 정상 0건(`{ hits: [] }`)과 실패(`{ error }`·`{ errorCode }`)는 서로 다른 step이다(R-EX-CR-8).
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import type { WebSearchHit } from '@/db/schema/json-types';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { abortReason, type Clock, systemClock } from '@/server/lib/clock';
import { isTransientStatus } from '@/server/llm/retry';

import { extractWebSearchHits } from './claude-web-search';
import type { WebSearchProvider, WebSearchResult, WebSearchSearchOptions } from './types';

export const DEFAULT_WEB_SEARCH_FIXTURES_ROOT = 'tests/fixtures/web-search';

const HitSchema = z.object({
  title: z.string(),
  url: z.string().min(1),
  snippet: z.string(),
  pageAge: z.string().nullable().optional(),
});
// tests/fixtures/web-search/<set>.json: { "results": { "<질의>": [hit, …] } }
export const webSearchFixtureSchema = z.object({
  results: z.record(z.string(), z.array(HitSchema)),
});

export type FakeWebSearchStep = (
  { hits: WebSearchHit[] } | { error: number } | { errorCode: string } | { delayMs: number }
) & { delayMs?: number };

export interface FakeWebSearchCall {
  query: string;
  maxResults: number;
  jobId: string;
}

export interface FakeWebSearchProviderOptions {
  clock?: Clock;
  results?: Readonly<Record<string, readonly WebSearchHit[]>>;
  // 픽스처 세트 이름. 주면 `<fixturesRoot>/<set>.json`을 결과 표로 읽는다
  set?: string;
  fixturesRoot?: string;
}

export class FakeWebSearchProvider implements WebSearchProvider {
  readonly name = 'fake' as const;
  readonly calls: FakeWebSearchCall[] = [];
  private readonly clock: Clock;
  private readonly results = new Map<string, readonly WebSearchHit[]>();
  private readonly steps: FakeWebSearchStep[] = [];

  constructor(options: FakeWebSearchProviderOptions = {}) {
    this.clock = options.clock ?? systemClock;
    if (options.set !== undefined) {
      const file = path.resolve(
        options.fixturesRoot ?? DEFAULT_WEB_SEARCH_FIXTURES_ROOT,
        `${options.set}.json`,
      );
      const parsed = webSearchFixtureSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
      for (const [query, hits] of Object.entries(parsed.results)) this.results.set(query, hits);
    }
    for (const [query, hits] of Object.entries(options.results ?? {}))
      this.results.set(query, hits);
  }

  // 질의 → 결과 표에 추가한다
  respond(query: string, hits: readonly WebSearchHit[]): this {
    this.results.set(query, hits);
    return this;
  }

  // step을 호출 순서대로 소비한다(질의와 무관)
  script(steps: FakeWebSearchStep[]): this {
    this.steps.push(...steps);
    return this;
  }

  async search(query: string, opts: WebSearchSearchOptions): Promise<WebSearchResult> {
    if (opts.signal.aborted) throw abortReason(opts.signal);
    this.calls.push({ query, maxResults: opts.maxResults, jobId: opts.jobId });
    const step = this.steps.shift();
    if (step?.delayMs !== undefined) await this.clock.sleep(step.delayMs, opts.signal);
    const hits = this.resolve(query, step);
    return {
      hits: hits.slice(0, opts.maxResults).map((hit) => ({ ...hit })),
      provider: this.name,
      model: null,
      searchedAt: new Date(this.clock.now()).toISOString(),
      usage: null,
    };
  }

  private resolve(query: string, step: FakeWebSearchStep | undefined): readonly WebSearchHit[] {
    if (step !== undefined && 'error' in step) {
      const reason = `http_${String(step.error)}`;
      throw isTransientStatus(step.error)
        ? new RetryableExternalError(reason, { status: step.error })
        : new NonRetryableExternalError(reason, { status: step.error });
    }
    if (step !== undefined && 'errorCode' in step) {
      // claude 구현과 같은 분류를 쓰도록 결과 블록 오류 형식을 그대로 흉내 낸다
      extractWebSearchHits(
        [{ type: 'web_search_tool_result', content: { error_code: step.errorCode } }],
        1,
      );
    }
    if (step !== undefined && 'hits' in step) return step.hits;
    return this.results.get(query) ?? [];
  }
}
