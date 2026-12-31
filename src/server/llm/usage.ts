import 'server-only';

// 작업 단위 LLM 사용량 집계(09 9.5·11.2, D-126). 작업 하나에 accumulator 하나를 쓰고, 끝날 때 toJobUsage()를 jobs.usage에 저장한다.
import type { JobUsage, JobUsageByModel, JobUsageLongContext } from '@/db/schema/json-types';

import { isGenerationTask, type LlmResult, type LlmTask, type LlmUsage } from './client';
import {
  type CostWarnLogger,
  estimateCostUsd,
  PRICING,
  PRICING_VERSION,
  type PricingTable,
} from './pricing';

export interface UsageAccumulatorOptions {
  logger?: CostWarnLogger;
  pricing?: PricingTable;
}

export interface UsageRecordMeta {
  promptVersion?: string;
}

const emptyLongContext = (): JobUsageLongContext => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
});

const emptyByModel = (): JobUsageByModel => ({
  calls: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  webSearchRequests: 0,
});

const addTokens = (target: JobUsageLongContext | JobUsageByModel, usage: LlmUsage): void => {
  target.calls += 1;
  target.inputTokens += usage.inputTokens;
  target.outputTokens += usage.outputTokens;
  target.cacheReadTokens += usage.cacheReadTokens;
  target.cacheWrite5mTokens += usage.cacheWrite5mTokens;
  target.cacheWrite1hTokens += usage.cacheWrite1hTokens;
};

// 장문 판정 기준인 요청 입력 합. 캐시 읽기·쓰기 토큰을 포함한다(D-394).
export const requestInputTokens = (usage: LlmUsage): number =>
  usage.inputTokens + usage.cacheReadTokens + usage.cacheWrite5mTokens + usage.cacheWrite1hTokens;

export class UsageAccumulator {
  private readonly byModel = new Map<string, JobUsageByModel>();
  private generationCalls = 0;
  private readonly logger: CostWarnLogger | undefined;
  private readonly pricing: PricingTable;

  constructor({ logger, pricing = PRICING }: UsageAccumulatorOptions = {}) {
    this.logger = logger;
    this.pricing = pricing;
  }

  // 응답을 받은 호출 1회를 더한다. model은 실제 응답 모델(대체 모델이면 그 ID, D-131)이다.
  record(
    task: LlmTask,
    result: Pick<LlmResult, 'model' | 'usage'>,
    meta: UsageRecordMeta = {},
  ): void {
    const { model, usage } = result;
    let entry = this.byModel.get(model);
    if (!entry) {
      entry = emptyByModel();
      this.byModel.set(model, entry);
    }
    addTokens(entry, usage);
    entry.webSearchRequests += usage.webSearchRequests;

    const longContext = Object.hasOwn(this.pricing, model)
      ? this.pricing[model]?.longContext
      : undefined;
    if (longContext && requestInputTokens(usage) > longContext.thresholdTokens) {
      entry.longContext ??= emptyLongContext();
      addTokens(entry.longContext, usage);
    }

    if (isGenerationTask(task)) {
      this.generationCalls += 1;
      // 같은 작업 안 두 번째 이후 생성 호출은 블록 A·B를 캐시에서 읽어야 한다(09 9.5)
      if (this.generationCalls >= 2 && usage.cacheReadTokens === 0) {
        this.logger?.warn(
          {
            event: 'llm.cache_miss_unexpected',
            task,
            model,
            promptVersion: meta.promptVersion ?? null,
          },
          'expected cache read on repeated generation call',
        );
      }
    }
  }

  toJobUsage(): JobUsage {
    // 호출 수 내림차순, 같으면 모델 ID 오름차순(09 11.2 예시 순서, 재실행해도 같은 JSON)
    const entries = [...this.byModel.entries()].sort(([a, ea], [b, eb]) => {
      const diff = eb.calls - ea.calls;
      return diff !== 0 ? diff : a < b ? -1 : a > b ? 1 : 0;
    });
    const models = entries.map(([model]) => model);
    const byModel: Record<string, JobUsageByModel> = {};
    for (const [model, entry] of entries) {
      byModel[model] = {
        ...entry,
        ...(entry.longContext ? { longContext: { ...entry.longContext } } : {}),
      };
    }

    const totals = Object.values(byModel).reduce((acc, entry) => {
      acc.calls += entry.calls;
      acc.inputTokens += entry.inputTokens;
      acc.outputTokens += entry.outputTokens;
      acc.cacheReadTokens += entry.cacheReadTokens;
      acc.cacheWrite5mTokens += entry.cacheWrite5mTokens;
      acc.cacheWrite1hTokens += entry.cacheWrite1hTokens;
      acc.webSearchRequests += entry.webSearchRequests;
      return acc;
    }, emptyByModel());

    return {
      calls: totals.calls,
      inputTokens: totals.inputTokens,
      outputTokens: totals.outputTokens,
      cacheReadTokens: totals.cacheReadTokens,
      cacheWriteTokens: totals.cacheWrite5mTokens + totals.cacheWrite1hTokens,
      cacheWrite5mTokens: totals.cacheWrite5mTokens,
      cacheWrite1hTokens: totals.cacheWrite1hTokens,
      webSearchRequests: totals.webSearchRequests,
      models,
      byModel,
      costEstimateUsd: estimateCostUsd(byModel, this.logger, this.pricing),
      pricingVersion: PRICING_VERSION,
    };
  }
}
