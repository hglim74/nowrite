import { describe, expect, it, vi } from 'vitest';

import type { JobUsageByModel } from '@/db/schema/json-types';
import { modelFamily } from '@/server/llm/models';
import {
  estimateCostUsd,
  PRICING,
  PRICING_VERSION,
  WEB_SEARCH_USD_PER_1K,
} from '@/server/llm/pricing';

const usage = (overrides: Partial<JobUsageByModel> = {}): JobUsageByModel => ({
  calls: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  webSearchRequests: 0,
  ...overrides,
});

describe('pricing.ts 가격표와 비용 추정(09 11.2, D-126, D-394)', () => {
  it('D-394: 가격표는 2026-12-29 기준 Opus·Sonnet·Haiku 5.5 단가와 웹 검색 단가를 갖는다', () => {
    expect(PRICING_VERSION).toBe('2026-12-29');
    expect(PRICING['claude-opus-5-5']).toEqual({
      inputPerMTok: 4,
      outputPerMTok: 20,
      cacheReadPerMTok: 0.2,
    });
    expect(PRICING['claude-sonnet-5-5']).toEqual({
      inputPerMTok: 2,
      outputPerMTok: 10,
      cacheReadPerMTok: 0.1,
    });
    expect(PRICING['claude-haiku-5-5']).toEqual({
      inputPerMTok: 0.1,
      outputPerMTok: 0.5,
      cacheReadPerMTok: 0.01,
      longContext: {
        thresholdTokens: 100_000,
        inputPerMTok: 0.5,
        outputPerMTok: 2.5,
        cacheReadPerMTok: 0.05,
      },
    });
    expect(WEB_SEARCH_USD_PER_1K).toBe(10);
    // env.ts 기본 모델 3종이 모두 가격표에 있고 계열을 알 수 있다
    expect(Object.keys(PRICING).map(modelFamily)).toEqual(['opus', 'sonnet', 'haiku']);
  });

  it('NFR-201: 09 11.3 검산 예시(40화 본문 생성 1회)는 약 $0.57이다', () => {
    const cost = estimateCostUsd({
      'claude-opus-5-5': usage({
        inputTokens: 82_000,
        cacheReadTokens: 13_000,
        outputTokens: 12_000,
      }),
    });
    expect(cost).toBeCloseTo(0.5706, 6);
    expect(cost?.toFixed(2)).toBe('0.57');
  });

  it('D-126: 캐시 쓰기는 입력가의 1.25배(5분)·2배(1시간), 웹 검색은 1,000회당 $10', () => {
    const cost = estimateCostUsd({
      'claude-sonnet-5-5': usage({
        cacheWrite5mTokens: 1_000_000,
        cacheWrite1hTokens: 1_000_000,
        webSearchRequests: 3,
      }),
    });
    expect(cost).toBeCloseTo(2 * 1.25 + 2 * 2 + 0.03, 6);
  });

  it('D-394: Haiku 장문 호출분은 장문 단가(입력 0.50·출력 2.50·캐시 읽기 0.05)로 계산한다', () => {
    const cost = estimateCostUsd({
      'claude-haiku-5-5': usage({
        calls: 2,
        inputTokens: 1_100_000,
        outputTokens: 2_000_000,
        cacheReadTokens: 1_000_000,
        cacheWrite1hTokens: 100_000,
        longContext: {
          calls: 1,
          inputTokens: 1_000_000,
          outputTokens: 1_000_000,
          cacheReadTokens: 1_000_000,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 100_000,
        },
      }),
    });
    // 기본 구간: 입력 0.1M × 0.1 + 출력 1M × 0.5 / 장문 구간: 1 × 0.5 + 1 × 2.5 + 1 × 0.05 + 0.1 × 0.5 × 2
    expect(cost).toBeCloseTo(0.01 + 0.5 + 0.5 + 2.5 + 0.05 + 0.1, 6);
  });

  it('D-126: 가격표에 없는 모델이 있으면 null을 돌려주고 warn 로그를 남긴다', () => {
    const warn = vi.fn();
    const cost = estimateCostUsd(
      {
        'claude-opus-5-5': usage({ inputTokens: 1_000 }),
        'claude-unknown-9': usage({ inputTokens: 1_000 }),
      },
      { warn },
    );
    expect(cost).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toEqual({
      event: 'llm.pricing_unknown_model',
      models: ['claude-unknown-9'],
      pricingVersion: PRICING_VERSION,
    });
  });

  it('D-126: 사용량이 없으면 비용은 0이다', () => {
    expect(estimateCostUsd({})).toBe(0);
  });
});
