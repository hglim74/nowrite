import 'server-only';

// 큐 이름과 작업 종류별 고정값(01 2.4, 09 1.1·2.1·2.2·5.2). queue.ts가 다시 내보낸다.
import type { JobTargetType, JobType } from '@/db/schema/enums';

export const QUEUE_NAMES = ['generation', 'check', 'maintenance'] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

// 09 1.1 큐 열(07 5.24 `jobs` CHECK와 같다).
export const QUEUE_OF: Readonly<Record<JobType, QueueName>> = {
  document_generation: 'generation',
  beat_generation: 'generation',
  episode_generation: 'generation',
  plan_revision: 'generation',
  copyright_check: 'check',
  consistency_check: 'check',
  input_filter: 'check',
  episode_summary: 'maintenance',
  state_extraction: 'maintenance',
  text_index: 'maintenance',
  embedding_index: 'maintenance',
  review_log_export: 'maintenance',
};

// 09 2.2. 작을수록 먼저. copyright_check만 대상에 따라 다르다(회차 1, 문서 2).
const BASE_PRIORITY: Readonly<Record<JobType, number>> = {
  episode_generation: 1,
  beat_generation: 2,
  document_generation: 3,
  plan_revision: 3,
  copyright_check: 2,
  consistency_check: 1,
  input_filter: 5,
  episode_summary: 1,
  state_extraction: 1,
  text_index: 2,
  embedding_index: 3,
  review_log_export: 4,
};

export function priorityOf(type: JobType, targetType: JobTargetType): number {
  if (type === 'copyright_check' && targetType === 'episode') return 1;
  return BASE_PRIORITY[type];
}

// 09 5.2. LLM 작업은 1회, 결정적 작업(J9·J10·J11)만 3회.
export const ATTEMPTS_OF: Readonly<Record<JobType, number>> = {
  document_generation: 1,
  beat_generation: 1,
  episode_generation: 1,
  plan_revision: 1,
  copyright_check: 1,
  consistency_check: 1,
  input_filter: 1,
  episode_summary: 1,
  state_extraction: 3,
  text_index: 3,
  embedding_index: 3,
  review_log_export: 1,
};

// 09 5.2 지수 백오프 10초(10초·20초).
export const JOB_BACKOFF_DELAY_MS = 10_000;

// 09 2.1 완료 작업 보존. 영구 기록은 jobs 테이블이다.
export const REMOVE_ON_COMPLETE = { age: 86_400, count: 1000 } as const;
export const REMOVE_ON_FAIL = { age: 604_800 } as const;

// 09 1.1 작업 타임아웃 기본값(초). ⑤ 문서 생성·문서 J5의 가변 마감(09 5.3 식)은 핸들러가 계산한다.
export const JOB_TIMEOUT_SEC: Readonly<Record<JobType, number>> = {
  document_generation: 900,
  beat_generation: 600,
  episode_generation: 1200,
  plan_revision: 900,
  copyright_check: 600,
  consistency_check: 480,
  input_filter: 180,
  episode_summary: 300,
  state_extraction: 180,
  text_index: 300,
  embedding_index: 600,
  review_log_export: 1800,
};

// 09 1.1·5.3 가변 마감의 상한(초). ⑤(episode_outline) 생성 J1과 문서 J5. reconciler가 쓴다(D-694).
export const EPISODE_OUTLINE_MAX_TIMEOUT_SEC = 3600;
export const DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC = 1800;

// 취소 불가 3종(09 1.1, 08 J-03 `JOB_NOT_CANCELABLE`, D-117).
export const NON_CANCELABLE_JOB_TYPES: ReadonlySet<JobType> = new Set([
  'state_extraction',
  'text_index',
  'embedding_index',
]);

export const ACTIVE_JOB_STATUSES = ['queued', 'running'] as const;
