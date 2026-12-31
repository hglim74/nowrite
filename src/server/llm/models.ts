import 'server-only';

// 모델 라우팅(09 8.1~8.2, D-16). LlmTask → 모델 환경 변수·기본 effort·maxTokens·캐시 TTL.
// 모델 ID는 프로세스 시작 시 env.ts가 읽은 LLM_MODEL_* 3개에서 고르고, 프로젝트별 모델 설정은 없다.
import type { Env } from '@/server/config/env';

import { type CacheTtl, type Effort, LLM_TASKS, type LlmTask } from './client';

export type ModelEnvKey = 'LLM_MODEL_GENERATION' | 'LLM_MODEL_REVIEW' | 'LLM_MODEL_LIGHT';

export interface ModelRoute {
  modelEnv: ModelEnvKey;
  effort: Effort;
  maxTokens: number;
  // 09 9.1 블록 TTL. 생성 task의 '1h'는 LLM_GENERATION_CACHE_TTL로 바뀔 수 있다.
  cacheTtl: CacheTtl;
}

// 09 8.2 상수 표와 1:1(tests/unit/server/llm/models.routing.test.ts가 명세 표와 대조한다).
// 같은 task 안에서 값이 다른 호출(10 1.2)은 호출부가 maxTokens·effort로 덮어쓴다.
export const MODEL_ROUTES = {
  document_generation: {
    modelEnv: 'LLM_MODEL_GENERATION',
    effort: 'high',
    maxTokens: 64_000,
    cacheTtl: '1h',
  },
  beat_generation: {
    modelEnv: 'LLM_MODEL_GENERATION',
    effort: 'high',
    maxTokens: 16_000,
    cacheTtl: '1h',
  },
  episode_generation: {
    modelEnv: 'LLM_MODEL_GENERATION',
    effort: 'high',
    maxTokens: 64_000,
    cacheTtl: '1h',
  },
  length_adjustment: {
    modelEnv: 'LLM_MODEL_GENERATION',
    effort: 'high',
    maxTokens: 64_000,
    cacheTtl: '1h',
  },
  plan_revision: {
    modelEnv: 'LLM_MODEL_GENERATION',
    effort: 'high',
    maxTokens: 32_000,
    cacheTtl: '1h',
  },
  copyright_review: {
    modelEnv: 'LLM_MODEL_REVIEW',
    effort: 'medium',
    maxTokens: 8_000,
    cacheTtl: '5m',
  },
  consistency_check: {
    modelEnv: 'LLM_MODEL_REVIEW',
    effort: 'high',
    maxTokens: 16_000,
    cacheTtl: '5m',
  },
  input_filter: { modelEnv: 'LLM_MODEL_LIGHT', effort: 'low', maxTokens: 4_000, cacheTtl: '5m' },
  episode_summary: {
    modelEnv: 'LLM_MODEL_LIGHT',
    effort: 'medium',
    maxTokens: 8_000,
    cacheTtl: '5m',
  },
  state_extraction: {
    modelEnv: 'LLM_MODEL_LIGHT',
    effort: 'low',
    maxTokens: 4_000,
    cacheTtl: '5m',
  },
} as const satisfies Record<LlmTask, ModelRoute>;

export type RoutingEnv = Pick<
  Env,
  | 'LLM_MODEL_GENERATION'
  | 'LLM_MODEL_REVIEW'
  | 'LLM_MODEL_LIGHT'
  | 'LLM_EFFORT_OVERRIDES'
  | 'LLM_GENERATION_CACHE_TTL'
>;

// 대체 모델(09 8.3)·가격표 판단용. 모델 ID에 계열 이름이 없으면 unknown이다.
export type ModelFamily = 'opus' | 'sonnet' | 'haiku' | 'unknown';

export const modelFamily = (model: string): ModelFamily => {
  const match = /(opus|sonnet|haiku)/i.exec(model);
  return (match?.[1]?.toLowerCase() as ModelFamily | undefined) ?? 'unknown';
};

export interface ResolvedRoute {
  model: string;
  effort: Effort;
  maxTokens: number;
  cacheTtl: CacheTtl;
  modelFamily: ModelFamily;
}

const isLlmTask = (key: string): key is LlmTask => (LLM_TASKS as readonly string[]).includes(key);

// LLM_EFFORT_OVERRIDES 키 검사(env.ts는 값만 검사한다). 모르는 키가 있으면 시작 시 오류로 끝낸다(09 8.2).
export function parseEffortOverrides(
  overrides: Readonly<Record<string, Effort>>,
): Partial<Record<LlmTask, Effort>> {
  const unknownKeys = Object.keys(overrides).filter((key) => !isLlmTask(key));
  if (unknownKeys.length > 0) {
    throw new Error(
      `[llm] LLM_EFFORT_OVERRIDES에 알 수 없는 LlmTask가 있습니다: ${unknownKeys.join(', ')}`,
    );
  }
  return overrides;
}

// 호출부 덮어쓰기(req.maxTokens·req.effort) 전의 기본값. 키 검사는 parseEffortOverrides가 시작 시 1회 한다.
export function resolveRoute(task: LlmTask, env: RoutingEnv): ResolvedRoute {
  const route: ModelRoute = MODEL_ROUTES[task];
  const model = env[route.modelEnv];
  const override = Object.hasOwn(env.LLM_EFFORT_OVERRIDES, task)
    ? env.LLM_EFFORT_OVERRIDES[task]
    : undefined;
  return {
    model,
    effort: override ?? route.effort,
    maxTokens: route.maxTokens,
    cacheTtl:
      route.modelEnv === 'LLM_MODEL_GENERATION' ? env.LLM_GENERATION_CACHE_TTL : route.cacheTtl,
    modelFamily: modelFamily(model),
  };
}

export type RoutingTableRow = { task: LlmTask } & Pick<ResolvedRoute, 'model' | 'effort'>;

// 시작 로그용 task → model, effort 표(09 8.2). 09 8.1 표 순서를 지킨다.
export const routingTable = (env: RoutingEnv): RoutingTableRow[] =>
  LLM_TASKS.map((task) => {
    const { model, effort } = resolveRoute(task, env);
    return { task, model, effort };
  });
