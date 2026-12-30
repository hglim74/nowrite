// LLM 재시도 통합 테스트(09 5.1, D-119). fake 공급자 + withRetry + FakeClock으로 대기 시간을 즉시 재현한다.
import { describe, expect, it } from 'vitest';

import { NonRetryableExternalError } from '@/server/errors';

import { createFakeLlmStack, llmRequest } from '../../helpers/fake-llm';

describe('LLM 재시도 정책(09 5.1, D-119)', () => {
  it('NFR-301: fake 일시 오류 429 2회 후 성공 시 대기 2·8초(FakeClock)', async () => {
    const { client, fake, clock, lines } = createFakeLlmStack();
    fake.script('input_filter', [{ error: { status: 429 } }, { error: { status: 429 } }]);

    const pending = client.generate(llmRequest());
    await clock.runAll();
    const result = await pending;

    expect(result.stopReason).toBe('end_turn');
    expect(result.text).toContain('verdict');
    expect(clock.sleeps).toEqual([2_000, 8_000]);
    expect(fake.calls).toHaveLength(3);

    const calls = lines('llm.call');
    expect(calls.map((line) => line.purpose)).toEqual([
      'initial',
      'retry_transient',
      'retry_transient',
    ]);
    expect(calls.map((line) => line.attempt)).toEqual([1, 2, 3]);
    expect(calls.map((line) => line.errorReason ?? null)).toEqual(['http_429', 'http_429', null]);
    expect(lines('llm.retry').map((line) => line.delayMs)).toEqual([2_000, 8_000]);
  });

  it('LLM_UNAVAILABLE: 529 4회면 대기 2+8+30초 후 최종 실패', async () => {
    const { client, fake, clock, lines } = createFakeLlmStack();
    fake.script(
      'input_filter',
      Array.from({ length: 4 }, () => ({ error: { status: 529 } })),
    );

    const pending = client.generate(llmRequest()).catch((e: unknown) => e);
    await clock.runAll();
    const error = await pending;

    expect(error).toMatchObject({ reason: 'http_529', retryable: true });
    expect(clock.sleeps).toEqual([2_000, 8_000, 30_000]);
    expect(fake.calls).toHaveLength(4);
    expect(lines('llm.call')).toHaveLength(4);
    expect(lines('llm.retry')).toHaveLength(3);
  });

  it('LLM_UNAVAILABLE: 남은 마감 시간보다 대기가 길면 기다리지 않고 실패', async () => {
    const stack = createFakeLlmStack({ deadlineAt: Date.UTC(2026, 0, 1) + 5_000 });
    stack.fake.script('input_filter', [{ error: { status: 503 } }, { error: { status: 503 } }]);

    const pending = stack.client.generate(llmRequest()).catch((e: unknown) => e);
    await stack.clock.runAll();
    const error = await pending;

    // 첫 대기 2초는 마감 안, 두 번째 대기 8초는 마감을 넘는다
    expect(error).toMatchObject({ reason: 'http_503' });
    expect(stack.clock.sleeps).toEqual([2_000]);
    expect(stack.fake.calls).toHaveLength(2);
  });

  it('LLM_REFUSED: 대체 모델 스크립트까지 거절이면 비재시도', async () => {
    const { client, fake, clock, lines } = createFakeLlmStack();
    fake
      .script('copyright_review', [{ stopReason: 'refusal', refusalCategory: 'cyber' }])
      .script('copyright_review#fallback', [{ stopReason: 'refusal', refusalCategory: 'cyber' }]);

    const pending = client
      .generate(
        llmRequest({ task: 'copyright_review', system: [{ text: '심사 규칙', cache: '5m' }] }),
      )
      .catch((e: unknown) => e);
    await clock.runAll();
    const error = await pending;

    expect(error).toBeInstanceOf(NonRetryableExternalError);
    expect(error).toMatchObject({ reason: 'refused', cause: { refusalCategory: 'cyber' } });
    expect(clock.sleeps).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ fallbackEnabled: true, usedFallback: true });
    expect(lines('llm.call')).toHaveLength(1);
    expect(lines('llm.retry')).toHaveLength(0);
  });
});
