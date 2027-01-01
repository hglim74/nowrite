import 'server-only';

// 기획 문서 상태 머신(02 2장, 9.3). DB를 모르는 순수 함수이고, 가드에 필요한 사실은 서비스가
// 트랜잭션 안에서 조회해 `DocumentGuardContext`로 넘긴다(02 1.2-1, D-611·D-613).
import {
  type CopyrightVerdict,
  type CreatedBy,
  type DocumentStatus,
  type DocumentType,
  type DocumentVersionSource,
  type StaleReason,
} from '@/db/schema/enums';
import type { DocumentBasis } from '@/db/schema/json-types';
import { err, ok, type Result } from '@/lib/result';
import {
  evaluateApprovalGate,
  MAX_APPROVAL_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  reasonTooLong,
} from '@/server/domain/approval';
import type { ErrorCode } from '@/server/errors';

import {
  canReconfirm,
  currentBasis,
  DOCUMENT_TOPOLOGICAL_ORDER,
  type DocumentStatusMap,
  isBasisCurrent,
  outdatedBasis,
  shouldPropagateStale,
  transitiveDependents,
  unapprovedDependencies,
} from './dependencies';

// 문서 행 중 상태 판단에 쓰는 필드(02 2.2, 07 documents).
export interface DocumentStateSnapshot {
  type: DocumentType;
  status: DocumentStatus;
  currentVersionId: string | null;
  approvedVersionId: string | null;
  approvedContentHash: string | null;
  basis: DocumentBasis | null;
  checkEntry: 'draft' | 'stale' | null;
  staleReason: StaleReason | null;
  staleSourceDocumentType: DocumentType | null;
  staleSourcePlanRevisionId: string | null;
}

export interface DocumentGuardContext {
  hasActiveJob: boolean; // G-NOJOB
  hasRunningEpisodeJob: boolean; // G-NO-EPISODE-JOB
  documents: DocumentStatusMap; // G-DEPS·G-BASIS
  projectSettingsRev: number; // ①의 G-BASIS
  currentVersion: { id: string; charCount: number; contentHash: string } | null;
  blockedContentHashes: readonly string[]; // G-NOT-BLOCKED-HASH
  latestReport: { id: string; verdict: CopyrightVerdict } | null; // G-REPORT(현재 버전 대상 최신)
}

// 02 9.3 + 가드용 필드(D-613).
export type DocumentEvent =
  | { type: 'generate_requested'; mode: 'generate' | 'revise' }
  // mode·basis는 TD-01 작업 payload 값. basisFresh(G-BASIS)·matchesBlockedHash는 서비스가 트랜잭션 안에서 판정한다.
  | {
      type: 'generation_succeeded';
      mode: 'generate' | 'revise';
      basis: DocumentBasis;
      basisFresh: boolean;
      matchesBlockedHash: boolean;
    }
  | { type: 'generation_failed'; canceled: boolean }
  | { type: 'human_edit_saved'; charCount: number }
  | { type: 'reverted'; charCount: number }
  | { type: 'submit' }
  | { type: 'reconfirm' }
  | { type: 'check_completed'; verdict: CopyrightVerdict; reportVersionId: string }
  | { type: 'check_failed'; canceled: boolean }
  // reportId: 클라이언트가 본 최신 보고서(D-109). 보내면 서버 최신 보고서와 같아야 한다.
  | { type: 'approve'; reason?: string; reportId?: string }
  | { type: 'request_changes'; reason?: string }
  | { type: 'upstream_approved_changed'; source: DocumentType }
  | { type: 'project_settings_changed' }
  | { type: 'plan_revision_approved'; planRevisionId: string };

export type DocumentEventType = DocumentEvent['type'];

// 서비스가 같은 트랜잭션에서 실행할 부수효과(02 2.3 "부수효과" 열). 큐 등록은 커밋 후(02 1.2-3).
export type DocumentEffect =
  | { type: 'enqueue_generation_job'; mode: 'generate' | 'revise'; basis: DocumentBasis }
  // 되돌리기는 원본 버전의 created_by를 복사한다(07 D-54). 원본은 서비스가 알므로 `copy_original`로 표시.
  | { type: 'save_version'; createdBy: CreatedBy | 'copy_original'; source: DocumentVersionSource }
  | { type: 'set_basis'; basis: DocumentBasis }
  | { type: 'set_check_entry'; value: 'draft' | 'stale' }
  | { type: 'enqueue_copyright_check' }
  | { type: 'mark_job'; status: 'succeeded' | 'failed' | 'canceled' }
  | { type: 'job_warning'; warning: 'basis_outdated' | 'blocked_content_unchanged' }
  | { type: 'save_copyright_report' }
  | { type: 'add_blocked_hash' }
  // 승인(TD-11)은 근거가 된 최신 보고서 ID를 `Approval.copyright_report_id`로 남긴다.
  | {
      type: 'create_approval';
      decision: 'approve' | 'request_changes';
      reason: string | null;
      copyrightReportId?: string;
    }
  | { type: 'set_approved_version'; versionId: string; contentHash: string }
  | { type: 'clear_stale' }
  | {
      type: 'set_stale';
      reason: StaleReason;
      // project_settings_changed는 출처가 없다(07 documents CHECK: 출처 컬럼은 사유와 짝).
      source: { documentType: DocumentType } | { planRevisionId: string } | null;
    }
  // 02 3.2: 서비스가 `computeStaleTargets(source, ...)`로 대상을 골라 TD-13을 실행한다.
  | { type: 'propagate_stale'; source: DocumentType }
  | { type: 'reset_episodes' }
  // FR-160: ②③ 승인은 설정 사전을 그 승인본으로 교체한다(내용이 같아도 교체).
  | { type: 'replace_dictionary' }
  // 09 1.1: 승인 내용 해시가 바뀌면(첫 승인 포함) J10·J11을 등록한다.
  | { type: 'enqueue_index_jobs'; versionId: string };

export interface GuardFailure {
  code: ErrorCode;
  details?: Record<string, unknown>;
}

export interface DocumentTransition {
  next: DocumentStatus;
  effects: DocumentEffect[];
}

export type DocumentTransitionResult = Result<DocumentTransition, GuardFailure>;

// TD-00(D-614): 프로젝트 생성 시 6종 모두 `draft`, 포인터·basis·stale 필드는 null. 위상 순서.
export const initialDocumentStates = (): DocumentStateSnapshot[] =>
  DOCUMENT_TOPOLOGICAL_ORDER.map((type) => ({
    type,
    status: 'draft',
    currentVersionId: null,
    approvedVersionId: null,
    approvedContentHash: null,
    basis: null,
    checkEntry: null,
    staleReason: null,
    staleSourceDocumentType: null,
    staleSourcePlanRevisionId: null,
  }));

const EDITABLE: readonly DocumentStatus[] = ['draft', 'in_review', 'approved', 'blocked', 'stale'];

// 02 2.3 "현재 상태" 열. 생성 결과(TD-02~04)는 TD-01 요청 시점 상태이고, 활성 작업 중에는
// `copyright_check`로 갈 수 없으므로 TD-01과 같은 5개다. TD-14는 `approved`만(D-614).
export const ALLOWED_STATUSES: Readonly<Record<DocumentEventType, readonly DocumentStatus[]>> = {
  generate_requested: EDITABLE, // TD-01
  generation_succeeded: EDITABLE, // TD-02·TD-03
  generation_failed: EDITABLE, // TD-04
  human_edit_saved: EDITABLE, // TD-05
  reverted: EDITABLE, // TD-05
  submit: ['draft'], // TD-06
  reconfirm: ['stale'], // TD-07
  check_completed: ['copyright_check'], // TD-08·TD-09
  check_failed: ['copyright_check'], // TD-10
  approve: ['in_review'], // TD-11
  request_changes: ['in_review'], // TD-12
  upstream_approved_changed: ['approved', 'stale'], // TD-13
  project_settings_changed: ['approved'], // TD-14
  plan_revision_approved: ['approved', 'stale'], // TD-15
};

// 사용자 요청 이벤트. 워커·시스템 이벤트는 자기 작업이 활성 작업이므로 G-NOJOB을 보지 않는다(D-612).
export const USER_EVENT_TYPES: ReadonlySet<DocumentEventType> = new Set<DocumentEventType>([
  'generate_requested',
  'human_edit_saved',
  'reverted',
  'submit',
  'reconfirm',
  'approve',
  'request_changes',
]);

export const isEventAllowed = (status: DocumentStatus, eventType: DocumentEventType): boolean =>
  ALLOWED_STATUSES[eventType].includes(status);

// 본문 최대 길이(01 7.4, TD-05). 승인·수정 요청 사유 길이(TD-11·12, G-REASON)는 approval 모듈이 정한다.
export const MAX_DOCUMENT_CHARS = 200_000;
export const MAX_REASON_CHARS = MAX_APPROVAL_REASON_CHARS;
export { MIN_WARN_REASON_CHARS };

const fail = (code: ErrorCode, details?: Record<string, unknown>): DocumentTransitionResult =>
  err(details === undefined ? { code } : { code, details });

// 400 VALIDATION_ERROR details는 HTTP 계층과 같은 `{ fields }` 형태(08 1.5).
const tooLong = (field: string, max: number): DocumentTransitionResult =>
  fail('VALIDATION_ERROR', {
    fields: [{ field, code: 'too_big', message: `${String(max)}자를 넘을 수 없습니다.` }],
  });

const move = (next: DocumentStatus, effects: DocumentEffect[]): DocumentTransitionResult =>
  ok({ next, effects });

// G-DEPS(02 1.4): 실패 시 details.documents에 미승인 직접 의존 type 목록(위상 순서).
const checkDeps = (doc: DocumentStateSnapshot, ctx: DocumentGuardContext): GuardFailure | null => {
  const documents = unapprovedDependencies(doc.type, ctx.documents);
  return documents.length === 0
    ? null
    : { code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED', details: { documents } };
};

// TD-06·TD-07 공통 효과: basis를 제출 시점의 현재 승인 버전으로 갱신하고 검사를 등록한다(02 2.4).
const enterCheck = (
  doc: DocumentStateSnapshot,
  ctx: DocumentGuardContext,
  checkEntry: 'draft' | 'stale',
): DocumentTransitionResult =>
  move('copyright_check', [
    { type: 'set_basis', basis: currentBasis(doc.type, ctx.documents, ctx.projectSettingsRev) },
    { type: 'set_check_entry', value: checkEntry },
    { type: 'enqueue_copyright_check' },
  ]);

// TD-01: G-DEPS → (AI 수정 요청이면) 현재 버전 존재. 상태는 그대로, 생성 근거를 payload에 고정한다.
const onGenerateRequested = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'generate_requested' }>,
  ctx: DocumentGuardContext,
): DocumentTransitionResult => {
  const depsFailure = checkDeps(doc, ctx);
  if (depsFailure) return err(depsFailure);
  if (event.mode === 'revise' && doc.currentVersionId === null) return fail('CONTENT_EMPTY');
  return move(doc.status, [
    {
      type: 'enqueue_generation_job',
      mode: event.mode,
      basis: currentBasis(doc.type, ctx.documents, ctx.projectSettingsRev),
    },
  ]);
};

// TD-05: 본문 길이 ≤ 200,000자. approved_version_id·basis는 바꾸지 않는다(02 2.4).
const onVersionSaved = (
  event: Extract<DocumentEvent, { type: 'human_edit_saved' | 'reverted' }>,
): DocumentTransitionResult => {
  if (event.charCount > MAX_DOCUMENT_CHARS) {
    return tooLong('content', MAX_DOCUMENT_CHARS);
  }
  return move('draft', [
    event.type === 'human_edit_saved'
      ? { type: 'save_version', createdBy: 'human', source: 'human_edit' }
      : { type: 'save_version', createdBy: 'copy_original', source: 'revert' },
  ]);
};

// TD-06: G-NONEMPTY → G-DEPS → G-NOT-BLOCKED-HASH.
const onSubmit = (
  doc: DocumentStateSnapshot,
  ctx: DocumentGuardContext,
): DocumentTransitionResult => {
  const version = ctx.currentVersion;
  if (version === null || version.charCount < 1) return fail('CONTENT_EMPTY');
  const depsFailure = checkDeps(doc, ctx);
  if (depsFailure) return err(depsFailure);
  if (ctx.blockedContentHashes.includes(version.contentHash)) {
    return fail('BLOCKED_CONTENT_UNCHANGED');
  }
  return enterCheck(doc, ctx, 'draft');
};

// TD-07: stale_reason ≠ plan_revision(D-35) → G-DEPS. 현재 버전(=승인 버전)을 그대로 재검사한다.
const onReconfirm = (
  doc: DocumentStateSnapshot,
  ctx: DocumentGuardContext,
): DocumentTransitionResult => {
  if (doc.staleReason === null || !canReconfirm(doc.staleReason)) {
    return fail('RECONFIRM_NOT_ALLOWED');
  }
  const depsFailure = checkDeps(doc, ctx);
  if (depsFailure) return err(depsFailure);
  return enterCheck(doc, ctx, 'stale');
};

// TD-12: reason(선택) ≤ 2,000자.
const onRequestChanges = (
  event: Extract<DocumentEvent, { type: 'request_changes' }>,
): DocumentTransitionResult => {
  const reason = event.reason ?? null;
  if (reason !== null && Array.from(reason).length > MAX_REASON_CHARS) return err(reasonTooLong());
  return move('draft', [{ type: 'create_approval', decision: 'request_changes', reason }]);
};

// TD-02/03: 생성 결과는 항상 저장한다. 근거가 현재 승인 버전과 같고(①) 차단 해시와 다르면(②) 곧장
// 검사에 들어가고(TD-02), 아니면 draft + 경고(TD-03). 둘 다 거짓이면 ①의 basis_outdated를 쓴다(D-613).
const onGenerationSucceeded = (
  event: Extract<DocumentEvent, { type: 'generation_succeeded' }>,
): DocumentTransitionResult => {
  const saved: DocumentEffect[] = [
    {
      type: 'save_version',
      createdBy: 'ai',
      source: event.mode === 'generate' ? 'ai_generate' : 'ai_revise',
    },
    { type: 'set_basis', basis: event.basis },
    { type: 'mark_job', status: 'succeeded' },
  ];
  if (!event.basisFresh || event.matchesBlockedHash) {
    return move('draft', [
      ...saved,
      {
        type: 'job_warning',
        warning: event.basisFresh ? 'blocked_content_unchanged' : 'basis_outdated',
      },
    ]);
  }
  return move('copyright_check', [
    ...saved,
    { type: 'set_check_entry', value: 'draft' },
    { type: 'enqueue_copyright_check' },
  ]);
};

// TD-04·TD-10 공통: 취소면 canceled, 아니면 failed.
const markFailed = (canceled: boolean): DocumentEffect => ({
  type: 'mark_job',
  status: canceled ? 'canceled' : 'failed',
});

// TD-08/09: 보고서는 항상 저장한다. 대상 버전이 현재 버전과 다르면 전이하지 않는다(D-614).
const onCheckCompleted = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'check_completed' }>,
): DocumentTransitionResult => {
  const saved: DocumentEffect[] = [
    { type: 'save_copyright_report' },
    { type: 'mark_job', status: 'succeeded' },
  ];
  if (event.reportVersionId !== doc.currentVersionId) return move(doc.status, saved);
  if (event.verdict === 'block') return move('blocked', [...saved, { type: 'add_blocked_hash' }]);
  return move('in_review', saved);
};

// TD-10: 검사 진입 전 상태로 돌아간다. check_entry는 copyright_check 동안 DB CHECK가 보장하므로
// null이면 불변식 위반으로 던진다(D-613).
const onCheckFailed = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'check_failed' }>,
): DocumentTransitionResult => {
  if (doc.checkEntry === null) {
    throw new Error(`[document] copyright_check 문서(${doc.type})의 check_entry가 없습니다.`);
  }
  return move(doc.checkEntry, [markFailed(event.canceled)]);
};

// TD-11: (G-NO-EPISODE-JOB은 1.3-2에서 이미 봄) VERSION_CONFLICT(reportId, D-109) → G-REPORT → G-REASON(approval
// 게이트, D-37) → G-DEPS → G-BASIS. 승인 내용 해시가 직전 승인 해시와 다르고 직전 값이 있으면 stale 전파와 진행 중
// 회차 리셋(TE-18)을 같은 트랜잭션에서 실행한다(02 3.2).
const onApprove = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'approve' }>,
  ctx: DocumentGuardContext,
): DocumentTransitionResult => {
  // 현재 버전이 없으면 그 버전을 대상으로 한 보고서도 있을 수 없다.
  const version = ctx.currentVersion;
  const report = version === null ? null : ctx.latestReport;
  if (event.reportId !== undefined && event.reportId !== report?.id) {
    return fail('VERSION_CONFLICT', { field: 'reportId', current: report?.id ?? null });
  }
  const gateFailure = evaluateApprovalGate(report, event.reason);
  if (gateFailure !== null) return err(gateFailure);
  if (report === null || version === null) return fail('COPYRIGHT_REPORT_MISSING');
  const reason = event.reason ?? null;
  const depsFailure = checkDeps(doc, ctx);
  if (depsFailure) return err(depsFailure);
  if (!isBasisCurrent(doc.type, doc.basis, ctx.documents, ctx.projectSettingsRev)) {
    return fail('DOCUMENT_BASIS_OUTDATED', {
      outdated: outdatedBasis(doc.type, doc.basis, ctx.documents, ctx.projectSettingsRev),
    });
  }
  const effects: DocumentEffect[] = [
    { type: 'create_approval', decision: 'approve', reason, copyrightReportId: report.id },
    { type: 'set_approved_version', versionId: version.id, contentHash: version.contentHash },
    { type: 'clear_stale' },
  ];
  if (doc.type === 'worldbuilding' || doc.type === 'characters') {
    effects.push({ type: 'replace_dictionary' });
  }
  if (doc.approvedContentHash !== version.contentHash) {
    effects.push({ type: 'enqueue_index_jobs', versionId: version.id });
  }
  if (shouldPropagateStale(doc.approvedContentHash, version.contentHash)) {
    effects.push({ type: 'propagate_stale', source: doc.type }, { type: 'reset_episodes' });
  }
  return move('approved', effects);
};

// TD-13~15의 "대상 아님"은 표에 코드가 없어 상태 불허와 같은 코드를 쓴다(D-614).
const notTarget = (
  doc: DocumentStateSnapshot,
  eventType: DocumentEventType,
): DocumentTransitionResult =>
  fail('DOCUMENT_INVALID_TRANSITION', { status: doc.status, event: eventType, type: doc.type });

// TD-13: 변경 문서의 전이적 하위만. approved → stale, 이미 stale이면 stale_source만 X로 갱신한다.
// plan_revision 사유의 stale은 사유·출처(PlanRevision)를 그대로 둔다. 출처 컬럼이 사유와 짝을 이루고
// (07 documents CHECK) FR-350 조정 결과 버전 기록이 그 출처를 쓰기 때문이다(D-619).
const onUpstreamApprovedChanged = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'upstream_approved_changed' }>,
): DocumentTransitionResult => {
  if (!transitiveDependents(event.source).includes(doc.type)) return notTarget(doc, event.type);
  if (doc.staleReason === 'plan_revision') return move('stale', []);
  return move('stale', [
    { type: 'set_stale', reason: 'upstream_changed', source: { documentType: event.source } },
  ]);
};

// TD-14: approved ①만(D-614). 설정 리비전 +1은 프로젝트 도메인이 맡는다.
const onProjectSettingsChanged = (doc: DocumentStateSnapshot): DocumentTransitionResult => {
  if (doc.type !== 'project_brief') return notTarget(doc, 'project_settings_changed');
  return move('stale', [{ type: 'set_stale', reason: 'project_settings_changed', source: null }]);
};

const PLAN_REVISION_TARGETS: readonly DocumentType[] = ['arc_structure', 'episode_outline'];

// TD-15: ④⑤만. 이미 stale이어도 사유·출처를 plan_revision으로 덮어쓴다(D-35).
const onPlanRevisionApproved = (
  doc: DocumentStateSnapshot,
  event: Extract<DocumentEvent, { type: 'plan_revision_approved' }>,
): DocumentTransitionResult => {
  if (!PLAN_REVISION_TARGETS.includes(doc.type)) return notTarget(doc, event.type);
  return move('stale', [
    {
      type: 'set_stale',
      reason: 'plan_revision',
      source: { planRevisionId: event.planRevisionId },
    },
  ]);
};

// 가드 평가 순서(02 1.3): ② G-NOJOB(사용자 이벤트만)·G-NO-EPISODE-JOB(`approve`만, D-623) → ③ 상태
// 허용(`blocked`+`approve`는 COPYRIGHT_BLOCKED) → ④ 전이별 가드. 실패는 Result로 돌려주고 throw하지
// 않는다(D-612). switch는 이벤트 유니언 전수라 default가 없다. 빠진 case는 반환 타입 검사가 잡는다(D-618).
export const transitionDocument = (
  doc: DocumentStateSnapshot,
  event: DocumentEvent,
  ctx: DocumentGuardContext,
): DocumentTransitionResult => {
  if (USER_EVENT_TYPES.has(event.type) && ctx.hasActiveJob) {
    return err({ code: 'JOB_ALREADY_RUNNING' });
  }
  if (event.type === 'approve' && ctx.hasRunningEpisodeJob) {
    return err({ code: 'EPISODE_JOB_RUNNING' });
  }
  if (!isEventAllowed(doc.status, event.type)) {
    if (doc.status === 'blocked' && event.type === 'approve') {
      return err({ code: 'COPYRIGHT_BLOCKED' });
    }
    return err({
      code: 'DOCUMENT_INVALID_TRANSITION',
      details: { status: doc.status, event: event.type },
    });
  }

  switch (event.type) {
    case 'generate_requested':
      return onGenerateRequested(doc, event, ctx);
    case 'human_edit_saved':
    case 'reverted':
      return onVersionSaved(event);
    case 'submit':
      return onSubmit(doc, ctx);
    case 'reconfirm':
      return onReconfirm(doc, ctx);
    case 'request_changes':
      return onRequestChanges(event);
    case 'generation_succeeded':
      return onGenerationSucceeded(event);
    case 'generation_failed':
      return move(doc.status, [markFailed(event.canceled)]); // TD-04
    case 'check_completed':
      return onCheckCompleted(doc, event);
    case 'check_failed':
      return onCheckFailed(doc, event);
    case 'approve':
      return onApprove(doc, event, ctx);
    case 'upstream_approved_changed':
      return onUpstreamApprovedChanged(doc, event);
    case 'project_settings_changed':
      return onProjectSettingsChanged(doc);
    case 'plan_revision_approved':
      return onPlanRevisionApproved(doc, event);
  }
};
