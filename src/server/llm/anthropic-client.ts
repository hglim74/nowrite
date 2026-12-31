import 'server-only';

// Anthropic Messages API 구현(09 8·10장, 12.1, D-393·D-395). 1회 호출만 하고 재시도는 retry.ts가 감싼다.
// 모든 호출은 스트리밍으로 보내고 finalMessage()로 받는다(09 10.1). SDK 재시도는 끄고(maxRetries 0) 타임아웃은 호출자 신호로 제어한다.
import Anthropic, {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import type { Env } from '@/server/config/env';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { abortReason, type Clock, systemClock } from '@/server/lib/clock';

import { toAnthropicSystem } from './caching';
import type {
  LlmClient,
  LlmContentBlock,
  LlmCountTokensRequest,
  LlmMessage,
  LlmRequest,
  LlmResult,
  LlmUsage,
} from './client';
import { resolveRoute, type RoutingEnv } from './models';
import { isTransientStatus } from './retry';

// 서버 측 대체 모델 베타(09 8.3, D-131·D-395)
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// 스트림 무응답 한도(09 5.3). 이 시간 동안 스트림 이벤트가 0개면 호출을 끊고 일시 오류로 본다.
export const STREAM_STALL_MS = 60_000;

// 스트림 중간 error 이벤트는 HTTP 상태가 없어 type으로 분류한다(D-404)
const TRANSIENT_ERROR_TYPES: readonly string[] = [
  'overloaded_error',
  'api_error',
  'rate_limit_error',
  'timeout_error',
];

export type AnthropicEnv = RoutingEnv & Pick<Env, 'LLM_REFUSAL_FALLBACK'>;

// 생성자에 주입하는 SDK. 단위 테스트는 messages·beta.messages만 가진 스텁을 넘긴다.
export type AnthropicSdk = Pick<Anthropic, 'messages' | 'beta'>;

export interface AnthropicLlmClientOptions {
  sdk: AnthropicSdk;
  env: AnthropicEnv;
  clock?: Clock;
}

// SDK 인스턴스 생성. 키는 env에서만 읽고 SDK 자체 재시도는 끈다(재시도는 retry.ts, 09 5.1).
export function createAnthropicSdk(env: Pick<Env, 'ANTHROPIC_API_KEY'>): Anthropic {
  if (env.ANTHROPIC_API_KEY === undefined) {
    throw new Error('[llm] ANTHROPIC_API_KEY가 없습니다');
  }
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 0 });
}

// Message·BetaMessage 중 읽는 필드만
interface StreamedMessage {
  model: string;
  content: unknown[];
  stop_reason: string | null;
  stop_details?: { category?: string | null } | null;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_creation?: {
      ephemeral_5m_input_tokens: number;
      ephemeral_1h_input_tokens: number;
    } | null;
    server_tool_use?: { web_search_requests: number } | null;
  };
}

// MessageStream·BetaMessageStream 공통으로 쓰는 부분
interface StreamLike {
  on(event: 'streamEvent', listener: () => void): unknown;
  on(event: 'text', listener: (delta: string) => void): unknown;
  finalMessage(): Promise<StreamedMessage>;
  readonly request_id: string | null | undefined;
}

type AnthropicMessageParam = Anthropic.MessageParam;

const isLlmContentBlock = (block: unknown): block is LlmContentBlock =>
  typeof block === 'object' &&
  block !== null &&
  !('type' in block) &&
  typeof (block as { text?: unknown }).text === 'string';

// LlmContentBlock은 text 블록(+cache_control)으로 바꾸고, type이 있는 API 블록(pause_turn 이어 보내기 등)은 그대로 넘긴다.
const toAnthropicContent = (content: LlmMessage['content']): unknown[] =>
  (content as unknown[]).map((block) =>
    isLlmContentBlock(block)
      ? {
          type: 'text',
          text: block.text,
          ...(block.cache ? { cache_control: { type: 'ephemeral', ttl: block.cache } } : {}),
        }
      : block,
  );

const toAnthropicMessages = (messages: LlmMessage[]): AnthropicMessageParam[] =>
  messages.map(
    (m) => ({ role: m.role, content: toAnthropicContent(m.content) }) as AnthropicMessageParam,
  );

const tryParse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const toUsage = (usage: StreamedMessage['usage']): LlmUsage => {
  const creation = usage.cache_creation;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    // 세부 내역이 없으면 쓰기 토큰 전체를 5m로 본다
    cacheWrite5mTokens: creation
      ? creation.ephemeral_5m_input_tokens
      : (usage.cache_creation_input_tokens ?? 0),
    cacheWrite1hTokens: creation ? creation.ephemeral_1h_input_tokens : 0,
    webSearchRequests: usage.server_tool_use?.web_search_requests ?? 0,
  };
};

// retry-after(초 또는 HTTP 날짜)·retry-after-ms 헤더 → ms
export function parseRetryAfterMs(headers: Headers | undefined, now: number): number | undefined {
  if (!headers) return undefined;
  const ms = Number(headers.get('retry-after-ms') ?? Number.NaN);
  if (Number.isFinite(ms) && ms >= 0) return ms;
  const raw = headers.get('retry-after');
  if (raw === null || raw.trim() === '') return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1_000 : undefined;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

// SDK 오류를 외부 오류(01 6.1-4)로 바꾼다. 분류할 수 없는 오류는 그대로 돌려준다.
export function toExternalError(e: unknown, now: number): unknown {
  if (e instanceof APIConnectionTimeoutError) {
    return new RetryableExternalError('timeout', { original: e });
  }
  if (e instanceof APIConnectionError) {
    return new RetryableExternalError('connection', { original: e });
  }
  if (e instanceof APIUserAbortError || !(e instanceof APIError)) return e;
  const type = e.type ?? undefined;
  if (typeof e.status === 'number') {
    // instanceof가 제네릭을 any로 좁히므로 기본 타입 인자로 다시 읽는다
    const retryAfterMs = parseRetryAfterMs((e as APIError).headers, now);
    const options = {
      status: e.status,
      ...(type === undefined ? {} : { type }),
      ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      original: e,
    };
    const reason = `http_${String(e.status)}`;
    return isTransientStatus(e.status)
      ? new RetryableExternalError(reason, options)
      : new NonRetryableExternalError(reason, options);
  }
  // 스트림 도중 error 이벤트(HTTP 200 뒤)
  const reason = `stream_${type ?? 'error'}`;
  const options = { ...(type === undefined ? {} : { type }), original: e };
  return type !== undefined && TRANSIENT_ERROR_TYPES.includes(type)
    ? new RetryableExternalError(reason, options)
    : new NonRetryableExternalError(reason, options);
}

export class AnthropicLlmClient implements LlmClient {
  private readonly sdk: AnthropicSdk;
  private readonly env: AnthropicEnv;
  private readonly clock: Clock;

  constructor(options: AnthropicLlmClientOptions) {
    this.sdk = options.sdk;
    this.env = options.env;
    this.clock = options.clock ?? systemClock;
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    if (req.signal.aborted) throw abortReason(req.signal);
    const route = resolveRoute(req.task, this.env);
    const fallbackEnabled =
      this.env.LLM_REFUSAL_FALLBACK === 'default' &&
      (route.modelFamily === 'opus' || route.modelFamily === 'sonnet');

    const params = {
      model: route.model,
      max_tokens: req.maxTokens ?? route.maxTokens,
      system: toAnthropicSystem(req.system),
      messages: toAnthropicMessages(req.messages),
      thinking: { type: 'adaptive' },
      output_config: {
        effort: req.effort ?? route.effort,
        // parse 함수를 떼고 JSON Schema만 보낸다. SDK가 zod 검증 실패로 throw하지 않게 하고 검증은 structured.ts가 한다(D-404)
        ...(req.outputSchema ? { format: jsonSchemaFormat(req.outputSchema.schema) } : {}),
      },
      ...(req.tools ? { tools: req.tools } : {}),
    } satisfies Record<string, unknown>;

    const stallController = new AbortController();
    const signal = AbortSignal.any([req.signal, stallController.signal]);
    const startedAt = this.clock.now();
    let lastEventAt = startedAt;
    let outputChars = 0;
    // 스트림 콜백·감시 루프가 바꾸는 상태(클로저 안 대입은 TS 흐름 분석이 못 본다)
    const state: { firstEventAt: number | null; stalled: boolean; done: boolean } = {
      firstEventAt: null,
      stalled: false,
      done: false,
    };

    const stream = (fallbackEnabled
      ? this.sdk.beta.messages.stream(
          {
            ...params,
            betas: [FALLBACK_BETA],
            fallbacks: 'default',
          } as unknown as Anthropic.Beta.Messages.MessageCreateParamsStreaming,
          { signal },
        )
      : this.sdk.messages.stream(params as unknown as Anthropic.MessageStreamParams, {
          signal,
        })) as unknown as StreamLike;

    stream.on('streamEvent', () => {
      lastEventAt = this.clock.now();
      state.firstEventAt ??= lastEventAt;
    });
    // 텍스트 델타만 센다(thinking 제외, 09 10.1). 토큰 수는 1자 ≈ 1토큰 추정이다.
    stream.on('text', (delta) => {
      outputChars += delta.length;
      req.onProgress?.({ outputTokens: outputChars, outputChars });
    });

    // 무응답 감시: 마지막 이벤트 뒤 60초가 지나면 스트림을 끊는다(09 5.3)
    const watchdog = new AbortController();
    const watch = async () => {
      let waitMs = STREAM_STALL_MS;
      for (;;) {
        await this.clock.sleep(waitMs, watchdog.signal);
        if (state.done) return;
        const idleMs = this.clock.now() - lastEventAt;
        if (idleMs >= STREAM_STALL_MS) {
          state.stalled = true;
          stallController.abort();
          return;
        }
        waitMs = STREAM_STALL_MS - idleMs;
      }
    };
    watch().catch(() => undefined);

    let message: StreamedMessage;
    try {
      message = await stream.finalMessage();
    } catch (e) {
      if (state.stalled) throw new RetryableExternalError('stream_stalled', { original: e });
      // 호출자 신호(타임아웃·마감·취소)로 끝났으면 그 사유를 그대로 전파한다
      if (isAborted(req.signal)) throw abortReason(req.signal);
      throw toExternalError(e, this.clock.now());
    } finally {
      state.done = true;
      watchdog.abort();
    }

    const text = message.content
      .filter((b): b is { type: 'text'; text: string } => (b as { type?: unknown }).type === 'text')
      .map((b) => b.text)
      .join('');
    const parsed = req.outputSchema ? tryParse(text) : undefined;
    const finishedAt = this.clock.now();
    return {
      text,
      ...(parsed === undefined ? {} : { parsed: parsed as T }),
      content: message.content,
      model: message.model,
      stopReason: message.stop_reason ?? 'unknown',
      refusalCategory: message.stop_details?.category ?? null,
      usage: toUsage(message.usage),
      durationMs: finishedAt - startedAt,
      requestId: stream.request_id ?? null,
      ttfbMs: state.firstEventAt === null ? null : state.firstEventAt - startedAt,
    };
  }

  async countTokens(req: LlmCountTokensRequest, signal: AbortSignal): Promise<number> {
    if (signal.aborted) throw abortReason(signal);
    const route = resolveRoute(req.task, this.env);
    try {
      const result = await this.sdk.messages.countTokens(
        {
          model: route.model,
          system: toAnthropicSystem(req.system),
          messages: toAnthropicMessages(req.messages),
          ...(req.tools
            ? { tools: req.tools as unknown as Anthropic.MessageCountTokensTool[] }
            : {}),
        },
        { signal },
      );
      return result.input_tokens;
    } catch (e) {
      if (isAborted(signal)) throw abortReason(signal);
      throw toExternalError(e, this.clock.now());
    }
  }
}

// 호출 시작 때 확인한 aborted 값으로 좁혀지지 않게 함수로 다시 읽는다
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

function jsonSchemaFormat(schema: Parameters<typeof zodOutputFormat>[0]) {
  const { type, schema: jsonSchema } = zodOutputFormat(schema);
  return { type, schema: jsonSchema };
}
