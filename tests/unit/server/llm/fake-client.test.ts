import { describe, expect, it } from 'vitest';

import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import type { LlmRequest, LlmResult } from '@/server/llm/client';
import { FakeFixtureMissingError, FakeLlmClient, type FakeEnv } from '@/server/llm/fake-client';
import { classifyError } from '@/server/llm/retry';

import { FakeClock } from '../../../helpers/fake-clock';

const FIXTURES_ROOT = 'tests/fixtures/llm/t201';

const testEnv = (overrides: Partial<FakeEnv> = {}): FakeEnv => ({
  LLM_MODEL_GENERATION: 'claude-opus-5-5',
  LLM_MODEL_REVIEW: 'claude-sonnet-5-5',
  LLM_MODEL_LIGHT: 'claude-haiku-5-5',
  LLM_EFFORT_OVERRIDES: {},
  LLM_GENERATION_CACHE_TTL: '1h',
  LLM_REFUSAL_FALLBACK: 'default',
  ...overrides,
});

const createFake = (options: { set?: string; clock?: FakeClock; env?: FakeEnv } = {}) =>
  new FakeLlmClient({
    fixturesRoot: FIXTURES_ROOT,
    set: options.set ?? 'default',
    clock: options.clock ?? new FakeClock(),
    env: options.env ?? testEnv(),
  });

const request = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  task: 'input_filter',
  system: [
    { text: '고정 규칙 블록', cache: '5m' },
    { text: '문서 묶음', cache: false },
  ],
  messages: [{ role: 'user', content: [{ text: '입력 원문' }] }],
  signal: new AbortController().signal,
  meta: { jobId: 'job-1', attempt: 1, purpose: 'initial', promptVersion: 'p1' },
  ...overrides,
});

const scriptedResult = (overrides: Partial<LlmResult> = {}): LlmResult => ({
  text: '스크립트 응답',
  content: [],
  model: 'claude-haiku-5-5',
  stopReason: 'end_turn',
  usage: {
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 0,
  },
  durationMs: 0,
  ...overrides,
});

describe('FakeLlmClient 응답 선택(14 3.1, D-181)', () => {
  it('① 스크립트가 ② 활성 세트 픽스처보다 먼저 쓰이고, 다 소비하면 픽스처로 돌아간다', async () => {
    const fake = createFake({ set: 'alt' });
    fake.script('input_filter', [{ ok: scriptedResult() }]);

    const first = await fake.generate(request());
    const second = await fake.generate(request());

    expect(first.text).toBe('스크립트 응답');
    expect(second.parsed).toEqual({
      verdict: 'warn',
      reasons: ['등대지기 소년이 폭풍 속에서 길을 잃는다는 설정이 모호하다'],
    });
  });

  it('② 활성 세트에 없으면 ③ default 세트의 default.json을 쓴다', async () => {
    const fake = createFake({ set: 'alt' });
    const result = await fake.generate(request({ task: 'episode_summary' }));
    expect(result.text).toContain('견습 항해사 하람');
    expect(result.model).toBe('claude-haiku-5-5');
  });

  it('대상 표지 스크립트가 task 전체 스크립트보다 먼저 쓰인다', async () => {
    const fake = new FakeLlmClient({
      fixturesRoot: FIXTURES_ROOT,
      clock: new FakeClock(),
      env: testEnv(),
      keyOf: (req) => (req.meta.jobId === 'job-ep' ? 'episode:3' : 'default'),
    });
    fake.script('input_filter', [{ text: '전체' }]);
    fake.script('input_filter', [{ text: '3화' }], 'episode:3');

    const targeted = await fake.generate(request({ meta: { ...request().meta, jobId: 'job-ep' } }));
    const general = await fake.generate(request());

    expect(targeted.text).toBe('3화');
    expect(general.text).toBe('전체');
    expect(fake.calls.map((c) => c.key)).toEqual(['episode:3', 'default']);
  });

  it('고정 응답이 하나도 없으면 FakeFixtureMissingError를 던진다(빈 응답 금지)', async () => {
    const fake = createFake({ set: 'alt' });
    await expect(fake.generate(request({ task: 'state_extraction' }))).rejects.toBeInstanceOf(
      FakeFixtureMissingError,
    );
  });

  it('{ ok: 픽스처 이름 }이 없는 이름이면 FakeFixtureMissingError다', async () => {
    const fake = createFake();
    fake.script('episode_summary', [{ ok: 'no-such' }]);
    // default 세트의 default.json으로 대체되므로 없는 task에서만 실패한다
    fake.script('state_extraction', [{ ok: 'no-such' }]);
    await expect(fake.generate(request({ task: 'episode_summary' }))).resolves.toBeDefined();
    await expect(fake.generate(request({ task: 'state_extraction' }))).rejects.toThrow(
      /state_extraction\/no-such/,
    );
  });
});

describe('FakeLlmClient step 동작(14 3.1)', () => {
  it('LLM_UNAVAILABLE: { error: 529 }·{ error: 429, retryAfter }는 일시 오류(retry-after는 ms로 변환)', async () => {
    const fake = createFake();
    fake.script('input_filter', [
      { error: { status: 529 } },
      { error: { status: 429, retryAfter: 20 } },
    ]);

    const e1 = await fake.generate(request()).catch((e: unknown) => e);
    const e2 = await fake.generate(request()).catch((e: unknown) => e);

    expect(e1).toBeInstanceOf(RetryableExternalError);
    expect(e1).toMatchObject({ reason: 'http_529', status: 529 });
    expect(e2).toMatchObject({ reason: 'http_429', status: 429, retryAfterMs: 20_000 });
    expect(classifyError(e2)).toBe('transient');
  });

  it('NFR-301: { error: 401 }은 비재시도 오류다', async () => {
    const fake = createFake();
    fake.script('input_filter', [{ error: { status: 401 } }]);
    const e = await fake.generate(request()).catch((err: unknown) => err);
    expect(e).toBeInstanceOf(NonRetryableExternalError);
    expect(classifyError(e)).toBe('nonRetryable');
  });

  it('{ stopReason }은 그 stop 값으로 응답하고 거절 범주를 싣는다', async () => {
    const fake = createFake();
    fake.script('input_filter', [
      { stopReason: 'max_tokens', text: '잘린' },
      { stopReason: 'refusal', refusalCategory: 'cyber' },
    ]);
    const truncated = await fake.generate(request());
    const refused = await fake.generate(request());
    expect(truncated).toMatchObject({ stopReason: 'max_tokens', text: '잘린' });
    expect(refused).toMatchObject({ stopReason: 'refusal', refusalCategory: 'cyber', text: '' });
  });

  it('{ delayMs }는 주입한 Clock으로 기다린 뒤 픽스처로 응답한다', async () => {
    const clock = new FakeClock();
    const fake = createFake({ clock });
    fake.script('input_filter', [{ delayMs: 5_000 }]);

    const pending = fake.generate(request());
    await clock.advance(5_000);
    const result = await pending;

    expect(clock.sleeps).toEqual([5_000]);
    expect(result.durationMs).toBe(5_000);
    expect(result.parsed).toEqual({ verdict: 'allow', reasons: [] });
  });

  it('{ stallMs }는 기다린 뒤 stream_stalled 일시 오류를 던진다', async () => {
    const clock = new FakeClock();
    const fake = createFake({ clock });
    fake.script('input_filter', [{ stallMs: 60_000 }]);

    const pending = fake.generate(request()).catch((e: unknown) => e);
    await clock.advance(60_000);
    const e = await pending;

    expect(e).toBeInstanceOf(RetryableExternalError);
    expect(e).toMatchObject({ reason: 'stream_stalled' });
  });

  it('대기 중 신호가 중단되면 signal.reason으로 reject한다', async () => {
    const clock = new FakeClock();
    const fake = createFake({ clock });
    fake.script('input_filter', [{ stallMs: 60_000 }]);
    const controller = new AbortController();

    const pending = fake.generate(request({ signal: controller.signal })).catch((e: unknown) => e);
    controller.abort(new Error('취소'));

    await expect(pending).resolves.toMatchObject({ message: '취소' });
  });

  it('{ text }는 그 텍스트로 응답하고 outputSchema가 있으면 JSON.parse 결과를 parsed에 둔다', async () => {
    const fake = createFake();
    fake.script('input_filter', [{ text: '   ' }, { text: '{"a":1}' }]);
    const blank = await fake.generate(request());
    const json = await fake.generate(request({ outputSchema: { name: 'x', schema: {} as never } }));
    expect(blank).toMatchObject({ text: '   ', stopReason: 'end_turn' });
    expect(blank.parsed).toBeUndefined();
    expect(json.parsed).toEqual({ a: 1 });
  });
});

describe('FakeLlmClient 대체 모델(09 8.3)', () => {
  it('LLM_REFUSED: Opus 요청 거절 뒤 task#fallback 스크립트를 소비한다(호출 기록은 1건)', async () => {
    const fake = createFake();
    fake.script('document_generation', [{ stopReason: 'refusal' }]);
    fake.script('document_generation#fallback', [
      { ok: scriptedResult({ model: 'claude-sonnet-5-5', text: '대체 응답' }) },
    ]);

    const result = await fake.generate(request({ task: 'document_generation' }));

    expect(result).toMatchObject({ text: '대체 응답', model: 'claude-sonnet-5-5' });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({ fallbackEnabled: true, usedFallback: true });
  });

  it('LLM_REFUSED: 대체 스크립트까지 거절이면 거절 응답을 돌려준다', async () => {
    const fake = createFake();
    fake.script('document_generation', [{ stopReason: 'refusal' }]);
    fake.script('document_generation#fallback', [{ stopReason: 'refusal' }]);
    const result = await fake.generate(request({ task: 'document_generation' }));
    expect(result.stopReason).toBe('refusal');
  });

  it('Haiku 요청이나 LLM_REFUSAL_FALLBACK=off이면 fallback 스크립트를 소비하지 않는다', async () => {
    const haiku = createFake();
    haiku.script('input_filter', [{ stopReason: 'refusal' }]);
    haiku.script('input_filter#fallback', [{ text: '쓰면 안 됨' }]);
    const off = createFake({ env: testEnv({ LLM_REFUSAL_FALLBACK: 'off' }) });
    off.script('document_generation', [{ stopReason: 'refusal' }]);
    off.script('document_generation#fallback', [{ text: '쓰면 안 됨' }]);

    expect((await haiku.generate(request())).stopReason).toBe('refusal');
    expect((await off.generate(request({ task: 'document_generation' }))).stopReason).toBe(
      'refusal',
    );
    expect(haiku.calls[0]?.fallbackEnabled).toBe(false);
    expect(off.calls[0]?.fallbackEnabled).toBe(false);
  });
});

describe('FakeLlmClient 호출 기록·사용량·토큰·진행', () => {
  it('calls에 라우팅 모델·effort·maxTokens·cacheBlocks를 기록한다', async () => {
    const fake = createFake();
    await fake.generate(request({ task: 'episode_summary', effort: 'high' }));
    expect(fake.calls[0]).toMatchObject({
      task: 'episode_summary',
      model: 'claude-haiku-5-5',
      effort: 'high',
      maxTokens: 8_000,
      cacheBlocks: ['5m', false],
      outputSchemaName: null,
      meta: { jobId: 'job-1', purpose: 'initial' },
    });
  });

  it('픽스처 usage는 그대로 쓰고 빠진 값은 0이다', async () => {
    const fake = createFake({ set: 'alt' });
    const result = await fake.generate(request());
    expect(result.usage).toEqual({
      inputTokens: 321,
      outputTokens: 45,
      cacheReadTokens: 12,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      webSearchRequests: 0,
    });
  });

  it('usage가 없으면 글자 수 규칙이고, 같은 작업 2번째 호출부터 캐시 블록 글자 수가 cacheRead다', async () => {
    const fake = createFake();
    fake.script('input_filter', [{ text: '12345' }, { text: '12345' }, { text: '12345' }]);
    const totalChars = '고정 규칙 블록'.length + '문서 묶음'.length + '입력 원문'.length;
    const cachedChars = '고정 규칙 블록'.length;

    const first = await fake.generate(request());
    const second = await fake.generate(request());
    const otherJob = await fake.generate(request({ meta: { ...request().meta, jobId: 'job-2' } }));

    expect(first.usage).toMatchObject({
      inputTokens: totalChars,
      outputTokens: 5,
      cacheReadTokens: 0,
    });
    expect(second.usage).toMatchObject({
      inputTokens: totalChars - cachedChars,
      cacheReadTokens: cachedChars,
    });
    expect(otherJob.usage.cacheReadTokens).toBe(0);
  });

  it('EC-DOC-12: countTokens는 글자 수 × 1.0이고 tokenCountOverride로 고정한다', async () => {
    const fake = createFake();
    const signal = new AbortController().signal;
    const req = request();
    const chars = '고정 규칙 블록'.length + '문서 묶음'.length + '입력 원문'.length;

    expect(await fake.countTokens(req, signal)).toBe(chars);
    fake.tokenCountOverride(200_000);
    expect(await fake.countTokens(req, signal)).toBe(200_000);
    fake.reset();
    expect(await fake.countTokens(req, signal)).toBe(chars);
  });

  it('onProgress를 출력 1,000자마다 부른다', async () => {
    const fake = createFake();
    fake.script('input_filter', [{ text: 'a'.repeat(2_500) }]);
    const progress: number[] = [];
    await fake.generate(request({ onProgress: (p) => progress.push(p.outputChars) }));
    expect(progress).toEqual([1_000, 2_000]);
  });

  it('reset()은 호출 기록과 스크립트를 비운다', async () => {
    const fake = createFake();
    fake.script('input_filter', [{ text: '스크립트' }]);
    fake.reset();
    const result = await fake.generate(request());
    expect(result.parsed).toEqual({ verdict: 'allow', reasons: [] });
    expect(fake.calls).toHaveLength(1);
  });
});
