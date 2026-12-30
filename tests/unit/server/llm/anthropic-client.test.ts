import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from '@anthropic-ai/sdk';
import type { ErrorType } from '@anthropic-ai/sdk/resources/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { ExternalError } from '@/server/errors';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import {
  AnthropicLlmClient,
  type AnthropicEnv,
  type AnthropicSdk,
  createAnthropicSdk,
  FALLBACK_BETA,
  parseRetryAfterMs,
  STREAM_STALL_MS,
  toExternalError,
} from '@/server/llm/anthropic-client';
import type { LlmRequest } from '@/server/llm/client';
import { classifyError } from '@/server/llm/retry';

import { FakeClock } from '../../../helpers/fake-clock';

const testEnv = (overrides: Partial<AnthropicEnv> = {}): AnthropicEnv => ({
  LLM_MODEL_GENERATION: 'claude-opus-5-5',
  LLM_MODEL_REVIEW: 'claude-sonnet-5-5',
  LLM_MODEL_LIGHT: 'claude-haiku-5-5',
  LLM_EFFORT_OVERRIDES: {},
  LLM_GENERATION_CACHE_TTL: '1h',
  LLM_REFUSAL_FALLBACK: 'default',
  ...overrides,
});

const finalMessage = (overrides: Record<string, unknown> = {}) => ({
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [
    { type: 'thinking', thinking: '생각 블록', signature: 'sig' },
    { type: 'text', text: '첫 문단 ' },
    { type: 'text', text: '둘째 문단' },
  ],
  stop_reason: 'end_turn',
  stop_details: null,
  usage: {
    input_tokens: 120,
    output_tokens: 45,
    cache_read_input_tokens: 3_000,
    cache_creation_input_tokens: 700,
    cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 500 },
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 },
  },
  ...overrides,
});

type StreamEvent = { type: 'text'; text: string } | { type: 'thinking'; thinking: string };

// MessageStream 스텁. play()가 이벤트를 흘리고 finish()·fail()로 finalMessage를 끝낸다. 신호가 중단되면 APIUserAbortError로 끝난다.
class StubStream {
  readonly request_id = 'req_stub_1';
  private readonly listeners = new Map<string, ((arg?: unknown) => void)[]>();
  private resolve!: (m: unknown) => void;
  private reject!: (e: unknown) => void;
  private readonly done: Promise<unknown>;

  constructor(signal: AbortSignal | undefined) {
    this.done = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
    signal?.addEventListener(
      'abort',
      () => {
        this.reject(new APIUserAbortError());
      },
      { once: true },
    );
  }

  on(event: string, listener: (arg?: unknown) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  emit(event: StreamEvent) {
    for (const l of this.listeners.get('streamEvent') ?? []) l(event);
    if (event.type === 'text') for (const l of this.listeners.get('text') ?? []) l(event.text);
  }

  finish(message: unknown = finalMessage()) {
    this.resolve(message);
  }

  fail(error: unknown) {
    this.reject(error);
  }

  finalMessage() {
    return this.done;
  }
}

interface StubCall {
  api: 'messages' | 'beta';
  params: Record<string, unknown>;
  stream: StubStream;
}

// SDK 스텁. onStream으로 스트림이 만들어질 때 동작을 정한다(기본: 즉시 finish).
const createSdk = (
  onStream: (stream: StubStream) => void = (s) => {
    s.finish();
  },
) => {
  const calls: StubCall[] = [];
  const make =
    (api: StubCall['api']) =>
    (params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      const stream = new StubStream(options?.signal);
      calls.push({ api, params, stream });
      queueMicrotask(() => {
        onStream(stream);
      });
      return stream;
    };
  const countTokens = vi.fn<
    (params: Record<string, unknown>, options?: unknown) => Promise<{ input_tokens: number }>
  >(() => Promise.resolve({ input_tokens: 1_234 }));
  const sdk = {
    messages: { stream: make('messages'), countTokens },
    beta: { messages: { stream: make('beta') } },
  } as unknown as AnthropicSdk;
  return { sdk, calls, countTokens };
};

const request = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  task: 'document_generation',
  system: [
    { text: '고정 규칙 블록 A', cache: '1h' },
    { text: '문서 묶음 블록 B', cache: '1h' },
  ],
  messages: [{ role: 'user', content: [{ text: '생성 지시' }] }],
  signal: new AbortController().signal,
  meta: { jobId: 'job-1', attempt: 1, purpose: 'initial', promptVersion: 'p1' },
  ...overrides,
});

const createClient = (sdk: AnthropicSdk, env = testEnv(), clock = new FakeClock()) =>
  new AnthropicLlmClient({ sdk, env, clock });

const apiError = (status: number, headers: Record<string, string> = {}, type = 'api_error') =>
  APIError.generate(
    status,
    { type: 'error', error: { type, message: 'stub' } },
    undefined,
    new Headers(headers),
  );

// SSE error 이벤트는 SDK가 status 없이 type만 채워 만든다(core/streaming)
const midStreamError = (type: ErrorType) =>
  new APIError(undefined, { type: 'error', error: { type } }, undefined, new Headers(), type);

describe('AnthropicLlmClient 요청 변환(09 8·9·10장, D-395)', () => {
  it('D-131: Opus 호출은 대체 모델을 켜 beta 스트림에 fallbacks·베타 헤더를 붙인다', async () => {
    const { sdk, calls } = createSdk();
    await createClient(sdk).generate(request());

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.api).toBe('beta');
    expect(call?.params).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: 64_000,
      system: [
        {
          type: 'text',
          text: '고정 규칙 블록 A',
          cache_control: { type: 'ephemeral', ttl: '1h' },
        },
        {
          type: 'text',
          text: '문서 묶음 블록 B',
          cache_control: { type: 'ephemeral', ttl: '1h' },
        },
      ],
      messages: [{ role: 'user', content: [{ type: 'text', text: '생성 지시' }] }],
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high' },
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
    });
  });

  it('D-131: LLM_REFUSAL_FALLBACK=off이면 일반 스트림을 쓰고 대체 모델 옵션을 붙이지 않는다', async () => {
    const { sdk, calls } = createSdk();
    await createClient(sdk, testEnv({ LLM_REFUSAL_FALLBACK: 'off' })).generate(request());

    expect(calls[0]?.api).toBe('messages');
    expect(calls[0]?.params).not.toHaveProperty('betas');
    expect(calls[0]?.params).not.toHaveProperty('fallbacks');
  });

  it('D-131: Haiku 호출(input_filter)은 대체 모델을 켜도 일반 스트림을 쓴다', async () => {
    const { sdk, calls } = createSdk();
    await createClient(sdk).generate(
      request({ task: 'input_filter', system: [{ text: '경량 규칙', cache: '5m' }] }),
    );

    expect(calls[0]?.api).toBe('messages');
    expect(calls[0]?.params).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 4_000,
      output_config: { effort: 'low' },
      system: [
        { type: 'text', text: '경량 규칙', cache_control: { type: 'ephemeral', ttl: '5m' } },
      ],
    });
    expect(calls[0]?.params).not.toHaveProperty('fallbacks');
  });

  it('D-131: Sonnet 심사 호출도 대체 모델을 켠다', async () => {
    const { sdk, calls } = createSdk();
    await createClient(sdk).generate(
      request({ task: 'copyright_review', system: [{ text: '심사 규칙', cache: '5m' }] }),
    );

    expect(calls[0]?.api).toBe('beta');
    expect(calls[0]?.params).toMatchObject({ model: 'claude-sonnet-5-5', fallbacks: 'default' });
  });

  it('D-16: 요청 maxTokens·effort·tools가 라우팅 기본값보다 먼저이고, 메시지 cache 표지와 API 블록을 보존한다', async () => {
    const { sdk, calls } = createSdk();
    const tool = { type: 'web_search_20260209', name: 'web_search', max_uses: 1 };
    const apiBlock = { type: 'tool_result', tool_use_id: 't1', content: '결과' };
    await createClient(sdk).generate(
      request({
        maxTokens: 9_000,
        effort: 'medium',
        tools: [tool],
        messages: [
          { role: 'user', content: [{ text: '앞부분', cache: '5m' }, { text: '지시' }] },
          { role: 'assistant', content: [apiBlock] },
        ],
      }),
    );

    expect(calls[0]?.params).toMatchObject({
      max_tokens: 9_000,
      output_config: { effort: 'medium' },
      tools: [tool],
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '앞부분', cache_control: { type: 'ephemeral', ttl: '5m' } },
            { type: 'text', text: '지시' },
          ],
        },
        { role: 'assistant', content: [apiBlock] },
      ],
    });
  });

  it('NFR-205: 캐시 중단점이 2개를 넘으면 요청을 보내지 않고 실패한다', async () => {
    const { sdk, calls } = createSdk();
    const system = [
      { text: 'A', cache: '1h' as const },
      { text: 'B', cache: '1h' as const },
      { text: 'C', cache: '5m' as const },
    ];
    await expect(createClient(sdk).generate(request({ system }))).rejects.toThrow(/중단점/);
    expect(calls).toHaveLength(0);
  });

  it('D-404: outputSchema는 parse 함수 없는 JSON Schema로 보내고, 스키마에 맞지 않아도 JSON.parse 결과를 돌려준다', async () => {
    const { sdk, calls } = createSdk((s) => {
      s.finish(finalMessage({ content: [{ type: 'text', text: '{"verdict":42}' }] }));
    });
    const schema = z.object({ verdict: z.enum(['pass', 'fail']) });
    const result = await createClient(sdk).generate(
      request({
        task: 'input_filter',
        system: [{ text: '경량 규칙', cache: '5m' }],
        outputSchema: { name: 'filter', schema },
      }),
    );

    const format = (calls[0]?.params.output_config as { format: Record<string, unknown> }).format;
    expect(format.type).toBe('json_schema');
    expect(format.schema).toMatchObject({ type: 'object', properties: { verdict: {} } });
    expect(format).not.toHaveProperty('parse');
    expect(result.parsed).toEqual({ verdict: 42 });
  });

  it('D-404: outputSchema 응답이 JSON이 아니면 parsed는 비어 있다', async () => {
    const { sdk } = createSdk((s) => {
      s.finish(finalMessage({ content: [{ type: 'text', text: '잘린 {"a":' }] }));
    });
    const result = await createClient(sdk).generate(
      request({ outputSchema: { name: 'x', schema: z.object({ a: z.number() }) } }),
    );
    expect(result).not.toHaveProperty('parsed');
  });
});

describe('AnthropicLlmClient 응답 변환(09 8.3·11장, D-390)', () => {
  it('D-390: text는 thinking을 빼고 결합하고 usage·모델·요청 ID·ttfb·소요 시간을 매핑한다', async () => {
    const clock = new FakeClock();
    let stream: StubStream | undefined;
    const { sdk } = createSdk((s) => {
      stream = s;
    });
    const pending = createClient(sdk, testEnv(), clock).generate(request());
    await clock.advance(1_500);
    stream?.emit({ type: 'text', text: '첫' });
    await clock.advance(2_000);
    stream?.finish(finalMessage({ model: 'claude-sonnet-5-5' }));
    const result = await pending;

    expect(result).toMatchObject({
      text: '첫 문단 둘째 문단',
      model: 'claude-sonnet-5-5',
      stopReason: 'end_turn',
      refusalCategory: null,
      usage: {
        inputTokens: 120,
        outputTokens: 45,
        cacheReadTokens: 3_000,
        cacheWrite5mTokens: 200,
        cacheWrite1hTokens: 500,
        webSearchRequests: 2,
      },
      requestId: 'req_stub_1',
      ttfbMs: 1_500,
      durationMs: 3_500,
    });
    expect(result.content).toHaveLength(3);
    expect(result).not.toHaveProperty('parsed');
  });

  it('LLM_REFUSED: 거절 응답은 stopReason·stop_details.category를 그대로 넘긴다', async () => {
    const { sdk } = createSdk((s) => {
      s.finish(
        finalMessage({
          content: [],
          stop_reason: 'refusal',
          stop_details: { type: 'refusal', category: 'cyber' },
        }),
      );
    });
    const result = await createClient(sdk).generate(request());
    expect(result).toMatchObject({ text: '', stopReason: 'refusal', refusalCategory: 'cyber' });
    expect(result.ttfbMs).toBeNull();
  });

  it('D-126: cache_creation 세부 내역이 없으면 쓰기 토큰 전체를 5m로 보고 빠진 값은 0이다', async () => {
    const { sdk } = createSdk((s) => {
      s.finish(
        finalMessage({
          usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 80 },
        }),
      );
    });
    const result = await createClient(sdk).generate(request());
    expect(result.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWrite5mTokens: 80,
      cacheWrite1hTokens: 0,
      webSearchRequests: 0,
    });
  });

  it('D-404: 진행 콜백은 텍스트 델타마다 누적 글자 수로 부르고 thinking 델타는 세지 않는다', async () => {
    const progress: { outputTokens: number; outputChars: number }[] = [];
    const { sdk } = createSdk((s) => {
      s.emit({ type: 'thinking', thinking: '생각은 세지 않음' });
      s.emit({ type: 'text', text: '가나다' });
      s.emit({ type: 'text', text: '라마' });
      s.finish();
    });
    await createClient(sdk).generate(request({ onProgress: (p) => progress.push(p) }));
    expect(progress).toEqual([
      { outputTokens: 3, outputChars: 3 },
      { outputTokens: 5, outputChars: 5 },
    ]);
  });
});

describe('AnthropicLlmClient 오류 변환(09 5.1, NFR-301)', () => {
  it.each([
    [apiError(429, { 'retry-after': '3' }, 'rate_limit_error'), RetryableExternalError, 'http_429'],
    [apiError(408), RetryableExternalError, 'http_408'],
    [apiError(500), RetryableExternalError, 'http_500'],
    [apiError(503), RetryableExternalError, 'http_503'],
    [apiError(529, {}, 'overloaded_error'), RetryableExternalError, 'http_529'],
    [apiError(400, {}, 'invalid_request_error'), NonRetryableExternalError, 'http_400'],
    [apiError(401, {}, 'authentication_error'), NonRetryableExternalError, 'http_401'],
    [apiError(403), NonRetryableExternalError, 'http_403'],
    [apiError(404), NonRetryableExternalError, 'http_404'],
    [apiError(413), NonRetryableExternalError, 'http_413'],
    [new APIConnectionError({ message: 'reset' }), RetryableExternalError, 'connection'],
    [new APIConnectionTimeoutError(), RetryableExternalError, 'timeout'],
    [midStreamError('overloaded_error'), RetryableExternalError, 'stream_overloaded_error'],
    [
      midStreamError('invalid_request_error'),
      NonRetryableExternalError,
      'stream_invalid_request_error',
    ],
  ])('NFR-301: %s → %s(%s)', async (sdkError, expectedClass, reason) => {
    const { sdk } = createSdk((s) => {
      s.fail(sdkError);
    });
    const error = await createClient(sdk)
      .generate(request())
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(expectedClass);
    expect((error as ExternalError).reason).toBe(reason);
    expect((error as ExternalError).cause.original).toBe(sdkError);
  });

  it('NFR-301: 429의 status·type·retry-after가 cause에 남고 재시도 분류는 transient다', async () => {
    const { sdk } = createSdk((s) => {
      s.fail(apiError(429, { 'retry-after': '3' }, 'rate_limit_error'));
    });
    const error = (await createClient(sdk)
      .generate(request())
      .catch((e: unknown) => e)) as ExternalError;
    expect(error.status).toBe(429);
    expect(error.cause.type).toBe('rate_limit_error');
    expect(error.retryAfterMs).toBe(3_000);
    expect(classifyError(error)).toBe('transient');
  });

  it('D-119: retry-after-ms가 먼저이고, HTTP 날짜·잘못된 값도 처리한다', () => {
    const now = Date.UTC(2026, 0, 1);
    expect(
      parseRetryAfterMs(new Headers({ 'retry-after-ms': '1500', 'retry-after': '9' }), now),
    ).toBe(1_500);
    expect(
      parseRetryAfterMs(new Headers({ 'retry-after': new Date(now + 5_000).toUTCString() }), now),
    ).toBe(5_000);
    expect(parseRetryAfterMs(new Headers({ 'retry-after': 'soon' }), now)).toBeUndefined();
    expect(parseRetryAfterMs(new Headers(), now)).toBeUndefined();
    expect(parseRetryAfterMs(undefined, now)).toBeUndefined();
  });

  it('NFR-301: 분류할 수 없는 오류는 그대로 둔다', () => {
    const plain = new TypeError('bug');
    expect(toExternalError(plain, 0)).toBe(plain);
  });

  it('NFR-301: 호출자 신호로 중단되면 외부 오류로 바꾸지 않고 신호 사유를 그대로 던진다', async () => {
    const controller = new AbortController();
    const { sdk } = createSdk(() => {
      controller.abort(new DOMException('deadline', 'TimeoutError'));
    });
    const error = await createClient(sdk)
      .generate(request({ signal: controller.signal }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DOMException);
    expect((error as DOMException).name).toBe('TimeoutError');
  });

  it('NFR-301: 이미 중단된 신호면 SDK를 부르지 않는다', async () => {
    const controller = new AbortController();
    controller.abort();
    const { sdk, calls } = createSdk();
    await expect(
      createClient(sdk).generate(request({ signal: controller.signal })),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('AnthropicLlmClient 스트림 무응답 감시(09 5.3)', () => {
  it('NFR-301: 60초 동안 이벤트가 없으면 스트림을 끊고 stream_stalled 일시 오류로 끝난다', async () => {
    const clock = new FakeClock();
    let stream: StubStream | undefined;
    const { sdk } = createSdk((s) => {
      stream = s;
    });
    const settled = createClient(sdk, testEnv(), clock)
      .generate(request())
      .catch((e: unknown) => e);
    await clock.advance(STREAM_STALL_MS - 1);
    expect(stream).toBeDefined();
    await clock.advance(1);
    const error = await settled;
    expect(error).toBeInstanceOf(RetryableExternalError);
    expect((error as ExternalError).reason).toBe('stream_stalled');
    expect(classifyError(error)).toBe('transient');
  });

  it('NFR-301: 이벤트가 오면 무응답 시간을 다시 재고, 정상 종료 뒤에는 감시 대기를 남기지 않는다', async () => {
    const clock = new FakeClock();
    let stream: StubStream | undefined;
    const { sdk } = createSdk((s) => {
      stream = s;
    });
    let settledWith: unknown;
    const pending = createClient(sdk, testEnv(), clock)
      .generate(request())
      .then(
        (r) => (settledWith = r),
        (e: unknown) => (settledWith = e),
      );
    await clock.advance(40_000);
    stream?.emit({ type: 'text', text: '진행' });
    await clock.advance(40_000);
    expect(settledWith).toBeUndefined();
    stream?.finish();
    await pending;
    expect(settledWith).toMatchObject({ text: '첫 문단 둘째 문단' });
    await clock.advance(0);
    expect(clock.pendingCount).toBe(0);
  });
});

describe('AnthropicLlmClient countTokens(09 5.3)', () => {
  it('D-16: 라우팅 모델·system·messages·tools로 countTokens를 부르고 신호를 넘긴다', async () => {
    const { sdk, countTokens } = createSdk();
    const signal = new AbortController().signal;
    const tool = { type: 'web_search_20260209', name: 'web_search' };
    const n = await createClient(sdk).countTokens(
      {
        task: 'episode_summary',
        system: [{ text: '요약 규칙', cache: '5m' }],
        messages: [{ role: 'user', content: [{ text: '본문' }] }],
        tools: [tool],
      },
      signal,
    );

    expect(n).toBe(1_234);
    expect(countTokens).toHaveBeenCalledWith(
      {
        model: 'claude-haiku-5-5',
        system: [
          { type: 'text', text: '요약 규칙', cache_control: { type: 'ephemeral', ttl: '5m' } },
        ],
        messages: [{ role: 'user', content: [{ type: 'text', text: '본문' }] }],
        tools: [tool],
      },
      { signal },
    );
  });

  it('NFR-301: countTokens 오류도 같은 표로 외부 오류로 바꾼다', async () => {
    const { sdk, countTokens } = createSdk();
    countTokens.mockRejectedValueOnce(apiError(529, {}, 'overloaded_error'));
    const error = await createClient(sdk)
      .countTokens({ task: 'input_filter', system: [], messages: [] }, new AbortController().signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RetryableExternalError);
    expect((error as ExternalError).reason).toBe('http_529');
  });
});

describe('createAnthropicSdk(D-393)', () => {
  it('D-393: API 키가 없으면 만들지 않는다', () => {
    expect(() => createAnthropicSdk({ ANTHROPIC_API_KEY: undefined })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('D-393: SDK 자체 재시도를 끈 인스턴스를 만든다(네트워크 호출 없음)', () => {
    const sdk = createAnthropicSdk({ ANTHROPIC_API_KEY: 'sk-test-dummy' });
    expect(sdk.maxRetries).toBe(0);
  });
});
