import 'server-only';

// LLM 클라이언트 포트(09 12.1, 01 6.2). 모든 LLM 호출은 이 인터페이스를 지난다.
// 구현은 anthropic-client.ts·fake-client.ts, 재시도·출력 검증·사용량은 retry.ts·structured.ts·usage.ts가 감싼다.
// 오류: RetryableExternalError | NonRetryableExternalError(01 6.1-4, @/server/errors), cause에 원본 status·type 보존.
import type { z } from 'zod';

import type { EFFORTS, LLM_CACHE_TTLS } from '@/server/config/env';

// 09 8.1 라우팅 표 순서. 01 6.2와 같다.
export const LLM_TASKS = [
  'document_generation',
  'beat_generation',
  'episode_generation',
  'length_adjustment',
  'plan_revision',
  'copyright_review',
  'consistency_check',
  'input_filter',
  'episode_summary',
  'state_extraction',
] as const;
export type LlmTask = (typeof LLM_TASKS)[number];

// 생성 모델로 하는 호출. 고정 블록 A(생성)를 공유하고 캐시 TTL은 LLM_GENERATION_CACHE_TTL을 따른다(09 9.1).
export const GENERATION_TASKS = [
  'document_generation',
  'beat_generation',
  'episode_generation',
  'length_adjustment',
  'plan_revision',
] as const satisfies readonly LlmTask[];
export type GenerationTask = (typeof GENERATION_TASKS)[number];

export const isGenerationTask = (task: LlmTask): task is GenerationTask =>
  (GENERATION_TASKS as readonly LlmTask[]).includes(task);

// 허용 값은 env.ts가 LLM_EFFORT_OVERRIDES 검증에 쓰는 상수와 같다.
export type Effort = (typeof EFFORTS)[number];
export type CacheTtl = (typeof LLM_CACHE_TTLS)[number];

export interface LlmContentBlock {
  text: string;
  // 블록 끝에 cache_control. false·생략이면 중단점 없음
  cache?: false | CacheTtl;
}

export interface LlmMessage {
  role: 'user' | 'assistant';
  content: LlmContentBlock[] | unknown[];
}

// 서버 도구 정의(예 { type: 'web_search_20260209', name: 'web_search', max_uses: 1 }). 필드는 API 형식을 그대로 넘긴다.
export interface LlmToolSpec {
  type: string;
  name: string;
  [key: string]: unknown;
}

export type LlmCallPurpose = 'initial' | 'retry_transient' | 'retry_output';

export interface LlmRequest<T = unknown> {
  task: LlmTask; // models.ts → model, 기본 effort·maxTokens
  system: LlmContentBlock[]; // [블록 A, 블록 B?]
  messages: LlmMessage[];
  maxTokens?: number; // 없으면 models.ts 값
  effort?: Effort; // 없으면 models.ts 값(LLM_EFFORT_OVERRIDES 반영)
  outputSchema?: { name: string; schema: z.ZodType<T> }; // 있으면 output_config.format(JSON)
  tools?: LlmToolSpec[];
  signal: AbortSignal; // 호출 타임아웃·마감·취소 합성 신호(09 5.3)
  onProgress?: (p: { outputTokens: number; outputChars: number }) => void;
  meta: { jobId: string; attempt: number; purpose: LlmCallPurpose; promptVersion: string };
}

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  webSearchRequests: number;
}

export interface LlmResult<T = unknown> {
  text: string; // 텍스트 블록 결합(thinking 제외)
  parsed?: T; // outputSchema가 있을 때 JSON.parse 결과(검증 전)
  content: unknown[]; // 원본 content 블록(웹 검색 결과 추출용)
  model: string; // 실제 응답 모델(대체 모델이면 그 ID)
  stopReason: 'end_turn' | 'max_tokens' | 'refusal' | 'pause_turn' | 'tool_use' | (string & {});
  refusalCategory?: string | null;
  usage: LlmUsage;
  durationMs: number;
  requestId?: string | null; // 응답 request-id(12-nfr 7.4, D-390)
  ttfbMs?: number | null; // 첫 스트림 이벤트까지 걸린 시간(12-nfr 7.4, D-390)
}

export type LlmCountTokensRequest = Pick<LlmRequest, 'task' | 'system' | 'messages' | 'tools'>;

export interface LlmClient {
  // 1회 호출. 재시도는 retry.ts가 감싼다
  generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;
  countTokens(req: LlmCountTokensRequest, signal: AbortSignal): Promise<number>;
}
