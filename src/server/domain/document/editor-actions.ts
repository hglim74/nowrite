import 'server-only';

// 문서 에디터 행위 가능 여부(08 3.3 D-02 `allowedActions`·`disabledReasons`, 11 7.1·7.2, 02 6.3). 요청 때와 같은
// 상태 머신(`transitionDocument`)을 행위마다 한 번씩 돌려, 첫 가드 실패의 `code`와 화면 문구를 만든다(08 1.9).
// DB를 모르는 순수 함수다. 입력은 D-02 로더가 한 번에 조회한다.
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import { DOCUMENT_TYPE_NAMES } from '@/lib/ui/version-labels';
import type { ErrorCode } from '@/server/errors';

import {
  type DocumentEvent,
  type DocumentGuardContext,
  type DocumentStateSnapshot,
  type GuardFailure,
  MIN_WARN_REASON_CHARS,
  transitionDocument,
} from './state-machine';

export const DOCUMENT_ACTIONS = [
  'generate',
  'revise',
  'edit',
  'revert',
  'submit',
  'reconfirm',
  'approve',
  'request_changes',
  'cancel_job',
] as const;
export type DocumentAction = (typeof DOCUMENT_ACTIONS)[number];

// 08 1.9 DisabledReason
export interface DisabledReason {
  code: string;
  message: string;
}

export interface DocumentActions {
  allowedActions: DocumentAction[];
  disabledReasons: Partial<Record<DocumentAction, DisabledReason>>;
}

export interface DocumentActionsInput {
  doc: DocumentStateSnapshot;
  ctx: DocumentGuardContext;
  archived: boolean;
  // 문서 대상 활성 작업(J-03 취소 대상). 취소 요청이 이미 들어갔으면 다시 취소할 수 없다.
  activeJob: { id: string; cancelRequested: boolean } | null;
}

// `warn` 사유 10자(G-REASON)는 버튼 조건이 아니라 승인 모달의 확인 버튼 조건이다(11 7.2 주). 승인 가능 여부는
// 조건을 채운 사유로 평가한다.
const PLACEHOLDER_WARN_REASON = '가'.repeat(MIN_WARN_REASON_CHARS);

const actionEvent = (action: Exclude<DocumentAction, 'cancel_job'>): DocumentEvent => {
  switch (action) {
    case 'generate':
      return { type: 'generate_requested', mode: 'generate' };
    case 'revise':
      return { type: 'generate_requested', mode: 'revise' };
    case 'edit':
      return { type: 'human_edit_saved', charCount: 0 };
    case 'revert':
      return { type: 'reverted', charCount: 0 };
    case 'submit':
      return { type: 'submit' };
    case 'reconfirm':
      return { type: 'reconfirm' };
    case 'approve':
      return { type: 'approve', reason: PLACEHOLDER_WARN_REASON };
    case 'request_changes':
      return { type: 'request_changes' };
  }
};

// "①②"처럼 원문자 번호만 잇는다(11 1.2). 위상 순서 = ①~⑥ 순서.
const marksOf = (types: readonly DocumentType[]): string =>
  DOCUMENT_TYPES.filter((type) => types.includes(type))
    .map((type) => DOCUMENT_TYPE_NAMES[type].split(' ')[0] ?? '')
    .join('');

// 03 FR-120 "①② 승인 후 생성할 수 있습니다"의 동사(11 5.4 권한 ③).
const DEPENDENCY_VERBS: Partial<Record<DocumentAction, string>> = {
  generate: '생성',
  revise: 'AI 수정을 요청',
  submit: '검토 요청',
  reconfirm: '재확인',
};

// 02 6.3·11 7.2 문서 "승인" 행의 이유 문구(표기 순). 그 밖의 행위·코드는 08 6.1 카탈로그 뜻을 짧게 옮긴다.
export const APPROVE_DISABLED_MESSAGES = {
  JOB_ALREADY_RUNNING: '검사 중입니다',
  EPISODE_JOB_RUNNING: '회차 생성 작업이 끝난 뒤 승인할 수 있습니다',
  COPYRIGHT_BLOCKED: '저작권 차단 — 수정 후 재검사가 필요합니다',
  DOCUMENT_DEPENDENCY_NOT_APPROVED: '앞 문서({marks})가 승인되지 않았습니다',
  DOCUMENT_BASIS_OUTDATED: '앞 문서가 바뀌었습니다. 다시 제출하세요',
} as const satisfies Partial<Record<ErrorCode, string>>;

const COMMON_MESSAGES: Partial<Record<ErrorCode, string>> = {
  PROJECT_ARCHIVED: '보관된 프로젝트입니다',
  JOB_ALREADY_RUNNING: '진행 중인 작업이 있습니다',
  DOCUMENT_INVALID_TRANSITION: '지금 상태에서는 할 수 없습니다',
  CONTENT_EMPTY: '본문이 비어 있습니다',
  RECONFIRM_NOT_ALLOWED: '총 회차 조정으로 바뀐 문서는 재확인할 수 없습니다',
  BLOCKED_CONTENT_UNCHANGED: '저작권 차단을 받은 내용과 같습니다. 걸린 부분을 수정하세요.',
  COPYRIGHT_REPORT_MISSING: '저작권 검사 결과가 없습니다. 검토 요청을 먼저 하세요',
  COPYRIGHT_BLOCKED: APPROVE_DISABLED_MESSAGES.COPYRIGHT_BLOCKED,
  DOCUMENT_BASIS_OUTDATED: APPROVE_DISABLED_MESSAGES.DOCUMENT_BASIS_OUTDATED,
  EPISODE_JOB_RUNNING: APPROVE_DISABLED_MESSAGES.EPISODE_JOB_RUNNING,
};

const FALLBACK_MESSAGE = '지금은 할 수 없습니다';

const dependencyTypes = (failure: GuardFailure): DocumentType[] => {
  const documents = failure.details?.documents;
  return Array.isArray(documents) ? (documents as DocumentType[]) : [];
};

export const disabledMessage = (action: DocumentAction, failure: GuardFailure): string => {
  if (failure.code === 'DOCUMENT_DEPENDENCY_NOT_APPROVED') {
    const marks = marksOf(dependencyTypes(failure));
    if (action === 'approve') {
      return APPROVE_DISABLED_MESSAGES.DOCUMENT_DEPENDENCY_NOT_APPROVED.replace('{marks}', marks);
    }
    return `${marks} 승인 후 ${DEPENDENCY_VERBS[action] ?? '진행'}할 수 있습니다`;
  }
  if (action === 'approve' && failure.code === 'JOB_ALREADY_RUNNING') {
    return APPROVE_DISABLED_MESSAGES.JOB_ALREADY_RUNNING;
  }
  return COMMON_MESSAGES[failure.code] ?? FALLBACK_MESSAGE;
};

// 취소(J-03)는 상태 머신 전이가 아니다. 문서 대상 활성 작업이 있고 취소 요청 전일 때만 가능하다.
const cancelFailure = (input: DocumentActionsInput): DisabledReason | null => {
  if (input.activeJob === null) {
    return { code: 'JOB_NOT_CANCELABLE', message: '진행 중인 작업이 없습니다' };
  }
  if (input.activeJob.cancelRequested) {
    return { code: 'JOB_NOT_CANCELABLE', message: '취소를 요청했습니다' };
  }
  return null;
};

// 08 1.4 가드 순서: 보관(409 PROJECT_ARCHIVED)이 G-NOJOB보다 먼저다. 그 뒤는 상태 머신 순서(02 1.3) 그대로.
export const computeDocumentActions = (input: DocumentActionsInput): DocumentActions => {
  const allowedActions: DocumentAction[] = [];
  const disabledReasons: Partial<Record<DocumentAction, DisabledReason>> = {};
  for (const action of DOCUMENT_ACTIONS) {
    let reason: DisabledReason | null;
    if (input.archived) {
      reason = { code: 'PROJECT_ARCHIVED', message: COMMON_MESSAGES.PROJECT_ARCHIVED ?? '' };
    } else if (action === 'cancel_job') {
      reason = cancelFailure(input);
    } else {
      const result = transitionDocument(input.doc, actionEvent(action), input.ctx);
      reason = result.ok
        ? null
        : { code: result.error.code, message: disabledMessage(action, result.error) };
    }
    if (reason === null) allowedActions.push(action);
    else disabledReasons[action] = reason;
  }
  return { allowedActions, disabledReasons };
};
