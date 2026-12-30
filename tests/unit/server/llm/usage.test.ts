import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import type { LlmUsage } from '@/server/llm/client';
import { createLogger } from '@/server/infra/logger';
import { PRICING_VERSION } from '@/server/llm/pricing';
import { requestInputTokens, UsageAccumulator } from '@/server/llm/usage';

const createMemoryLogger = () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'info', destination: stream });
  const lines = () =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines };
};

const OPUS = 'claude-opus-5-5';
const HAIKU = 'claude-haiku-5-5';

const result = (model: string, usage: Partial<LlmUsage> = {}) => ({
  model,
  usage: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 0,
    ...usage,
  },
});

describe('usage.ts 작업 사용량 집계(09 9.5·11.2, D-126)', () => {
  it('D-126: 09 11.2 JSON 예시와 같은 형태로 모델별·전체 합을 만든다', () => {
    const acc = new UsageAccumulator();
    acc.record('input_filter', result(HAIKU, { inputTokens: 1_200, outputTokens: 400 }));
    acc.record(
      'document_generation',
      result(OPUS, { inputTokens: 40_000, outputTokens: 7_000, cacheWrite1hTokens: 12_500 }),
    );
    acc.record(
      'document_generation',
      result(OPUS, { inputTokens: 30_000, outputTokens: 7_000, cacheReadTokens: 20_500 }),
    );
    acc.record(
      'document_generation',
      result(OPUS, { inputTokens: 27_000, outputTokens: 7_000, cacheReadTokens: 20_500 }),
    );

    expect(acc.toJobUsage()).toEqual({
      calls: 4,
      inputTokens: 98_200,
      outputTokens: 21_400,
      cacheReadTokens: 41_000,
      cacheWriteTokens: 12_500,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 12_500,
      webSearchRequests: 0,
      models: [OPUS, HAIKU],
      byModel: {
        [OPUS]: {
          calls: 3,
          inputTokens: 97_000,
          outputTokens: 21_000,
          cacheReadTokens: 41_000,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 12_500,
          webSearchRequests: 0,
        },
        [HAIKU]: {
          calls: 1,
          inputTokens: 1_200,
          outputTokens: 400,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
          webSearchRequests: 0,
        },
      },
      costEstimateUsd: 0.91652,
      pricingVersion: PRICING_VERSION,
    });
  });

  it('D-126: cacheWriteTokens는 5분·1시간 합이고 웹 검색 횟수를 더한다', () => {
    const acc = new UsageAccumulator();
    acc.record(
      'consistency_check',
      result('claude-sonnet-5-5', { cacheWrite5mTokens: 300, webSearchRequests: 2 }),
    );
    acc.record(
      'document_generation',
      result(OPUS, { cacheWrite1hTokens: 700, webSearchRequests: 1 }),
    );
    const usage = acc.toJobUsage();
    expect(usage.cacheWriteTokens).toBe(1_000);
    expect(usage.webSearchRequests).toBe(3);
  });

  it('D-126: models 순서는 호출 수 내림차순, 같으면 모델 ID 순으로 기록 순서와 무관하다', () => {
    const a = new UsageAccumulator();
    a.record('input_filter', result(HAIKU));
    a.record('consistency_check', result('claude-sonnet-5-5'));
    const b = new UsageAccumulator();
    b.record('consistency_check', result('claude-sonnet-5-5'));
    b.record('input_filter', result(HAIKU));
    expect(a.toJobUsage().models).toEqual([HAIKU, 'claude-sonnet-5-5']);
    expect(JSON.stringify(b.toJobUsage())).toBe(JSON.stringify(a.toJobUsage()));
  });

  it('D-394: Haiku 요청 입력 합(캐시 포함)이 100K를 넘는 호출만 longContext에 따로 누적하고 장문 단가로 계산한다', () => {
    const acc = new UsageAccumulator();
    const long = result(HAIKU, {
      inputTokens: 60_000,
      cacheReadTokens: 40_000,
      cacheWrite5mTokens: 1,
      outputTokens: 1_000,
    });
    expect(requestInputTokens(long.usage)).toBe(100_001);
    acc.record('episode_summary', long);
    // 정확히 100K는 기본 단가
    acc.record('episode_summary', result(HAIKU, { inputTokens: 100_000, outputTokens: 1_000 }));

    const usage = acc.toJobUsage();
    expect(usage.byModel[HAIKU]?.calls).toBe(2);
    expect(usage.byModel[HAIKU]?.longContext).toEqual({
      calls: 1,
      inputTokens: 60_000,
      outputTokens: 1_000,
      cacheReadTokens: 40_000,
      cacheWrite5mTokens: 1,
      cacheWrite1hTokens: 0,
    });
    const expected =
      (60_000 * 0.5 + 40_000 * 0.05 + 1 * 0.5 * 1.25 + 1_000 * 2.5) / 1e6 +
      (100_000 * 0.1 + 1_000 * 0.5) / 1e6;
    expect(usage.costEstimateUsd).toBeCloseTo(expected, 6);
  });

  it('D-394: 장문 단가가 없는 모델은 100K를 넘어도 longContext를 만들지 않는다', () => {
    const acc = new UsageAccumulator();
    acc.record('episode_generation', result(OPUS, { inputTokens: 150_000 }));
    expect(acc.toJobUsage().byModel[OPUS]).not.toHaveProperty('longContext');
  });

  it('D-126: 가격표에 없는 모델이 있으면 costEstimateUsd는 null이고 warn 로그 1줄을 남긴다', () => {
    const { logger, lines } = createMemoryLogger();
    const acc = new UsageAccumulator({ logger });
    acc.record('input_filter', result('claude-haiku-9-9', { inputTokens: 10 }));
    const usage = acc.toJobUsage();
    expect(usage.costEstimateUsd).toBeNull();
    expect(usage.pricingVersion).toBe(PRICING_VERSION);
    expect(lines()).toEqual([
      expect.objectContaining({
        level: 40,
        event: 'llm.pricing_unknown_model',
        models: ['claude-haiku-9-9'],
      }),
    ]);
  });

  it('NFR-205: 같은 작업 2번째 이후 생성 호출의 cacheReadTokens가 0이면 llm.cache_miss_unexpected warn을 남긴다', () => {
    const { logger, lines } = createMemoryLogger();
    const acc = new UsageAccumulator({ logger });
    const meta = { promptVersion: 'p-test-1' };
    // 첫 생성 호출은 캐시를 쓰기만 하므로 경고하지 않는다
    acc.record('episode_generation', result(OPUS, { cacheWrite1hTokens: 13_000 }), meta);
    // 심사·경량 호출은 대상이 아니다
    acc.record('copyright_review', result('claude-sonnet-5-5'), meta);
    acc.record('length_adjustment', result(OPUS, { cacheReadTokens: 13_000 }), meta);
    acc.record('length_adjustment', result(OPUS, { inputTokens: 45_000 }), meta);

    expect(lines()).toEqual([
      expect.objectContaining({
        level: 40,
        event: 'llm.cache_miss_unexpected',
        task: 'length_adjustment',
        model: OPUS,
        promptVersion: 'p-test-1',
      }),
    ]);
  });

  it('D-126: toJobUsage 결과를 고쳐도 accumulator 내부 합은 바뀌지 않는다', () => {
    const acc = new UsageAccumulator();
    acc.record('episode_summary', result(HAIKU, { inputTokens: 200_000 }));
    const first = acc.toJobUsage();
    (first.byModel[HAIKU] as { calls: number }).calls = 99;
    (first.byModel[HAIKU]?.longContext as { calls: number }).calls = 99;
    expect(acc.toJobUsage().byModel[HAIKU]).toMatchObject({ calls: 1, longContext: { calls: 1 } });
  });
});
