import 'server-only';

// LLM 가격표와 작업 비용 추정(09 11.2, D-126). 값은 USD/1M 토큰이고 기록 시점 추정값이다(청구서가 아님).
// 가격이 바뀌면 값을 고치고 PRICING_VERSION을 올린다(2026-12-29 공식 가격표 대조, D-394).
import type { JobUsageByModel } from '@/db/schema/json-types';

export const PRICING_VERSION = '2026-12-29';

// 캐시 쓰기는 입력가의 배수다(5분 1.25배, 1시간 2배).
export const CACHE_WRITE_5M_MULTIPLIER = 1.25;
export const CACHE_WRITE_1H_MULTIPLIER = 2;

export const WEB_SEARCH_USD_PER_1K = 10;

export interface TokenRates {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
}

export interface ModelPricing extends TokenRates {
  // 요청 입력 합(비캐시 입력 + 캐시 읽기·쓰기)이 thresholdTokens를 넘는 호출에 쓰는 단가
  longContext?: TokenRates & { thresholdTokens: number };
}

export type PricingTable = Readonly<Record<string, ModelPricing>>;

export const PRICING: PricingTable = {
  'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2 },
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
  'claude-haiku-5-5': {
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    longContext: {
      thresholdTokens: 100_000,
      inputPerMTok: 0.5,
      outputPerMTok: 2.5,
      cacheReadPerMTok: 0.05,
    },
  },
};

export interface CostWarnLogger {
  warn(obj: object, msg?: string): void;
}

type TokenCounts = Pick<
  JobUsageByModel,
  'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWrite5mTokens' | 'cacheWrite1hTokens'
>;

const tokenCost = (t: TokenCounts, r: TokenRates): number =>
  (t.inputTokens * r.inputPerMTok +
    t.outputTokens * r.outputPerMTok +
    t.cacheReadTokens * r.cacheReadPerMTok +
    t.cacheWrite5mTokens * r.inputPerMTok * CACHE_WRITE_5M_MULTIPLIER +
    t.cacheWrite1hTokens * r.inputPerMTok * CACHE_WRITE_1H_MULTIPLIER) /
  1_000_000;

const subtract = (a: TokenCounts, b: TokenCounts): TokenCounts => ({
  inputTokens: a.inputTokens - b.inputTokens,
  outputTokens: a.outputTokens - b.outputTokens,
  cacheReadTokens: a.cacheReadTokens - b.cacheReadTokens,
  cacheWrite5mTokens: a.cacheWrite5mTokens - b.cacheWrite5mTokens,
  cacheWrite1hTokens: a.cacheWrite1hTokens - b.cacheWrite1hTokens,
});

// 모델 하나의 비용. byModel 토큰은 장문 호출분을 포함한 합이고, longContext는 그중 장문 호출분이다(D-394).
export function modelCostUsd(usage: JobUsageByModel, pricing: ModelPricing): number {
  const search = (usage.webSearchRequests * WEB_SEARCH_USD_PER_1K) / 1_000;
  const long = usage.longContext;
  if (!long || !pricing.longContext) return tokenCost(usage, pricing) + search;
  return tokenCost(subtract(usage, long), pricing) + tokenCost(long, pricing.longContext) + search;
}

// 09 11.2 비용 추정식(모델별 합). 가격표에 없는 모델이 하나라도 있으면 null + warn.
export function estimateCostUsd(
  byModel: Readonly<Record<string, JobUsageByModel>>,
  logger?: CostWarnLogger,
  pricing: PricingTable = PRICING,
): number | null {
  let total = 0;
  const unknownModels: string[] = [];
  for (const [model, usage] of Object.entries(byModel)) {
    const modelPricing = Object.hasOwn(pricing, model) ? pricing[model] : undefined;
    if (modelPricing) total += modelCostUsd(usage, modelPricing);
    else unknownModels.push(model);
  }
  if (unknownModels.length > 0) {
    logger?.warn(
      {
        event: 'llm.pricing_unknown_model',
        models: unknownModels,
        pricingVersion: PRICING_VERSION,
      },
      'model missing from pricing table',
    );
    return null;
  }
  // 부동소수 잡음 제거(1e-6 USD 단위)
  return Math.round(total * 1_000_000) / 1_000_000;
}
