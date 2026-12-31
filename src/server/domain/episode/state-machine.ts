import 'server-only';

// 회차 상태 머신(02 5장, 9.3). DB를 모르는 순수 함수이고, 가드에 필요한 사실은 서비스가
// 트랜잭션 안에서 조회해 `EpisodeGuardContext`로 넘긴다(02 1.2-1, D-651·D-653).
import {
  type BeatsVersionSource,
  type CopyrightVerdict,
  type CreatedBy,
  type DocumentType,
  type EpisodeStatus,
  type EpisodeVersionSource,
} from '@/db/schema/enums';
import type { Beat, EpisodeResetReason } from '@/db/schema/json-types';
import { err, ok, type Result } from '@/lib/result';
import {
  EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE,
  type GuardFailure,
  MAX_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  type WritingGate,
} from '@/server/domain/document';
import type { ErrorCode } from '@/server/errors';

import { checkBeatsGuard } from './beats-guard';

// 회차 행 중 상태 판단에 쓰는 필드(02 5.1, 07 5.9 episodes).
export interface EpisodeStateSnapshot {
  number: number;
  status: EpisodeStatus;
  preJobStatus: EpisodeStatus | null;
  currentBeatsVersionId: string | null;
  currentVersionId: string | null;
  resetReason: EpisodeResetReason | null;
}

export interface EpisodeGuardContext {
  hasActiveJob: boolean; // G-NOJOB
  writingGate: WritingGate; // G-GATE
  previousEpisode: { status: EpisodeStatus } | null; // G-ORDER(n−1화 비폐기 행)
  // G-STATE-READY(D-41): n−1화 요약 존재 ∧ 최신 StoryState.as_of_episode ≥ n−1. summaryFailed는 details용.
  storyState: {
    previousSummaryExists: boolean;
    latestAsOfEpisode: number | null;
    summaryFailed: boolean;
  };
  currentBeats: readonly Beat[] | null; // G-BEATS·TE-08 비트 번호 범위·TE-14 되돌리기 구간 수
  currentVersion: { id: string; charCount: number; contentHash: string } | null; // G-NONEMPTY
  blockedContentHashes: readonly string[]; // G-NOT-BLOCKED-HASH
  latestReport: { id: string; verdict: CopyrightVerdict } | null; // G-REPORT(현재 버전 대상 최신)
}

export type EpisodeGenerationMode = 'full' | 'beat';

// 02 5.2 이벤트 열 + 가드용 필드(D-652·D-653).
export type EpisodeEvent =
  | { type: 'generate_beats' } // TE-01
  | { type: 'beats_generation_succeeded' } // TE-02
  | { type: 'beats_generation_failed'; canceled: boolean } // TE-03
  | { type: 'beats_edited' } // TE-05
  | { type: 'approve_beats'; reason?: string } // TE-06
  | { type: 'start_generation' } // TE-07
  | { type: 'regenerate_body'; mode: EpisodeGenerationMode; beatIndex?: number } // TE-08
  // matchesBlockedHash는 서비스가 생성 결과 해시를 차단 해시와 비교해 넘긴다(TE-09).
  | { type: 'generation_succeeded'; mode: EpisodeGenerationMode; matchesBlockedHash: boolean }
  | { type: 'generation_failed'; canceled: boolean } // TE-10
  | { type: 'checks_completed'; verdict: CopyrightVerdict; reportVersionId: string } // TE-11·TE-12
  | { type: 'check_failed'; canceled: boolean } // TE-13
  // bodyLength는 DB `char_length(body)`와 같은 코드포인트 수(TE-14).
  | { type: 'body_edited'; bodyLength: number }
  | { type: 'body_reverted'; versionSegments: number } // TE-14 되돌리기(08 E-12, D-659)
  | { type: 'submit_check' } // TE-15
  | { type: 'reopen_beats' } // TE-16
  | { type: 'lock'; reason?: string } // TE-17
  | { type: 'document_approved_content_changed'; documents: DocumentType[] } // TE-18
  | { type: 'plan_revision_approved'; planRevisionId: string; newTotal: number }; // TE-19·TE-20

export type EpisodeEventType = EpisodeEvent['type'];

// 서비스가 같은 트랜잭션에서 실행할 부수효과(02 5.2 "부수효과" 열). 큐 등록은 커밋 후(02 1.2-3).
export type EpisodeEffect =
  | { type: 'enqueue_beat_generation' }
  | { type: 'save_beats_version'; createdBy: CreatedBy; source: BeatsVersionSource }
  | { type: 'mark_job'; status: 'succeeded' | 'failed' | 'canceled' }
  | {
      type: 'create_approval';
      target: 'episode_beats' | 'episode';
      reason: string | null;
      copyrightReportId?: string;
    }
  | { type: 'clear_reset_reason' }
  | { type: 'set_pre_job_status'; status: EpisodeStatus }
  | { type: 'clear_pre_job_status' }
  | { type: 'enqueue_episode_generation'; mode: EpisodeGenerationMode; beatIndex?: number }
  // 되돌리기는 원본 버전의 created_by를 복사한다(07 D-54). 원본은 서비스가 알므로 `copy_original`로 표시.
  | {
      type: 'save_episode_version';
      createdBy: CreatedBy | 'copy_original';
      source: EpisodeVersionSource;
    }
  | { type: 'job_warning'; warning: 'blocked_content_unchanged' }
  | { type: 'enqueue_episode_checks' }
  | { type: 'save_check_results' }
  | { type: 'add_blocked_hash' }
  | { type: 'set_locked'; versionId: string }
  | { type: 'enqueue_episode_summary' }
  // 시각(`at`)은 서비스가 채운다(D-656).
  | { type: 'set_reset_reason'; documents: DocumentType[] }
  | { type: 'discard'; planRevisionId: string }
  // TE-20: 02 9.3 결과 형태를 유지하려고 next = 'pending' + 이 효과로 표현한다(D-655).
  | { type: 'delete_episode' };

export interface EpisodeTransition {
  next: EpisodeStatus;
  effects: EpisodeEffect[];
}

export type EpisodeTransitionResult = Result<EpisodeTransition, GuardFailure>;

const BEATS_STAGE: readonly EpisodeStatus[] = ['pending', 'beats_draft', 'beats_approved'];
const BODY_STAGE: readonly EpisodeStatus[] = ['in_review', 'editing', 'blocked'];

// 02 5.2 "현재 상태" 열. 워커 결과는 요청 시점 상태(D-657), TE-18은 D-656 4상태,
// plan_revision_approved는 TE-20(`pending`) + TE-19 5상태.
export const ALLOWED_STATUSES: Readonly<Record<EpisodeEventType, readonly EpisodeStatus[]>> = {
  generate_beats: BEATS_STAGE, // TE-01
  beats_generation_succeeded: BEATS_STAGE, // TE-02
  beats_generation_failed: BEATS_STAGE, // TE-03
  beats_edited: ['beats_draft', 'beats_approved'], // TE-05
  approve_beats: ['beats_draft'], // TE-06
  start_generation: ['beats_approved'], // TE-07
  regenerate_body: BODY_STAGE, // TE-08
  generation_succeeded: ['generating'], // TE-09
  generation_failed: ['generating'], // TE-10
  checks_completed: ['checking'], // TE-11·TE-12
  check_failed: ['checking'], // TE-13
  body_edited: BODY_STAGE, // TE-14
  body_reverted: BODY_STAGE, // TE-14
  submit_check: ['editing'], // TE-15
  reopen_beats: BODY_STAGE, // TE-16
  lock: ['in_review'], // TE-17
  document_approved_content_changed: EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE, // TE-18
  plan_revision_approved: ['pending', 'beats_draft', 'beats_approved', ...BODY_STAGE], // TE-19·TE-20
};

// 사용자 요청 이벤트. 워커·시스템 이벤트는 G-NOJOB을 보지 않는다(D-612, D-662).
export const USER_EVENT_TYPES: ReadonlySet<EpisodeEventType> = new Set<EpisodeEventType>([
  'generate_beats',
  'beats_edited',
  'approve_beats',
  'start_generation',
  'regenerate_body',
  'body_edited',
  'body_reverted',
  'submit_check',
  'reopen_beats',
  'lock',
]);

// 나가는 전이가 없는 종료 상태(02 5.1, FR-251).
export const TERMINAL_EPISODE_STATUSES = [
  'locked',
  'discarded',
] as const satisfies readonly EpisodeStatus[];

const TERMINAL: ReadonlySet<EpisodeStatus> = new Set(TERMINAL_EPISODE_STATUSES);

// 회차 본문 최대 길이(07 episode_versions `char_length(body) ≤ 30000`, TE-14).
export const MAX_EPISODE_BODY_CHARS = 30_000;

export const isEpisodeEventAllowed = (
  status: EpisodeStatus,
  eventType: EpisodeEventType,
): boolean => ALLOWED_STATUSES[eventType].includes(status);

// TE-00(D-655): 새로 만들 회차 번호(모두 `pending`). 줄이기·변화 없음이면 빈 배열.
export const planEpisodeRows = ({
  existingMaxNumber,
  newTotal,
}: {
  existingMaxNumber: number;
  newTotal: number;
}): number[] => {
  for (const [name, value] of [
    ['existingMaxNumber', existingMaxNumber],
    ['newTotal', newTotal],
  ] as const) {
    if (!Number.isInteger(value) || value < 0) {
      throw new Error(
        `planEpisodeRows: ${name}는 0 이상의 정수여야 합니다(받은 값 ${String(value)}).`,
      );
    }
  }
  return Array.from(
    { length: Math.max(0, newTotal - existingMaxNumber) },
    (_, i) => existingMaxNumber + 1 + i,
  );
};

const fail = (code: ErrorCode, details?: Record<string, unknown>): EpisodeTransitionResult =>
  err(details === undefined ? { code } : { code, details });

const invalidTransition = (
  ep: EpisodeStateSnapshot,
  event: EpisodeEvent,
): EpisodeTransitionResult =>
  fail('EPISODE_INVALID_TRANSITION', { status: ep.status, event: event.type });

// 400 VALIDATION_ERROR details는 HTTP 계층과 같은 `{ fields }` 형태(08 1.5, D-661).
const tooLong = (field: string, max: number): EpisodeTransitionResult =>
  fail('VALIDATION_ERROR', {
    fields: [{ field, code: 'too_big', message: `${String(max)}자를 넘을 수 없습니다.` }],
  });

const move = (next: EpisodeStatus, effects: EpisodeEffect[]): EpisodeTransitionResult =>
  ok({ next, effects });

const markJobFailed = (canceled: boolean): EpisodeEffect => ({
  type: 'mark_job',
  status: canceled ? 'canceled' : 'failed',
});

// G-GATE(02 1.4, FR-201): 실패 시 details.documents에 미승인 문서 type 목록(D-661).
const checkGate = (ctx: EpisodeGuardContext): GuardFailure | null =>
  ctx.writingGate.open
    ? null
    : { code: 'WRITING_GATE_CLOSED', details: { documents: ctx.writingGate.blockingDocuments } };

// G-ORDER(FR-203): n = 1 또는 n−1화 locked. n−1화 행이 없으면 위반이다(D-661).
const checkOrder = (ep: EpisodeStateSnapshot, ctx: EpisodeGuardContext): GuardFailure | null =>
  ep.number === 1 || ctx.previousEpisode?.status === 'locked'
    ? null
    : { code: 'EPISODE_ORDER_VIOLATION', details: { requiredLockedNumber: ep.number - 1 } };

// G-STATE-READY(D-41): n = 1 또는 (n−1화 요약 존재 ∧ 최신 as_of_episode ≥ n−1).
const checkStateReady = (
  ep: EpisodeStateSnapshot,
  ctx: EpisodeGuardContext,
): GuardFailure | null => {
  if (ep.number === 1) return null;
  const { previousSummaryExists, latestAsOfEpisode, summaryFailed } = ctx.storyState;
  return previousSummaryExists && latestAsOfEpisode !== null && latestAsOfEpisode >= ep.number - 1
    ? null
    : {
        code: 'STORY_STATE_NOT_READY',
        details: { episodeNumber: ep.number - 1, failed: summaryFailed },
      };
};

// TE-01·TE-07 공통 순차 가드: G-GATE → G-ORDER → G-STATE-READY(02 5.2).
const checkSequence = (ep: EpisodeStateSnapshot, ctx: EpisodeGuardContext): GuardFailure | null =>
  checkGate(ctx) ?? checkOrder(ep, ctx) ?? checkStateReady(ep, ctx);

// TE-01: 순차 가드 → 상태는 그대로, 비트 생성 작업 등록.
const onGenerateBeats = (
  ep: EpisodeStateSnapshot,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const failure = checkSequence(ep, ctx);
  if (failure) return err(failure);
  return move(ep.status, [{ type: 'enqueue_beat_generation' }]);
};

// TE-07: 순차 가드 → G-BEATS → generating, 작업 전 상태 기록, 전체 본문 생성 작업 등록.
const onStartGeneration = (
  ep: EpisodeStateSnapshot,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const failure = checkSequence(ep, ctx) ?? checkBeatsGuard(ctx.currentBeats);
  if (failure) return err(failure);
  return move('generating', [
    { type: 'set_pre_job_status', status: 'beats_approved' },
    { type: 'enqueue_episode_generation', mode: 'full' },
  ]);
};

// TE-02: → beats_draft, AI 비트 버전 저장. 근거 스냅샷은 서비스가 작업 payload에서 기록한다.
const onBeatsGenerationSucceeded = (): EpisodeTransitionResult =>
  move('beats_draft', [
    { type: 'save_beats_version', createdBy: 'ai', source: 'ai_generate' },
    { type: 'mark_job', status: 'succeeded' },
  ]);

// TE-03: 상태 그대로, 작업 실패·취소 기록.
const onBeatsGenerationFailed = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'beats_generation_failed' }>,
): EpisodeTransitionResult => move(ep.status, [markJobFailed(event.canceled)]);

// TE-05: → beats_draft, 사람 비트 버전 저장. 내용이 같을 때의 `changed: false`는 서비스 몫(FR-212).
const onBeatsEdited = (): EpisodeTransitionResult =>
  move('beats_draft', [{ type: 'save_beats_version', createdBy: 'human', source: 'human_edit' }]);

// TE-06: G-GATE → G-BEATS → reason(선택) ≤ 2,000자 → beats_approved, 승인 기록, 리셋 표시 해제(07 5.9).
const onApproveBeats = (
  event: Extract<EpisodeEvent, { type: 'approve_beats' }>,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const failure = checkGate(ctx) ?? checkBeatsGuard(ctx.currentBeats);
  if (failure) return err(failure);
  const reason = event.reason ?? null;
  if (reason !== null && reason.length > MAX_REASON_CHARS) {
    return tooLong('reason', MAX_REASON_CHARS);
  }
  return move('beats_approved', [
    { type: 'create_approval', target: 'episode_beats', reason },
    { type: 'clear_reset_reason' },
  ]);
};

// TE-08 비트 번호 위반은 400 VALIDATION_ERROR `{ fields }`(08 E-08, D-661). 정수 검사는 HTTP 스키마와 같다.
const beatIndexInvalid = (
  code: 'invalid_type' | 'too_small' | 'too_big',
  message: string,
): EpisodeTransitionResult =>
  fail('VALIDATION_ERROR', { fields: [{ field: 'beatIndex', code, message }] });

// TE-08: G-GATE → (비트 단위면) 1 ≤ k ≤ 비트 수 → generating, 작업 전 상태 기록, 재생성 작업 등록.
const onRegenerateBody = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'regenerate_body' }>,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const failure = checkGate(ctx);
  if (failure) return err(failure);
  const preJob: EpisodeEffect = { type: 'set_pre_job_status', status: ep.status };
  if (event.mode === 'full') {
    return move('generating', [preJob, { type: 'enqueue_episode_generation', mode: 'full' }]);
  }
  const k = event.beatIndex;
  const beatCount = ctx.currentBeats?.length ?? 0;
  if (k === undefined || !Number.isInteger(k)) {
    return beatIndexInvalid('invalid_type', '비트 번호는 정수여야 합니다.');
  }
  if (k < 1) return beatIndexInvalid('too_small', '1 이상이어야 합니다.');
  if (k > beatCount) {
    return beatIndexInvalid('too_big', `비트 수(${String(beatCount)}) 이하여야 합니다.`);
  }
  return move('generating', [
    preJob,
    { type: 'enqueue_episode_generation', mode: 'beat', beatIndex: k },
  ]);
};

// TE-09 버전 출처(D-658): TE-07 진입(beats_approved)이면 최초 생성, 아니면 재생성 방식.
const generationSource = (
  ep: EpisodeStateSnapshot,
  mode: EpisodeGenerationMode,
): EpisodeVersionSource => {
  if (ep.preJobStatus === 'beats_approved') return 'ai_generate';
  return mode === 'full' ? 'ai_regenerate_full' : 'ai_regenerate_beat';
};

// TE-09: AI 버전 저장 → 차단 해시와 같으면 editing + 경고(EC-EP-10), 아니면 checking + 검사 등록.
const onGenerationSucceeded = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'generation_succeeded' }>,
): EpisodeTransitionResult => {
  const common: EpisodeEffect[] = [
    { type: 'save_episode_version', createdBy: 'ai', source: generationSource(ep, event.mode) },
    { type: 'clear_pre_job_status' },
    { type: 'mark_job', status: 'succeeded' },
  ];
  return event.matchesBlockedHash
    ? move('editing', [...common, { type: 'job_warning', warning: 'blocked_content_unchanged' }])
    : move('checking', [...common, { type: 'enqueue_episode_checks' }]);
};

// TE-10: 작업 전 상태로 복귀. 부분 결과는 저장하지 않는다(02 7장).
const onGenerationFailed = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'generation_failed' }>,
): EpisodeTransitionResult => {
  // 07 episodes_generating_ck: generating이면 pre_job_status가 반드시 있다(D-657).
  if (ep.preJobStatus === null) {
    throw new Error(
      `transitionEpisode: generating 회차 ${String(ep.number)}화에 pre_job_status가 없습니다.`,
    );
  }
  return move(ep.preJobStatus, [{ type: 'clear_pre_job_status' }, markJobFailed(event.canceled)]);
};

// TE-11·TE-12: 결과는 항상 저장한다. 대상 버전이 현재 버전과 다르면 전이하지 않는다(D-657, D-614).
const onChecksCompleted = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'checks_completed' }>,
): EpisodeTransitionResult => {
  const saved: EpisodeEffect[] = [
    { type: 'save_check_results' },
    { type: 'mark_job', status: 'succeeded' },
  ];
  if (event.reportVersionId !== ep.currentVersionId) return move(ep.status, saved);
  if (event.verdict === 'block') return move('blocked', [...saved, { type: 'add_blocked_hash' }]);
  return move('in_review', saved);
};

// TE-13: → editing, 완료된 쪽 결과만 저장. 저작권 보고서가 없으면 확정은 G-REPORT가 막는다.
const onCheckFailed = (
  event: Extract<EpisodeEvent, { type: 'check_failed' }>,
): EpisodeTransitionResult =>
  move('editing', [{ type: 'save_check_results' }, markJobFailed(event.canceled)]);

// TE-14 직접 편집: 본문 ≤ 30,000자 → editing, 사람 버전 저장(char_count는 서비스가 재계산).
const onBodyEdited = (
  event: Extract<EpisodeEvent, { type: 'body_edited' }>,
): EpisodeTransitionResult => {
  if (event.bodyLength > MAX_EPISODE_BODY_CHARS) return tooLong('body', MAX_EPISODE_BODY_CHARS);
  return move('editing', [
    { type: 'save_episode_version', createdBy: 'human', source: 'human_edit' },
  ]);
};

// TE-14 되돌리기(08 E-12, D-659): 구간 수 = 현재 비트 수 → editing, 원본 created_by 복사 버전 저장.
const onBodyReverted = (
  event: Extract<EpisodeEvent, { type: 'body_reverted' }>,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const currentBeats = ctx.currentBeats?.length ?? 0;
  if (event.versionSegments !== currentBeats) {
    return fail('EPISODE_VERSION_INCOMPATIBLE', {
      versionSegments: event.versionSegments,
      currentBeats,
    });
  }
  return move('editing', [
    { type: 'save_episode_version', createdBy: 'copy_original', source: 'revert' },
  ]);
};

// TE-15: G-GATE → G-NONEMPTY → G-NOT-BLOCKED-HASH → checking, 검사 등록.
const onSubmitCheck = (ctx: EpisodeGuardContext): EpisodeTransitionResult => {
  const failure = checkGate(ctx);
  if (failure) return err(failure);
  const version = ctx.currentVersion;
  if (version === null || version.charCount < 1) return fail('CONTENT_EMPTY');
  if (ctx.blockedContentHashes.includes(version.contentHash)) {
    return fail('BLOCKED_CONTENT_UNCHANGED');
  }
  return move('checking', [{ type: 'enqueue_episode_checks' }]);
};

// TE-16: → beats_draft. 본문 버전은 이력으로 남고 이후 TE-06 → TE-07로 새로 생성한다.
const onReopenBeats = (): EpisodeTransitionResult => move('beats_draft', []);

// TE-17: G-GATE → G-ORDER → G-NONEMPTY → G-REPORT → G-REASON → locked, 확정 버전 기록,
// 승인 기록, 커밋 후 요약 작업 등록(02 5.4). 상태 기록 갱신은 요약 성공 후 등록된다(FR-253).
const onLock = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'lock' }>,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  const failure = checkGate(ctx) ?? checkOrder(ep, ctx);
  if (failure) return err(failure);
  const version = ctx.currentVersion;
  if (version === null || version.charCount < 1) return fail('CONTENT_EMPTY');
  const report = ctx.latestReport;
  if (report === null) return fail('COPYRIGHT_REPORT_MISSING');
  if (report.verdict === 'block') return fail('COPYRIGHT_BLOCKED');
  const reason = event.reason ?? null;
  if (report.verdict === 'warn' && (reason?.trim().length ?? 0) < MIN_WARN_REASON_CHARS) {
    return fail('WARN_REASON_REQUIRED');
  }
  if (reason !== null && reason.length > MAX_REASON_CHARS) {
    return tooLong('reason', MAX_REASON_CHARS);
  }
  return move('locked', [
    { type: 'set_locked', versionId: version.id },
    { type: 'create_approval', target: 'episode', reason, copyrightReportId: report.id },
    { type: 'enqueue_episode_summary' },
  ]);
};

// TE-18(D-656): 근거 문서가 새 내용으로 승인되면 진행 중 회차를 beats_draft로 되돌리고 리셋 표시.
const onDocumentApprovedContentChanged = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'document_approved_content_changed' }>,
): EpisodeTransitionResult => {
  // TD-11 전파는 바뀐 문서가 있을 때만 일어난다. 빈 목록은 호출 측 불변식 위반이다.
  if (event.documents.length === 0) {
    throw new Error(
      `transitionEpisode: ${String(ep.number)}화 리셋에 바뀐 문서 목록이 비어 있습니다.`,
    );
  }
  return move('beats_draft', [{ type: 'set_reset_reason', documents: [...event.documents] }]);
};

// TE-19·TE-20(D-655): 새 총 회차 밖인 회차만 대상이다. pending은 행 삭제, 그 밖은 discarded.
const onPlanRevisionApproved = (
  ep: EpisodeStateSnapshot,
  event: Extract<EpisodeEvent, { type: 'plan_revision_approved' }>,
): EpisodeTransitionResult => {
  if (ep.number <= event.newTotal) {
    return fail('EPISODE_INVALID_TRANSITION', {
      status: ep.status,
      event: event.type,
      number: ep.number,
    });
  }
  if (ep.status === 'pending') return move('pending', [{ type: 'delete_episode' }]);
  return move('discarded', [{ type: 'discard', planRevisionId: event.planRevisionId }]);
};

// 공통 앞단: 종료 상태(D-654) → G-NOJOB → 상태 허용(02 1.3) → 전이 표 가드 순서.
export const transitionEpisode = (
  ep: EpisodeStateSnapshot,
  event: EpisodeEvent,
  ctx: EpisodeGuardContext,
): EpisodeTransitionResult => {
  // 확정 직후 locked 회차에는 요약·상태 기록 작업이 활성이라 G-NOJOB보다 먼저 거절한다(D-654).
  if (TERMINAL.has(ep.status)) return invalidTransition(ep, event);
  if (USER_EVENT_TYPES.has(event.type) && ctx.hasActiveJob) {
    return fail('JOB_ALREADY_RUNNING');
  }
  if (!isEpisodeEventAllowed(ep.status, event.type)) {
    if (ep.status === 'blocked' && event.type === 'lock') return fail('COPYRIGHT_BLOCKED');
    return invalidTransition(ep, event);
  }

  // 이벤트 유니언 전수, default 없음: case가 빠지면 반환 타입 검사가 잡는다(D-618, D-663).
  switch (event.type) {
    case 'generate_beats':
      return onGenerateBeats(ep, ctx);
    case 'beats_generation_succeeded':
      return onBeatsGenerationSucceeded();
    case 'beats_generation_failed':
      return onBeatsGenerationFailed(ep, event);
    case 'beats_edited':
      return onBeatsEdited();
    case 'approve_beats':
      return onApproveBeats(event, ctx);
    case 'start_generation':
      return onStartGeneration(ep, ctx);
    case 'regenerate_body':
      return onRegenerateBody(ep, event, ctx);
    case 'generation_succeeded':
      return onGenerationSucceeded(ep, event);
    case 'generation_failed':
      return onGenerationFailed(ep, event);
    case 'checks_completed':
      return onChecksCompleted(ep, event);
    case 'check_failed':
      return onCheckFailed(event);
    case 'body_edited':
      return onBodyEdited(event);
    case 'body_reverted':
      return onBodyReverted(event, ctx);
    case 'submit_check':
      return onSubmitCheck(ctx);
    case 'reopen_beats':
      return onReopenBeats();
    case 'lock':
      return onLock(ep, event, ctx);
    case 'document_approved_content_changed':
      return onDocumentApprovedContentChanged(ep, event);
    case 'plan_revision_approved':
      return onPlanRevisionApproved(ep, event);
  }
};
