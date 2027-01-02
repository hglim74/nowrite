import 'server-only';

// 회차 행위 가능 여부(08 3.4 E-02 `allowedActions`·`disabledReasons`, 04 FR-202·FR-204, 11 7.2, 02 6.3).
// 요청 때와 같은 상태 머신(`transitionEpisode`)을 행위마다 한 번씩 돌려 첫 가드 실패의 `code`와 화면 문구를
// 만든다(08 1.9). DB를 모르는 순수 함수다. 입력은 E-02 로더가 한 번에 조회한다.
import type { EpisodeStatus } from '@/db/schema/enums';
import {
  type DisabledReason,
  type GuardFailure,
  MIN_WARN_REASON_CHARS,
} from '@/server/domain/document';
import type { ErrorCode } from '@/server/errors';

import type { BeatViolation } from './beats-guard';
import {
  type EpisodeEvent,
  type EpisodeGuardContext,
  type EpisodeStateSnapshot,
  transitionEpisode,
} from './state-machine';

export const EPISODE_ACTIONS = [
  'generate_beats',
  'edit_beats',
  'approve_beats',
  'start_generation',
  'regenerate_full',
  'regenerate_beat',
  'edit_body',
  'revert_body',
  'submit_check',
  'reopen_beats',
  'lock',
  'cancel_job',
  'retry_story_state',
] as const;
export type EpisodeAction = (typeof EPISODE_ACTIONS)[number];

export interface EpisodeActions {
  allowedActions: EpisodeAction[];
  disabledReasons: Partial<Record<EpisodeAction, DisabledReason>>;
}

// E-17 재실행 가드 입력(04 FR-254). 이 회차(n화)의 요약·상태 기록 사실이다.
export interface StoryStateRetryInput {
  summaryExists: boolean;
  latestAsOfEpisode: number | null;
  hasActiveStoryJob: boolean;
}

export interface EpisodeActionsInput {
  episode: EpisodeStateSnapshot;
  ctx: EpisodeGuardContext;
  archived: boolean;
  // 회차 대상 활성 작업(J-03 취소 대상). 취소 요청이 이미 들어갔거나 취소할 수 없는 종류면 취소 불가다.
  activeJob: { id: string; cancelRequested: boolean; cancelable: boolean } | null;
  storyStateRetry: StoryStateRetryInput;
}

// `warn` 사유 10자(G-REASON)는 확정 모달의 확인 버튼 조건이다(11 7.2 주). 확정 가능 여부는 조건을 채운 사유로 본다.
const PLACEHOLDER_WARN_REASON = '가'.repeat(MIN_WARN_REASON_CHARS);

type TransitionAction = Exclude<EpisodeAction, 'cancel_job' | 'retry_story_state'>;

// 행위 → 상태 머신 이벤트. 본문 길이·되돌리기 대상·비트 번호는 요청 값이라, 통과하는 대표값으로 평가한다
// (본문 0자, 현재 비트 수와 같은 구간 수, 비트 1). 실제 값의 검사는 요청 때 한다(D-748).
const actionEvent = (action: TransitionAction, ctx: EpisodeGuardContext): EpisodeEvent => {
  switch (action) {
    case 'generate_beats':
      return { type: 'generate_beats' };
    case 'edit_beats':
      return { type: 'beats_edited' };
    case 'approve_beats':
      return { type: 'approve_beats' };
    case 'start_generation':
      return { type: 'start_generation' };
    case 'regenerate_full':
      return { type: 'regenerate_body', mode: 'full' };
    case 'regenerate_beat':
      return { type: 'regenerate_body', mode: 'beat', beatIndex: 1 };
    case 'edit_body':
      return { type: 'body_edited', bodyLength: 0 };
    case 'revert_body':
      return { type: 'body_reverted', versionSegments: ctx.currentBeats?.length ?? 0 };
    case 'submit_check':
      return { type: 'submit_check' };
    case 'reopen_beats':
      return { type: 'reopen_beats' };
    case 'lock':
      return { type: 'lock', reason: PLACEHOLDER_WARN_REASON };
  }
};

const BEAT_FIELD_NAMES = { purpose: '목적', characters: '등장인물', summary: '요약' } as const;

// 11 7.2 비트 "승인" 이유: 첫 위반 1개를 문장으로 옮긴다.
const beatsMessage = (failure: GuardFailure): string => {
  const violations = failure.details?.violations as BeatViolation[] | undefined;
  const first = violations?.[0];
  if (first === undefined) return '비트를 확인하세요';
  if (first.code === 'count') return `비트는 3~6개여야 합니다(현재 ${String(first.actual)}개)`;
  return `비트 ${String(first.beatIndex)}의 ${BEAT_FIELD_NAMES[first.field]}이 비어 있습니다`;
};

const COMMON_MESSAGES: Partial<Record<ErrorCode, string>> = {
  PROJECT_ARCHIVED: '보관된 프로젝트입니다',
  JOB_ALREADY_RUNNING: '진행 중인 작업이 있습니다',
  EPISODE_INVALID_TRANSITION: '지금 상태에서는 할 수 없습니다',
  WRITING_GATE_CLOSED: '집필 게이트가 닫혀 있습니다',
  CONTENT_EMPTY: '본문이 비어 있습니다',
  COPYRIGHT_REPORT_MISSING: '저작권 검사 결과가 없습니다. 재검사를 먼저 하세요',
  COPYRIGHT_BLOCKED: '저작권 차단',
  BLOCKED_CONTENT_UNCHANGED: '저작권 차단을 받은 내용과 같습니다. 걸린 부분을 수정하세요.',
  STORY_STATE_ALREADY_UPDATED: '요약·상태 기록이 이미 갱신되었습니다',
  JOB_NOT_CANCELABLE: '진행 중인 작업이 없습니다',
};

const FALLBACK_MESSAGE = '지금은 할 수 없습니다';

export const episodeDisabledMessage = (
  action: EpisodeAction,
  episode: Pick<EpisodeStateSnapshot, 'number' | 'status'>,
  failure: GuardFailure,
): string => {
  const n = episode.number;
  switch (failure.code) {
    case 'EPISODE_ORDER_VIOLATION':
      // 02 6.3 확정 버튼 문구 / 04 FR-203 실패 문구
      return action === 'lock'
        ? '이전 회차를 먼저 확정하세요'
        : `${String(n - 1)}화를 먼저 확정해야 ${String(n)}화를 진행할 수 있습니다.`;
    case 'STORY_STATE_NOT_READY':
      // 04 FR-254 실패 문구 / FR-203 갱신 중 문구
      return failure.details?.failed === true
        ? `${String(n - 1)}화 요약 생성에 실패했습니다. ${String(n)}화를 시작하려면 다시 실행하세요`
        : `${String(n - 1)}화 요약·상태 기록을 갱신하는 중입니다. 완료 후 진행할 수 있습니다.`;
    case 'BEATS_INVALID':
      return beatsMessage(failure);
    case 'EPISODE_INVALID_TRANSITION':
      // 02 6.3 확정 버튼 "재검사가 필요합니다"(`editing`)
      if (action === 'lock' && episode.status === 'editing') return '재검사가 필요합니다';
      return COMMON_MESSAGES.EPISODE_INVALID_TRANSITION ?? FALLBACK_MESSAGE;
    case 'VALIDATION_ERROR':
      // 비트 단위 재생성에서 비트가 없을 때만 나온다(대표값 비트 1).
      return action === 'regenerate_beat' ? '재생성할 비트가 없습니다' : FALLBACK_MESSAGE;
    default:
      return COMMON_MESSAGES[failure.code] ?? FALLBACK_MESSAGE;
  }
};

// 취소(J-03)는 상태 머신 전이가 아니다. 회차 대상 활성 작업이 있고 취소 가능할 때만 된다.
const cancelFailure = (input: EpisodeActionsInput): DisabledReason | null => {
  const job = input.activeJob;
  if (job === null) return { code: 'JOB_NOT_CANCELABLE', message: '진행 중인 작업이 없습니다' };
  if (job.cancelRequested) return { code: 'JOB_NOT_CANCELABLE', message: '취소를 요청했습니다' };
  if (!job.cancelable) return { code: 'JOB_NOT_CANCELABLE', message: '취소할 수 없는 작업입니다' };
  return null;
};

// E-17 가드 순서(08 3.4): 보관 → 요약·상태 추출 활성 작업 → n화 locked → 이미 완료.
const retryFailure = (input: EpisodeActionsInput): GuardFailure | null => {
  const { storyStateRetry: retry, episode } = input;
  if (retry.hasActiveStoryJob) return { code: 'JOB_ALREADY_RUNNING' };
  if (episode.status !== 'locked') return { code: 'EPISODE_INVALID_TRANSITION' };
  const done =
    retry.summaryExists &&
    retry.latestAsOfEpisode !== null &&
    retry.latestAsOfEpisode >= episode.number;
  return done ? { code: 'STORY_STATE_ALREADY_UPDATED' } : null;
};

const reasonOf = (
  action: EpisodeAction,
  input: EpisodeActionsInput,
  failure: GuardFailure | null,
): DisabledReason | null =>
  failure === null
    ? null
    : { code: failure.code, message: episodeDisabledMessage(action, input.episode, failure) };

// 08 1.4 가드 순서: 보관(409 PROJECT_ARCHIVED)이 먼저, 그 뒤는 상태 머신 순서(02 1.3) 그대로.
export const computeEpisodeActions = (input: EpisodeActionsInput): EpisodeActions => {
  const allowedActions: EpisodeAction[] = [];
  const disabledReasons: Partial<Record<EpisodeAction, DisabledReason>> = {};
  for (const action of EPISODE_ACTIONS) {
    let reason: DisabledReason | null;
    if (input.archived) {
      reason = reasonOf(action, input, { code: 'PROJECT_ARCHIVED' });
    } else if (action === 'cancel_job') {
      reason = cancelFailure(input);
    } else if (action === 'retry_story_state') {
      reason = reasonOf(action, input, retryFailure(input));
    } else {
      const result = transitionEpisode(input.episode, actionEvent(action, input.ctx), input.ctx);
      reason = result.ok ? null : reasonOf(action, input, result.error);
    }
    if (reason === null) allowedActions.push(action);
    else disabledReasons[action] = reason;
  }
  return { allowedActions, disabledReasons };
};

// 회차 목록 "다음 행동"(04 FR-201 표, 08 3.4 `EpisodeNextAction` 12값, D-157). 위에서부터 첫 번째로 맞는 것.
export type EpisodeNextAction =
  | 'cancel'
  | 'read'
  | 'read_discarded'
  | 'none'
  | 'paused'
  | 'wait_story_state'
  | 'generate_beats'
  | 'review_beats'
  | 'generate_body'
  | 'review'
  | 'fix_recheck'
  | 'resolve_block';

export interface EpisodeNextActionInput {
  status: EpisodeStatus;
  number: number;
  // 회차 대상 활성 작업(확정 회차의 요약·상태 추출 작업 포함). 표 첫 행이라 상태보다 먼저 본다.
  hasActiveJob: boolean;
  lockedCount: number;
  writingGateOpen: boolean;
  // 이 회차 기준 G-STATE-READY 결과(n = 1이면 true)
  storyStateReady: boolean;
}

export const episodeNextActionOf = (input: EpisodeNextActionInput): EpisodeNextAction => {
  const { status } = input;
  if (input.hasActiveJob) return 'cancel';
  if (status === 'locked') return 'read';
  if (status === 'discarded') return 'read_discarded';
  // 진행 순서 회차 = 확정 회차 수 + 1화(02 5.1). 그 밖의 pending은 버튼이 없다(FR-203-2).
  if (status === 'pending' && input.number !== input.lockedCount + 1) return 'none';
  // 진행 순서의 pending도 비트 생성에 게이트가 필요하므로 진행 중 회차와 같이 본다(D-748).
  if (!input.writingGateOpen) return 'paused';
  switch (status) {
    case 'pending':
      return input.storyStateReady ? 'generate_beats' : 'wait_story_state';
    case 'beats_draft':
      return 'review_beats';
    case 'beats_approved':
      return 'generate_body';
    case 'in_review':
      return 'review';
    case 'editing':
      return 'fix_recheck';
    case 'blocked':
      return 'resolve_block';
    case 'generating':
    case 'checking':
      // 작업 행이 끝났는데 결과 반영 전인 짧은 틈(reconciler 대기). 누를 버튼이 없다.
      return 'none';
  }
};
