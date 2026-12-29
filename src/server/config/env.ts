// 환경 변수 검증(01 9장, 01 7.4-④). import 시 1회 검증하고, 실패하면 변수 이름과 사유만 출력한 뒤 종료 코드 1로 끝낸다.
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv as parseDotEnv } from 'node:util';

import { z } from 'zod';

import { err, ok, type Result } from '@/lib/result';

export const NODE_ENVS = ['development', 'test', 'production'] as const;
export const LLM_PROVIDERS = ['anthropic', 'fake'] as const;
export const WEB_SEARCH_PROVIDERS = ['claude', 'fake'] as const;
export const EMBEDDING_PROVIDERS = ['local', 'voyage', 'fake'] as const;
export const PLAGIARISM_PROVIDERS = ['none'] as const;
export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export const LLM_REFUSAL_FALLBACKS = ['default', 'off'] as const;
export const LLM_CACHE_TTLS = ['5m', '1h'] as const;
// 09 8.2 effort 허용 값. 키(LlmTask) 검사는 T-201이 한다.
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

// 빈 문자열은 값 없음으로 본다(D-249).
const emptyToUndefined = (value: unknown): unknown => (value === '' ? undefined : value);
const optional = <T extends z.ZodType>(schema: T) => z.preprocess(emptyToUndefined, schema);

const postgresUrl = () => z.url({ protocol: /^postgres(ql)?$/ });
const redisUrl = () => z.url({ protocol: /^rediss?$/ });
const httpUrl = () => z.url({ protocol: /^https?$/ });
const positiveInt = (defaultValue: number) =>
  optional(z.coerce.number().int().positive().default(defaultValue));

const effortOverrides = z
  .string()
  .transform((text, ctx): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'JSON 형식이 아닙니다' });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string(), z.enum(EFFORTS)))
  .default({});

// 01 9장 표 순서
export const envSchema = z
  .object({
    NODE_ENV: optional(z.enum(NODE_ENVS)),
    APP_BASE_URL: optional(httpUrl()),
    DATABASE_URL: optional(postgresUrl()),
    // T-005·T-007의 스크립트·테스트 설정이 없으면 실패시킨다(D-252).
    DATABASE_MIGRATION_URL: optional(postgresUrl().optional()),
    TEST_DATABASE_URL: optional(postgresUrl().optional()),
    DATABASE_POOL_MAX: positiveInt(10),
    REDIS_URL: optional(redisUrl()),
    ANTHROPIC_API_KEY: optional(z.string().optional()),
    LLM_PROVIDER: optional(z.enum(LLM_PROVIDERS).default('anthropic')),
    LLM_MODEL_GENERATION: optional(z.string().default('claude-opus-5-5')),
    LLM_MODEL_REVIEW: optional(z.string().default('claude-sonnet-5-5')),
    LLM_MODEL_LIGHT: optional(z.string().default('claude-haiku-5-5')),
    WEB_SEARCH_PROVIDER: optional(z.enum(WEB_SEARCH_PROVIDERS).default('claude')),
    WEB_SEARCH_MAX_RESULTS: positiveInt(5),
    EMBEDDING_PROVIDER: optional(z.enum(EMBEDDING_PROVIDERS).default('local')),
    EMBEDDING_MODEL: optional(z.string().default('Xenova/multilingual-e5-small')),
    VOYAGE_API_KEY: optional(z.string().optional()),
    MODEL_CACHE_DIR: optional(z.string().default('./.model-cache')),
    PLAGIARISM_PROVIDER: optional(z.enum(PLAGIARISM_PROVIDERS).default('none')),
    COPYRIGHT_TEXT_BLOCK_CHARS: positiveInt(50),
    COPYRIGHT_TEXT_WARN_CHARS: positiveInt(20),
    WORKER_CONCURRENCY_GENERATION: positiveInt(2),
    WORKER_CONCURRENCY_CHECK: positiveInt(4),
    WORKER_CONCURRENCY_MAINTENANCE: positiveInt(2),
    SESSION_TTL_HOURS: positiveInt(168),
    LOG_LEVEL: optional(z.enum(LOG_LEVELS).default('info')),
    EPISODE_CONTEXT_MAX_INPUT_TOKENS: positiveInt(160000),
    DOCUMENT_CONTEXT_MAX_INPUT_TOKENS: positiveInt(400000),
    LLM_EFFORT_OVERRIDES: optional(effortOverrides),
    LLM_REFUSAL_FALLBACK: optional(z.enum(LLM_REFUSAL_FALLBACKS).default('default')),
    LLM_GENERATION_CACHE_TTL: optional(z.enum(LLM_CACHE_TTLS).default('1h')),
    COPYRIGHT_PROPER_NOUN_MAX_SEARCH: positiveInt(60),
    COPYRIGHT_SEARCH_CACHE_DAYS: positiveInt(30),
    EXPORT_DIR: optional(z.string().default('./data/exports')),
    WORKER_RECONCILE_INTERVAL_MS: positiveInt(60000),
    // 0이면 끔(12-nfr 3.6)
    LLM_MONTHLY_BUDGET_USD: optional(z.coerce.number().nonnegative().default(200)),
    COST_ALERT_JOB_USD: optional(z.coerce.number().positive().default(10)),
    ALERT_WEBHOOK_URL: optional(httpUrl().optional()),
    NFR_MEASURE: optional(
      z
        .enum(['0', '1'])
        .default('0')
        .transform((value) => value === '1'),
    ),
  })
  .superRefine((value, ctx) => {
    if (value.COPYRIGHT_TEXT_WARN_CHARS >= value.COPYRIGHT_TEXT_BLOCK_CHARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['COPYRIGHT_TEXT_WARN_CHARS'],
        message: 'COPYRIGHT_TEXT_BLOCK_CHARS보다 작아야 합니다',
      });
    }
    // 웹 검색 claude도 같은 키로 Claude API를 호출한다(D-250).
    const needsAnthropicKey =
      value.LLM_PROVIDER === 'anthropic' || value.WEB_SEARCH_PROVIDER === 'claude';
    if (needsAnthropicKey && value.ANTHROPIC_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'LLM_PROVIDER=anthropic 또는 WEB_SEARCH_PROVIDER=claude이면 필수입니다',
      });
    }
    if (value.EMBEDDING_PROVIDER === 'voyage' && value.VOYAGE_API_KEY === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['VOYAGE_API_KEY'],
        message: 'EMBEDDING_PROVIDER=voyage이면 필수입니다',
      });
    }
  });

export type Env = z.output<typeof envSchema>;
export type EnvSource = Record<string, string | undefined>;

const localeError = z.locales.ko().localeError;

// 실패 시 "<NAME>: <사유>" 목록을 돌려준다. 값은 넣지 않는다(NFR-404).
export function parseEnv(source: EnvSource): Result<Env, string[]> {
  const parsed = envSchema.safeParse(source, { error: localeError });
  if (parsed.success) return ok(parsed.data);

  const reasons = new Map<string, string[]>();
  for (const issue of parsed.error.issues) {
    const name = String(issue.path[0] ?? '(전체)');
    const isMissing = name in envSchema.shape && emptyToUndefined(source[name]) === undefined;
    const reason = isMissing && issue.code !== 'custom' ? '필수 값이 없습니다' : issue.message;
    const list = reasons.get(name) ?? [];
    if (!list.includes(reason)) list.push(reason);
    reasons.set(name, list);
  }
  return err([...reasons].map(([name, list]) => `${name}: ${list.join(', ')}`));
}

export interface EnvIo {
  exit: (code: number) => void;
  stderr: { write: (text: string) => unknown };
}

export function loadEnv(
  source: EnvSource,
  io: EnvIo = { exit: (code) => process.exit(code), stderr: process.stderr },
): Env {
  const result = parseEnv(source);
  if (result.ok) return result.value;

  const lines = result.error.map((line) => `- ${line}`).join('\n');
  io.stderr.write(`[env] 환경 변수 검증 실패\n${lines}\n`);
  io.exit(1);
  // exit가 반환하는 테스트 대역에 대비한다.
  throw new Error('[env] 환경 변수 검증 실패');
}

// tsx·워커는 .env를 자동으로 읽지 않으므로 없는 키만 채운다(D-248).
export function loadDotEnvFile(path = '.env'): void {
  if (process.env.VITEST !== undefined || !existsSync(/*turbopackIgnore: true*/ path)) return;
  const parsed = parseDotEnv(readFileSync(/*turbopackIgnore: true*/ path, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined && process.env[key] === undefined) process.env[key] = value;
  }
}

loadDotEnvFile();
export const env = loadEnv(process.env);
