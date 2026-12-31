import 'server-only';

// 가짜 LLM 클라이언트(14 3.1~3.2, D-181·D-392). U·I·E 테스트와 LLM_PROVIDER=fake에서 실제 API 대신 쓴다.
// 응답 선택 순서: ① script()로 등록한 step ② `<fixturesRoot>/<set>/<task>/<key>.json` ③ `<fixturesRoot>/default/<task>/default.json`.
// 아무것도 없으면 FakeFixtureMissingError를 던진다(조용히 빈 응답을 주지 않는다).
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { env as defaultEnv, type Env } from '@/server/config/env';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { abortReason, type Clock, systemClock } from '@/server/lib/clock';

import type {
  CacheTtl,
  Effort,
  LlmClient,
  LlmContentBlock,
  LlmCountTokensRequest,
  LlmMessage,
  LlmRequest,
  LlmResult,
  LlmTask,
  LlmToolSpec,
  LlmUsage,
} from './client';
import { resolveRoute, type RoutingEnv } from './models';
import { isTransientStatus } from './retry';

export const DEFAULT_FIXTURES_ROOT = 'tests/fixtures/llm';
export const DEFAULT_FIXTURE_SET = 'default';
export const DEFAULT_FIXTURE_KEY = 'default';
// 진행 콜백 간격(출력 글자 수, 14 3.1)
export const FAKE_PROGRESS_INTERVAL_CHARS = 1_000;

// 14 3.2 픽스처 형식. usage는 일부만 적어도 되고 빠진 값은 0이다.
const fixtureUsageSchema = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cacheReadTokens: z.number().int().nonnegative(),
    cacheWrite5mTokens: z.number().int().nonnegative(),
    cacheWrite1hTokens: z.number().int().nonnegative(),
    webSearchRequests: z.number().int().nonnegative(),
  })
  .partial();

export const llmFixtureSchema = z.object({
  fixtureVersion: z.literal(1),
  promptVersion: z.string().min(1),
  model: z.string().min(1),
  stopReason: z.string().min(1),
  refusalCategory: z.string().nullable().optional(),
  text: z.string(),
  parsed: z.unknown().optional(),
  content: z.array(z.unknown()).optional(),
  usage: fixtureUsageSchema.optional(),
  notes: z.string().min(1),
});
export type LlmFixture = z.infer<typeof llmFixtureSchema>;

export class FakeFixtureMissingError extends Error {
  constructor(
    readonly task: LlmTask,
    readonly key: string,
    readonly triedPaths: readonly string[],
  ) {
    super(`[fake-llm] ${task}/${key} 고정 응답이 없습니다. 확인한 경로: ${triedPaths.join(', ')}`);
    this.name = 'FakeFixtureMissingError';
  }
}

// 14 3.1 step. delayMs는 단독 step(대기 후 픽스처 응답)이거나 다른 step 앞의 대기로 붙일 수 있다.
export type FakeStep = (
  | { ok: string | LlmResult }
  | { error: { status: number; retryAfter?: number } }
  | { stopReason: string; refusalCategory?: string | null; text?: string }
  | { stallMs: number }
  | { text: string }
  | { delayMs: number }
) & { delayMs?: number };

// 대체 모델(09 8.3)로 넘어간 뒤 소비하는 스크립트 키
export type FakeScriptKey = LlmTask | `${LlmTask}#fallback`;

export interface FakeLlmCall {
  task: LlmTask;
  key: string;
  model: string;
  system: LlmContentBlock[];
  messages: LlmMessage[];
  maxTokens: number;
  tools: LlmToolSpec[] | undefined;
  effort: Effort;
  // system 블록별 cache 표지(블록 순서 그대로, 표지가 없으면 false)
  cacheBlocks: (CacheTtl | false)[];
  outputSchemaName: string | null;
  // 서버 측 대체 모델 표지(Opus·Sonnet + LLM_REFUSAL_FALLBACK=default)
  fallbackEnabled: boolean;
  // 거절 뒤 task#fallback 스크립트를 소비했는지
  usedFallback: boolean;
  meta: LlmRequest['meta'];
}

export type FakeEnv = RoutingEnv & Pick<Env, 'LLM_REFUSAL_FALLBACK'>;

export interface FakeLlmClientOptions {
  fixturesRoot?: string;
  set?: string;
  clock?: Clock;
  env?: FakeEnv;
  // 대상 표지(docType·episode:{n}·item:{itemCode}). 기본은 항상 'default'다
  keyOf?: (req: LlmRequest) => string;
}

const ZERO_USAGE: LlmUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWrite5mTokens: 0,
  cacheWrite1hTokens: 0,
  webSearchRequests: 0,
};

const blockChars = (block: unknown): number => {
  if (typeof block === 'string') return block.length;
  const text = (block as { text?: unknown } | null)?.text;
  return typeof text === 'string' ? text.length : JSON.stringify(block).length;
};

const messagesChars = (messages: LlmMessage[]): number =>
  messages.reduce(
    (sum, m) => sum + (m.content as unknown[]).reduce<number>((s, b) => s + blockChars(b), 0),
    0,
  );

const systemChars = (system: LlmContentBlock[]): number =>
  system.reduce((sum, b) => sum + b.text.length, 0);

const cachedSystemChars = (system: LlmContentBlock[]): number =>
  system.reduce((sum, b) => sum + (b.cache ? b.text.length : 0), 0);

const tryParse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

const scriptId = (scriptKey: FakeScriptKey, key: string | undefined) =>
  key === undefined ? scriptKey : `${scriptKey}@${key}`;

type ResolvedResponse = Omit<LlmResult, 'usage' | 'durationMs'> & { usage?: Partial<LlmUsage> };

export class FakeLlmClient implements LlmClient {
  readonly calls: FakeLlmCall[] = [];
  private readonly fixturesRoot: string;
  private readonly set: string;
  private readonly clock: Clock;
  private readonly env: FakeEnv;
  private readonly keyOf: (req: LlmRequest) => string;
  private readonly scripts = new Map<string, FakeStep[]>();
  private readonly jobsSeen = new Set<string>();
  private countOverride: number | null = null;
  private requestSeq = 0;

  constructor(options: FakeLlmClientOptions = {}) {
    this.fixturesRoot = path.resolve(options.fixturesRoot ?? DEFAULT_FIXTURES_ROOT);
    this.set = options.set ?? DEFAULT_FIXTURE_SET;
    this.clock = options.clock ?? systemClock;
    this.env = options.env ?? defaultEnv;
    this.keyOf = options.keyOf ?? (() => DEFAULT_FIXTURE_KEY);
  }

  // step을 호출 순서대로 소비한다. key를 주면 그 대상 표지 호출에만 쓰고, 대상 스크립트가 task 전체 스크립트보다 먼저다.
  script(scriptKey: FakeScriptKey, steps: FakeStep[], key?: string): this {
    const id = scriptId(scriptKey, key);
    this.scripts.set(id, [...(this.scripts.get(id) ?? []), ...steps]);
    return this;
  }

  // countTokens 결과를 고정한다(EC-DOC-12·EC-EP-14). null이면 글자 수 규칙으로 돌아간다.
  tokenCountOverride(n: number | null): this {
    this.countOverride = n;
    return this;
  }

  reset(): void {
    this.calls.length = 0;
    this.scripts.clear();
    this.jobsSeen.clear();
    this.countOverride = null;
  }

  countTokens(req: LlmCountTokensRequest, signal: AbortSignal): Promise<number> {
    if (signal.aborted) return Promise.reject(abortReason(signal));
    if (this.countOverride !== null) return Promise.resolve(this.countOverride);
    const toolsChars = req.tools ? JSON.stringify(req.tools).length : 0;
    return Promise.resolve(systemChars(req.system) + messagesChars(req.messages) + toolsChars);
  }

  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    if (req.signal.aborted) throw abortReason(req.signal);
    const startedAt = this.clock.now();
    const route = resolveRoute(req.task, this.env);
    const key = this.keyOf(req);
    const call: FakeLlmCall = {
      task: req.task,
      key,
      model: route.model,
      system: req.system,
      messages: req.messages,
      maxTokens: req.maxTokens ?? route.maxTokens,
      tools: req.tools,
      effort: req.effort ?? route.effort,
      cacheBlocks: req.system.map((b) => b.cache ?? false),
      outputSchemaName: req.outputSchema?.name ?? null,
      fallbackEnabled:
        this.env.LLM_REFUSAL_FALLBACK === 'default' &&
        (route.modelFamily === 'opus' || route.modelFamily === 'sonnet'),
      usedFallback: false,
      meta: req.meta,
    };
    this.calls.push(call);
    // 같은 작업의 2번째 호출부터 캐시 블록을 읽은 것으로 본다(14 3.1)
    const cacheHit = this.jobsSeen.has(req.meta.jobId);
    this.jobsSeen.add(req.meta.jobId);

    let response = await this.runStep(req, route.model, key, this.takeStep(req.task, key));
    if (response.stopReason === 'refusal' && call.fallbackEnabled) {
      const fallbackStep = this.takeStep(`${req.task}#fallback`, key);
      if (fallbackStep) {
        call.usedFallback = true;
        response = await this.runStep(req, route.model, key, fallbackStep);
      }
    }

    this.reportProgress(req, response.text);
    const cachedChars = cacheHit ? cachedSystemChars(req.system) : 0;
    const usage: LlmUsage = response.usage
      ? { ...ZERO_USAGE, ...response.usage }
      : {
          ...ZERO_USAGE,
          inputTokens: systemChars(req.system) + messagesChars(req.messages) - cachedChars,
          outputTokens: response.text.length,
          cacheReadTokens: cachedChars,
        };
    this.requestSeq += 1;
    return {
      ...response,
      usage,
      durationMs: this.clock.now() - startedAt,
      requestId: response.requestId ?? `fake_req_${String(this.requestSeq)}`,
      ttfbMs: response.ttfbMs ?? 0,
    } as LlmResult<T>;
  }

  private takeStep(scriptKey: FakeScriptKey, key: string): FakeStep | undefined {
    for (const id of [scriptId(scriptKey, key), scriptId(scriptKey, undefined)]) {
      const steps = this.scripts.get(id);
      if (steps && steps.length > 0) return steps.shift();
    }
    return undefined;
  }

  private async runStep(
    req: LlmRequest,
    model: string,
    key: string,
    step: FakeStep | undefined,
  ): Promise<ResolvedResponse> {
    if (step === undefined) return this.fromFixture(req, model, key);
    if (step.delayMs !== undefined) await this.clock.sleep(step.delayMs, req.signal);

    if ('stallMs' in step) {
      await this.clock.sleep(step.stallMs, req.signal);
      throw new RetryableExternalError('stream_stalled');
    }
    if ('error' in step) {
      const { status, retryAfter } = step.error;
      const options = {
        status,
        ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter * 1_000 }),
      };
      const reason = `http_${String(status)}`;
      throw isTransientStatus(status)
        ? new RetryableExternalError(reason, options)
        : new NonRetryableExternalError(reason, options);
    }
    if ('ok' in step) {
      if (typeof step.ok === 'string') return this.fromFixture(req, model, step.ok);
      return step.ok;
    }
    if ('stopReason' in step) {
      const text = step.text ?? '';
      return {
        ...this.textResponse(req, model, text),
        stopReason: step.stopReason,
        refusalCategory: step.refusalCategory ?? null,
      };
    }
    if ('text' in step) return this.textResponse(req, model, step.text);
    // 단독 delayMs: 대기 뒤 픽스처 응답
    return this.fromFixture(req, model, key);
  }

  private textResponse(req: LlmRequest, model: string, text: string): ResolvedResponse {
    const parsed = req.outputSchema ? tryParse(text) : undefined;
    return {
      text,
      ...(parsed === undefined ? {} : { parsed }),
      content: [{ type: 'text', text }],
      model,
      stopReason: 'end_turn',
      refusalCategory: null,
    };
  }

  // name 픽스처를 활성 세트에서 찾고, 없으면 default 세트의 default.json을 쓴다.
  private async fromFixture(
    req: LlmRequest,
    model: string,
    name: string,
  ): Promise<ResolvedResponse> {
    const candidates = [
      path.join(this.fixturesRoot, this.set, req.task, `${name}.json`),
      path.join(this.fixturesRoot, DEFAULT_FIXTURE_SET, req.task, `${DEFAULT_FIXTURE_KEY}.json`),
    ];
    for (const file of new Set(candidates)) {
      const fixture = await readFixture(file);
      if (fixture === null) continue;
      return {
        text: fixture.text,
        ...(fixture.parsed === undefined || fixture.parsed === null
          ? {}
          : { parsed: fixture.parsed }),
        content: fixture.content ?? [{ type: 'text', text: fixture.text }],
        // 응답 모델은 기록 시점 모델이 아니라 현재 라우팅 모델이다(가격·로그가 env를 따름, D-403)
        model,
        stopReason: fixture.stopReason,
        refusalCategory: fixture.refusalCategory ?? null,
        ...(fixture.usage ? { usage: fixture.usage } : {}),
      };
    }
    throw new FakeFixtureMissingError(req.task, name, [...new Set(candidates)]);
  }

  private reportProgress(req: LlmRequest, text: string): void {
    if (!req.onProgress) return;
    for (
      let chars = FAKE_PROGRESS_INTERVAL_CHARS;
      chars <= text.length;
      chars += FAKE_PROGRESS_INTERVAL_CHARS
    ) {
      req.onProgress({ outputTokens: chars, outputChars: chars });
    }
  }
}

// 파일이 없으면 null, 형식이 틀리면 throw(깨진 픽스처를 다음 후보로 덮지 않는다).
async function readFixture(file: string): Promise<LlmFixture | null> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  const result = llmFixtureSchema.safeParse(JSON.parse(raw));
  if (!result.success) {
    throw new Error(`[fake-llm] 픽스처 형식 오류 ${file}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
