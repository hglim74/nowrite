import 'server-only';

// LLM 호출 재시도와 호출 단위 로그(09 5.1·11.1, D-119·D-389). SDK 재시도는 끄고(maxRetries: 0) 여기 한 곳에서 관리한다.
// withRetry(client, deps)로 감싼 클라이언트는 시도마다 `llm.call` 1줄, 재시도 대기 전마다 `llm.retry` 1줄을 남긴다.
import { env as defaultEnv } from '@/server/config/env';
import { ExternalError, NonRetryableExternalError } from '@/server/errors';
import type { Clock } from '@/server/lib/clock';

import type {
  LlmClient,
  LlmCountTokensRequest,
  LlmRequest,
  LlmResult,
  LlmTask,
  LlmUsage,
} from './client';
import { resolveRoute, type RoutingEnv } from './models';

export type ErrorClass = 'transient' | 'nonRetryable' | 'refused';

// 09 5.1 일시 오류 HTTP 상태. 400·401·403·404·413 등 나머지 상태는 비재시도다.
export const TRANSIENT_STATUSES: readonly number[] = [408, 429, 500, 502, 503, 504, 529];

export const isTransientStatus = (status: number): boolean => TRANSIENT_STATUSES.includes(status);

// 2초 → 8초 → 30초(±20% 지터), retry-after가 있으면 max(헤더, 기본값), 상한 120초(09 5.1).
export const RETRY_BASE_DELAYS_MS: readonly number[] = [2_000, 8_000, 30_000];
export const RETRY_JITTER = 0.2;
export const RETRY_MAX_DELAY_MS = 120_000;
export const DEFAULT_MAX_RETRIES = 3;

export interface RetryLogger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
}

export interface RetryDeps {
  clock: Clock;
  logger: RetryLogger;
  // [0, 1) 난수. 테스트는 () => 0.5(지터 0)를 쓴다(D-387)
  random?: () => number;
  // 작업 마감(epoch ms, 09 5.3). 대기가 남은 시간을 넘으면 더 기다리지 않고 마지막 오류를 던진다
  deadlineAt?: number;
  maxRetries?: number;
  // 실패 호출 로그의 model·effort를 채울 라우팅 환경(기본 앱 env)
  env?: RoutingEnv;
}

// 오류를 09 5.1 분류로 나눈다. ExternalError가 아니고 HTTP 상태도 없으면 프로그래머 오류로 보고 재시도하지 않는다.
export function classifyError(e: unknown): ErrorClass {
  if (e instanceof ExternalError) {
    if (e.reason === 'refused') return 'refused';
    return e.retryable ? 'transient' : 'nonRetryable';
  }
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number' && isTransientStatus(status)) return 'transient';
  return 'nonRetryable';
}

// attemptIndex는 0부터(첫 재시도 대기 = 0). 기본값 배열을 넘으면 마지막 값(30초)을 쓴다.
export function retryDelayMs(
  attemptIndex: number,
  random: () => number,
  retryAfterMs?: number,
): number {
  const base =
    RETRY_BASE_DELAYS_MS[Math.min(attemptIndex, RETRY_BASE_DELAYS_MS.length - 1)] ?? 30_000;
  const jittered = Math.round(base * (1 + (random() * 2 - 1) * RETRY_JITTER));
  return Math.min(Math.max(retryAfterMs ?? 0, jittered), RETRY_MAX_DELAY_MS);
}

const errorReason = (e: unknown): string => {
  if (e instanceof ExternalError) return e.reason;
  const status = (e as { status?: unknown } | null)?.status;
  if (typeof status === 'number') return `http_${String(status)}`;
  return e instanceof Error ? e.name : 'unknown';
};

const retryAfterOf = (e: unknown): number | undefined =>
  e instanceof ExternalError ? e.retryAfterMs : undefined;

const ZERO_USAGE: LlmUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  webSearchRequests: 0,
};

export interface RetryTransientOptions {
  clock: Clock;
  logger: RetryLogger;
  signal?: AbortSignal;
  random?: () => number;
  deadlineAt?: number;
  maxRetries?: number;
  // 재시도 대기 로그의 event 값과 추가 필드(예: llm.retry, embedding.retry)
  event: string;
  logContext?: Record<string, unknown>;
}

// op을 09 5.1 정책대로 반복한다. 일시 오류만 재시도하고, 횟수·마감을 다 쓰면 마지막 오류를 던진다.
// LLM(withRetry)과 임베딩 배치가 함께 쓴다(D-119 재시도 한곳 관리).
export async function retryTransient<R>(
  op: (retryIndex: number) => Promise<R>,
  options: RetryTransientOptions,
): Promise<R> {
  const { clock, logger, signal, deadlineAt, event, logContext = {} } = options;
  const random = options.random ?? Math.random;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  for (let retryIndex = 0; ; retryIndex++) {
    try {
      return await op(retryIndex);
    } catch (e) {
      // 취소·타임아웃·마감 신호로 끝난 호출은 재시도하지 않는다(09 5.3·5.5)
      if (signal?.aborted) throw e;
      if (classifyError(e) !== 'transient' || retryIndex >= maxRetries) throw e;
      const delayMs = retryDelayMs(retryIndex, random, retryAfterOf(e));
      if (deadlineAt !== undefined && clock.now() + delayMs > deadlineAt) throw e;
      logger.warn(
        { event, ...logContext, attempt: retryIndex + 1, delayMs, reason: errorReason(e) },
        `${event} scheduled`,
      );
      await clock.sleep(delayMs, signal);
    }
  }
}

class RetryRunner {
  constructor(private readonly deps: RetryDeps) {}

  run<R>(
    task: LlmTask,
    signal: AbortSignal,
    op: (retryIndex: number) => Promise<R>,
    logContext: Record<string, unknown> = {},
  ): Promise<R> {
    const { clock, logger, random, deadlineAt, maxRetries } = this.deps;
    return retryTransient(op, {
      clock,
      logger,
      signal,
      event: 'llm.retry',
      logContext: { ...logContext, task },
      ...(random === undefined ? {} : { random }),
      ...(deadlineAt === undefined ? {} : { deadlineAt }),
      ...(maxRetries === undefined ? {} : { maxRetries }),
    });
  }
}

// 재시도·로그를 입힌 LlmClient를 돌려준다. 원래 client는 1회 호출만 한다(09 12.1).
export function withRetry(client: LlmClient, deps: RetryDeps): LlmClient {
  const runner = new RetryRunner(deps);
  const { clock, logger } = deps;
  const routingEnv = deps.env ?? defaultEnv;

  const logCall = <T>(
    req: LlmRequest<T>,
    attempt: number,
    purpose: LlmRequest['meta']['purpose'],
    outcome: { result: LlmResult<T> } | { error: unknown; durationMs: number },
  ): void => {
    const route = resolveRoute(req.task, routingEnv);
    const base = {
      event: 'llm.call',
      jobId: req.meta.jobId,
      task: req.task,
      effort: req.effort ?? route.effort,
      attempt,
      purpose,
      promptVersion: req.meta.promptVersion,
    };
    if ('result' in outcome) {
      const { result } = outcome;
      logger.info(
        {
          ...base,
          model: result.model,
          stopReason: result.stopReason,
          durationMs: result.durationMs,
          ...result.usage,
          requestIdAnthropic: result.requestId ?? null,
          ttfbMs: result.ttfbMs ?? null,
        },
        'llm call finished',
      );
      return;
    }
    // 응답이 없는 실패 호출도 토큰 0으로 1줄 남긴다(NFR-603, D-389). 원문·오류 메시지는 넣지 않는다
    logger.info(
      {
        ...base,
        model: route.model,
        stopReason: null,
        durationMs: outcome.durationMs,
        ...ZERO_USAGE,
        requestIdAnthropic: null,
        ttfbMs: null,
        errorReason: errorReason(outcome.error),
      },
      'llm call failed',
    );
  };

  return {
    generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
      return runner.run(
        req.task,
        req.signal,
        async (retryIndex) => {
          const attempt = req.meta.attempt + retryIndex;
          const purpose = retryIndex === 0 ? req.meta.purpose : 'retry_transient';
          const startedAt = clock.now();
          let result: LlmResult<T>;
          try {
            result = await client.generate({ ...req, meta: { ...req.meta, attempt, purpose } });
          } catch (e) {
            logCall(req, attempt, purpose, { error: e, durationMs: clock.now() - startedAt });
            throw e;
          }
          logCall(req, attempt, purpose, { result });
          // 서버 측 대체 모델까지 거절한 응답(09 8.3). 재시도하지 않고 LLM_REFUSED로 끝난다
          if (result.stopReason === 'refusal') {
            throw new NonRetryableExternalError('refused', {
              refusalCategory: result.refusalCategory ?? null,
            });
          }
          return result;
        },
        { jobId: req.meta.jobId },
      );
    },

    countTokens(req: LlmCountTokensRequest, signal: AbortSignal): Promise<number> {
      return runner.run(req.task, signal, () => client.countTokens(req, signal));
    },
  };
}
