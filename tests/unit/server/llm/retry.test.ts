import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { createLogger } from '@/server/infra/logger';
import type { LlmClient, LlmCountTokensRequest, LlmRequest, LlmResult } from '@/server/llm/client';
import { classifyError, RETRY_MAX_DELAY_MS, retryDelayMs, withRetry } from '@/server/llm/retry';

import { FakeClock } from '../../../helpers/fake-clock';

const createMemoryLogger = () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'info', destination: stream });
  const lines = (event?: string) =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => event === undefined || line.event === event);
  return { logger, lines };
};

const okResult = (overrides: Partial<LlmResult> = {}): LlmResult => ({
  text: '결과',
  content: [],
  model: 'claude-haiku-5-5',
  stopReason: 'end_turn',
  usage: {
    inputTokens: 120,
    outputTokens: 30,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 0,
  },
  durationMs: 450,
  requestId: 'req_1',
  ttfbMs: 80,
  ...overrides,
});

type Step = { ok: LlmResult } | { error: unknown };

// 스텁 클라이언트: 호출마다 steps를 하나씩 소비한다. 받은 요청의 meta를 기록한다.
const stubClient = (steps: Step[], countSteps: Step[] = []) => {
  const calls: LlmRequest['meta'][] = [];
  let countCalls = 0;
  const client: LlmClient = {
    generate<T>(req: LlmRequest<T>) {
      calls.push(req.meta);
      const step = steps.shift();
      if (!step) throw new Error('stub: no more steps');
      if ('error' in step) return Promise.reject(step.error as Error);
      return Promise.resolve(step.ok as LlmResult<T>);
    },
    countTokens() {
      countCalls += 1;
      const step = countSteps.shift();
      if (!step) throw new Error('stub: no more count steps');
      if ('error' in step) return Promise.reject(step.error as Error);
      return Promise.resolve(step.ok.usage.inputTokens);
    },
  };
  return { client, calls, countCalls: () => countCalls };
};

const request = (signal = new AbortController().signal): LlmRequest => ({
  task: 'input_filter',
  system: [{ text: '블록 A', cache: '5m' }],
  messages: [{ role: 'user', content: [{ text: '입력' }] }],
  signal,
  meta: { jobId: 'job-1', attempt: 1, purpose: 'initial', promptVersion: 'p-test' },
});

const http = (status: number, retryAfterMs?: number) =>
  status === 429 || status === 529 || status >= 500 || status === 408
    ? new RetryableExternalError(`http_${String(status)}`, {
        status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      })
    : new NonRetryableExternalError(`http_${String(status)}`, { status });

// 거절·실패 promise가 처리되지 않은 채 남지 않도록 결과를 먼저 붙잡고 시계를 모두 진행한다.
const settle = async <T>(clock: FakeClock, promise: Promise<T>) => {
  const outcome = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await clock.runAll();
  return outcome;
};

const setup = (steps: Step[], opts: { deadlineAt?: number; countSteps?: Step[] } = {}) => {
  const clock = new FakeClock();
  const { logger, lines } = createMemoryLogger();
  const stub = stubClient(steps, opts.countSteps);
  const client = withRetry(stub.client, {
    clock,
    logger,
    random: () => 0.5,
    ...(opts.deadlineAt === undefined ? {} : { deadlineAt: opts.deadlineAt }),
  });
  return { clock, lines, stub, client };
};

describe('retry.ts 재시도 정책(09 5.1, D-119)', () => {
  it('D-119: 지터는 기본 대기 2·8·30초의 ±20% 안이고 4번째 이후는 30초 기준이다', () => {
    expect(retryDelayMs(0, () => 0.5)).toBe(2_000);
    expect(retryDelayMs(0, () => 0)).toBe(1_600);
    expect(retryDelayMs(0, () => 0.999_999)).toBe(2_400);
    expect(retryDelayMs(1, () => 0.5)).toBe(8_000);
    expect(retryDelayMs(2, () => 0)).toBe(24_000);
    expect(retryDelayMs(2, () => 0.999_999)).toBe(36_000);
    expect(retryDelayMs(5, () => 0.5)).toBe(30_000);
    for (let i = 0; i < 200; i++) {
      const d = retryDelayMs(1, Math.random);
      expect(d).toBeGreaterThanOrEqual(6_400);
      expect(d).toBeLessThanOrEqual(9_600);
    }
  });

  it('D-119: retry-after가 기본값보다 길면 헤더 값을 쓰고, 상한은 120초다', () => {
    expect(retryDelayMs(0, () => 0.5, 5_000)).toBe(5_000);
    expect(retryDelayMs(1, () => 0.5, 5_000)).toBe(8_000);
    expect(retryDelayMs(0, () => 0.5, 600_000)).toBe(RETRY_MAX_DELAY_MS);
  });

  it('NFR-301: 오류 분류는 09 5.1 표를 따른다', () => {
    for (const status of [408, 429, 500, 502, 503, 504, 529]) {
      expect(classifyError(http(status))).toBe('transient');
      expect(classifyError(Object.assign(new Error('raw'), { status }))).toBe('transient');
    }
    for (const status of [400, 401, 403, 404, 413]) {
      expect(classifyError(http(status))).toBe('nonRetryable');
      expect(classifyError(Object.assign(new Error('raw'), { status }))).toBe('nonRetryable');
    }
    expect(classifyError(new RetryableExternalError('connection'))).toBe('transient');
    expect(classifyError(new RetryableExternalError('timeout'))).toBe('transient');
    expect(classifyError(new RetryableExternalError('stream_stalled'))).toBe('transient');
    expect(classifyError(new NonRetryableExternalError('refused'))).toBe('refused');
    expect(classifyError(new TypeError('bug'))).toBe('nonRetryable');
  });

  it('NFR-301: 429 2회 후 성공하면 대기 2·8초 뒤 결과를 돌려주고 purpose가 retry_transient로 바뀐다', async () => {
    const { clock, lines, stub, client } = setup([
      { error: http(429) },
      { error: http(429) },
      { ok: okResult() },
    ]);
    const outcome = await settle(clock, client.generate(request()));
    expect(outcome).toEqual({ value: okResult() });
    expect(clock.sleeps).toEqual([2_000, 8_000]);
    expect(stub.calls.map((m) => [m.attempt, m.purpose])).toEqual([
      [1, 'initial'],
      [2, 'retry_transient'],
      [3, 'retry_transient'],
    ]);
    expect(lines('llm.retry').map((l) => [l.attempt, l.delayMs, l.reason])).toEqual([
      [1, 2_000, 'http_429'],
      [2, 8_000, 'http_429'],
    ]);
  });

  it('LLM_UNAVAILABLE: 529가 4회 이어지면 대기 2+8+30초 후 마지막 오류를 던진다', async () => {
    const steps = Array.from({ length: 4 }, () => ({ error: http(529) }));
    const { clock, stub, client } = setup(steps);
    const outcome = await settle(clock, client.generate(request()));
    expect(outcome).toMatchObject({ error: { reason: 'http_529', retryable: true } });
    expect(clock.sleeps).toEqual([2_000, 8_000, 30_000]);
    expect(stub.calls).toHaveLength(4);
  });

  it('NFR-301: 비재시도 오류(400·401·403·404·413)는 대기 없이 바로 실패한다', async () => {
    for (const status of [400, 401, 403, 404, 413]) {
      const { clock, stub, client } = setup([{ error: http(status) }]);
      const outcome = await settle(clock, client.generate(request()));
      expect(outcome).toMatchObject({ error: { status, retryable: false } });
      expect(clock.sleeps).toEqual([]);
      expect(stub.calls).toHaveLength(1);
    }
  });

  it('NFR-301: 남은 마감 시간보다 대기가 길면 기다리지 않고 마지막 오류를 던진다', async () => {
    const start = new FakeClock().now();
    const { clock, stub, client } = setup([{ error: http(503) }, { error: http(503) }], {
      deadlineAt: start + 5_000,
    });
    const outcome = await settle(clock, client.generate(request()));
    expect(outcome).toMatchObject({ error: { reason: 'http_503' } });
    // 첫 대기 2초는 마감 안, 두 번째 대기 8초는 마감을 넘는다
    expect(clock.sleeps).toEqual([2_000]);
    expect(stub.calls).toHaveLength(2);
  });

  it('NFR-301: 신호가 중단된 뒤의 오류는 재시도하지 않는다', async () => {
    const ac = new AbortController();
    ac.abort(new DOMException('canceled', 'AbortError'));
    const { clock, stub, client } = setup([{ error: new RetryableExternalError('timeout') }]);
    const outcome = await settle(clock, client.generate(request(ac.signal)));
    expect(outcome).toMatchObject({ error: { reason: 'timeout' } });
    expect(clock.sleeps).toEqual([]);
    expect(stub.calls).toHaveLength(1);
  });

  it('NFR-301: 재시도 대기 중 취소되면 대기를 끊고 신호 사유로 끝난다', async () => {
    const ac = new AbortController();
    const { clock, stub, client } = setup([{ error: http(429) }, { ok: okResult() }]);
    const outcome = client.generate(request(ac.signal)).then(
      () => 'resolved',
      (e: unknown) => e,
    );
    await clock.advance(0);
    expect(clock.pendingCount).toBe(1);
    const reason = new DOMException('canceled', 'AbortError');
    ac.abort(reason);
    expect(await outcome).toBe(reason);
    expect(stub.calls).toHaveLength(1);
  });

  it('LLM_REFUSED: stop_reason = refusal이면 재시도 없이 refused 비재시도 오류로 바꾼다', async () => {
    const refusal = okResult({ stopReason: 'refusal', refusalCategory: 'cyber' });
    const { clock, lines, stub, client } = setup([{ ok: refusal }]);
    const outcome = await settle(clock, client.generate(request()));
    expect(outcome).toMatchObject({ error: { reason: 'refused', retryable: false } });
    const { error } = outcome as { error: NonRetryableExternalError };
    expect(error).toBeInstanceOf(NonRetryableExternalError);
    expect(error.cause.refusalCategory).toBe('cyber');
    expect(clock.sleeps).toEqual([]);
    expect(stub.calls).toHaveLength(1);
    expect(lines('llm.call')).toHaveLength(1);
    expect(lines('llm.call')[0]).toMatchObject({ stopReason: 'refusal' });
  });

  it('D-119: countTokens도 같은 정책으로 재시도하고 llm.call 없이 llm.retry만 남긴다', async () => {
    const count = (n: number) => ({
      ok: okResult({ usage: { ...okResult().usage, inputTokens: n } }),
    });
    const { clock, lines, stub, client } = setup([], {
      countSteps: [{ error: http(500) }, count(1_234)],
    });
    const req: LlmCountTokensRequest = {
      task: 'input_filter',
      system: [{ text: '블록 A' }],
      messages: [],
    };
    const outcome = await settle(clock, client.countTokens(req, new AbortController().signal));
    expect(outcome).toEqual({ value: 1_234 });
    expect(clock.sleeps).toEqual([2_000]);
    expect(stub.countCalls()).toBe(2);
    expect(lines('llm.call')).toHaveLength(0);
    expect(lines('llm.retry')).toHaveLength(1);
  });
});

describe('retry.ts llm.call 로그(09 11.1, NFR-603, D-389)', () => {
  it('NFR-603: 성공·실패를 포함한 시도마다 llm.call 1줄을 남기고 원문은 넣지 않는다', async () => {
    const { clock, lines, stub, client } = setup([
      { error: http(503) },
      { error: new RetryableExternalError('stream_stalled') },
      { ok: okResult() },
    ]);
    await settle(clock, client.generate(request()));
    const calls = lines('llm.call');
    expect(calls).toHaveLength(stub.calls.length);

    expect(calls[0]).toMatchObject({
      jobId: 'job-1',
      task: 'input_filter',
      model: 'claude-haiku-5-5',
      effort: 'low',
      attempt: 1,
      purpose: 'initial',
      stopReason: null,
      inputTokens: 0,
      outputTokens: 0,
      promptVersion: 'p-test',
      requestIdAnthropic: null,
      errorReason: 'http_503',
    });
    expect(calls[1]).toMatchObject({ attempt: 2, errorReason: 'stream_stalled' });
    expect(calls[2]).toMatchObject({
      attempt: 3,
      purpose: 'retry_transient',
      model: 'claude-haiku-5-5',
      stopReason: 'end_turn',
      durationMs: 450,
      inputTokens: 120,
      outputTokens: 30,
      cacheReadTokens: 0,
      cacheWrite5mTokens: 0,
      cacheWrite1hTokens: 0,
      webSearchRequests: 0,
      requestIdAnthropic: 'req_1',
      ttfbMs: 80,
    });
    expect(calls[2]).not.toHaveProperty('errorReason');
    const serialized = JSON.stringify(calls);
    expect(serialized).not.toContain('블록 A');
    expect(serialized).not.toContain('입력');
    expect(serialized).not.toContain('결과');
  });

  it('NFR-603: 요청 effort와 자식 로거 바인딩(jobType)을 로그에 반영한다', async () => {
    const clock = new FakeClock();
    const { logger, lines } = createMemoryLogger();
    const stub = stubClient([{ ok: okResult() }]);
    const client = withRetry(stub.client, {
      clock,
      logger: logger.child({ jobType: 'episode_generation' }),
    });
    await client.generate({ ...request(), effort: 'medium' });
    expect(lines('llm.call')).toEqual([
      expect.objectContaining({ jobType: 'episode_generation', effort: 'medium' }),
    ]);
  });
});
