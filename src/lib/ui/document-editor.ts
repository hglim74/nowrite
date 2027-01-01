// 문서 에디터 표시 규칙(11 5.4·7.1·7.2·8.4·9.6, 03 FR-124·152, D-161). React 없이 순수 함수로 두어 단위 테스트한다.
// 버튼 활성은 서버 D-02 `allowedActions`·`disabledReasons`가 기준이고, 서버가 모르는 클라이언트 조건만 앞에 덧붙인다.
// 입력 모양은 08 3.3 D-02 응답에서 에디터가 읽는 부분만 둔다(lib-pure 규칙, D-353).
import { z } from 'zod';

import { countCodePoints, charCount, normalizeNewlines } from '../text';
import type { BoardDocument } from './board';
import type { DocumentStatus } from './labels';

// 08 3.3 D-02 `allowedActions` 값(서버 `DOCUMENT_ACTIONS`와 같은 순서)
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

export interface EditorStructureWarning {
  code: string;
  section: string;
  message: string;
}

export interface EditorVersion {
  id: string;
  versionNo: number;
  content: string;
  contentHash: string;
  charCount: number;
  source: string;
  createdAt: string;
}

export interface EditorReportSummary {
  id: string;
  verdict: 'pass' | 'warn' | 'block';
  versionId: string;
  versionNo: number;
  checkCompletedAt: string;
}

// 08 3.3 D-02 `document`(보드 요약 + 에디터 필드)
export interface EditorDocument extends BoardDocument {
  currentVersion: EditorVersion | null;
  basisFresh: boolean;
  structureWarnings: EditorStructureWarning[];
  latestReport: EditorReportSummary | null;
  approvalImpact: { propagates: boolean; staleDocuments: string[]; resetEpisode: number | null };
  allowedActions: DocumentAction[];
  disabledReasons: Partial<Record<DocumentAction, DisabledReason>>;
}

// 툴바 버튼. "저장"은 서버 행위 `edit`(TD-05)로 평가한다.
export type ToolbarButton = Exclude<DocumentAction, 'edit' | 'revert'> | 'save';

export const TOOLBAR_BUTTON_LABELS: Record<ToolbarButton, string> = {
  save: '저장',
  generate: 'AI 생성',
  revise: 'AI 수정 요청',
  submit: '검토 요청',
  reconfirm: '내용 유지하고 재확인',
  request_changes: '수정 요청',
  approve: '승인',
  cancel_job: '취소',
};

const serverActionOf = (button: ToolbarButton): DocumentAction =>
  button === 'save' ? 'edit' : button;

// 03 FR-152 상태별 버튼 표의 "보이는" 버튼(11 7.1-3). 활성 여부는 `toolbarButtonState`가 정한다.
// 보관 프로젝트는 행위 버튼을 모두 숨긴다(11 7.1-2, 03 FR-108).
export const visibleToolbarButtons = (
  doc: Pick<EditorDocument, 'status' | 'currentVersionNo' | 'stale' | 'activeJob'>,
  archived: boolean,
): ToolbarButton[] => {
  if (archived) return [];
  const hasVersion = doc.currentVersionNo !== null;
  const buttons: ToolbarButton[] = ['save', 'generate'];
  if (hasVersion) buttons.push('revise');
  if (doc.status === 'draft' && hasVersion) buttons.push('submit');
  // AC-152-3: `plan_revision` 사유 stale은 재확인 버튼을 두지 않는다.
  if (doc.status === 'stale' && doc.stale?.reconfirmAllowed === true) buttons.push('reconfirm');
  if (doc.status === 'in_review') buttons.push('request_changes');
  // AC-152-1: `blocked` 문서의 승인 버튼은 보이되 비활성.
  if (doc.status === 'in_review' || doc.status === 'blocked') buttons.push('approve');
  if (doc.activeJob !== null) buttons.push('cancel_job');
  return buttons;
};

// 11 7.1-2 클라이언트 전용 비활성 조건(서버 이유보다 앞선다)
export interface EditorClientState {
  // 같은 대상에 버튼 요청이 진행 중(중복 요청 방지)
  pending: boolean;
  // 저장하지 않은 변경이 있음(D-161)
  dirty: boolean;
  // 원문이 200,000코드포인트를 넘음(11 8.4)
  overLimit: boolean;
  // 저장하지 않은 변경이 있는 채로 다른 곳에서 새 버전이 저장됨(11 9.6)
  remoteNewer: boolean;
  // SSE `entity.updated`를 받고 재조회가 끝나지 않음(최대 2초)
  refetchPending: boolean;
}

export const CLIENT_DISABLED_MESSAGES = {
  PENDING: '요청을 처리하고 있습니다',
  DIRTY: '저장하지 않은 변경이 있습니다. 먼저 저장하세요',
  REFETCH_PENDING: '최신 상태를 불러오는 중입니다',
  OVER_LIMIT: '200,000자를 넘어 저장할 수 없습니다',
  REMOTE_NEWER: '최신 버전을 확인한 뒤 저장하세요',
  NO_CHANGES: '바뀐 내용이 없습니다',
} as const;

// D-161: 저장된 버전과 다른 화면 내용으로 전이하지 않도록 막는 버튼(11 7.1-2 목록 중 문서 에디터 해당분)
const DIRTY_BLOCKED = new Set<ToolbarButton>(['submit', 'reconfirm', 'approve']);

export interface ToolbarButtonState {
  enabled: boolean;
  reason: string | null;
}

export const toolbarButtonState = (
  button: ToolbarButton,
  doc: Pick<EditorDocument, 'allowedActions' | 'disabledReasons'>,
  client: EditorClientState,
): ToolbarButtonState => {
  const off = (reason: string): ToolbarButtonState => ({ enabled: false, reason });
  if (client.pending) return off(CLIENT_DISABLED_MESSAGES.PENDING);
  if (DIRTY_BLOCKED.has(button) && client.dirty) return off(CLIENT_DISABLED_MESSAGES.DIRTY);
  if (button === 'approve' && client.refetchPending) {
    return off(CLIENT_DISABLED_MESSAGES.REFETCH_PENDING);
  }
  if (button === 'save') {
    if (client.overLimit) return off(CLIENT_DISABLED_MESSAGES.OVER_LIMIT);
    if (client.remoteNewer) return off(CLIENT_DISABLED_MESSAGES.REMOTE_NEWER);
  }
  const action = serverActionOf(button);
  if (!doc.allowedActions.includes(action)) {
    return off(doc.disabledReasons[action]?.message ?? '지금은 할 수 없습니다');
  }
  if (button === 'save' && !client.dirty) return off(CLIENT_DISABLED_MESSAGES.NO_CHANGES);
  return { enabled: true, reason: null };
};

// 버전 패널 "되돌리기"(D-07, TD-05). 보관이면 숨김(null, 11 5.4 권한 ①). 되돌리면 화면 편집이 새 버전으로 덮이므로
// 저장 안 한 변경이 있으면 전이 버튼처럼 막는다(D-734).
export const revertButtonState = (
  doc: Pick<EditorDocument, 'allowedActions' | 'disabledReasons'>,
  client: Pick<EditorClientState, 'pending' | 'dirty'>,
  archived: boolean,
): ToolbarButtonState | null => {
  if (archived) return null;
  if (client.pending) return { enabled: false, reason: CLIENT_DISABLED_MESSAGES.PENDING };
  if (client.dirty) return { enabled: false, reason: CLIENT_DISABLED_MESSAGES.DIRTY };
  if (!doc.allowedActions.includes('revert')) {
    return {
      enabled: false,
      reason: doc.disabledReasons.revert?.message ?? '지금은 할 수 없습니다',
    };
  }
  return { enabled: true, reason: null };
};

// 11 5.4 권한 ①②: 보관이거나 서버가 편집(`edit`)을 막으면 편집 영역을 읽기 전용으로 둔다.
export const isEditorReadOnly = (
  doc: Pick<EditorDocument, 'allowedActions'>,
  archived: boolean,
): boolean => archived || !doc.allowedActions.includes('edit');

// 저장 안 한 변경: 줄바꿈 정규화 뒤 저장된 버전 원문과 다르다(03 FR-124 변경 없는 저장과 같은 기준).
export const isDirty = (content: string, saved: string): boolean =>
  normalizeNewlines(content) !== normalizeNewlines(saved);

// 03 FR-124: 이 상태의 문서는 첫 편집 저장 전에 확인 모달을 띄운다(문서를 연 동안 1회).
const FIRST_EDIT_CONFIRM_STATUSES = new Set<DocumentStatus>([
  'approved',
  'in_review',
  'blocked',
  'stale',
]);

export const needsFirstEditConfirm = (status: DocumentStatus, confirmedOnce: boolean): boolean =>
  !confirmedOnce && FIRST_EDIT_CONFIRM_STATUSES.has(status);

export const FIRST_EDIT_CONFIRM_MESSAGE =
  '저장하면 이 문서는 초안이 되어 다시 검토 요청·승인이 필요합니다. 승인 전까지 집필 게이트가 닫힙니다.';

// 11 8.4 문서 에디터 글자 수
export const DOCUMENT_CONTENT_MAX = 200_000;
export const DOCUMENT_CONTENT_WARN = 180_000;

export type LengthLevel = 'normal' | 'warn' | 'over';

export interface LengthStatus {
  chars: number;
  codePoints: number;
  level: LengthLevel;
}

export const lengthStatus = (content: string): LengthStatus => {
  const codePoints = countCodePoints(content);
  const level: LengthLevel =
    codePoints > DOCUMENT_CONTENT_MAX
      ? 'over'
      : codePoints > DOCUMENT_CONTENT_WARN
        ? 'warn'
        : 'normal';
  return { chars: charCount(content), codePoints, level };
};

const num = (value: number): string => value.toLocaleString('en-US');

export const formatLengthLine = ({ chars, codePoints }: LengthStatus): string =>
  `${num(chars)}자(공백 포함·줄바꿈 제외) · 원문 ${num(codePoints)}/${num(DOCUMENT_CONTENT_MAX)}`;

// 11 5.4 `SectionOutline`: H2 목차와 섹션별 구조 경고. `line`은 1부터 센다(CodeMirror 줄 번호).
export interface OutlineSection {
  title: string;
  line: number;
  warnings: EditorStructureWarning[];
}

export const outlineSections = (
  content: string,
  warnings: readonly EditorStructureWarning[],
): OutlineSection[] => {
  const sections: OutlineSection[] = [];
  let inFence = false;
  normalizeNewlines(content)
    .split('\n')
    .forEach((text, index) => {
      if (/^\s{0,3}(```|~~~)/.test(text)) inFence = !inFence;
      if (inFence) return;
      const match = /^ {0,3}## +(.+?)\s*#*\s*$/.exec(text);
      if (match?.[1] === undefined) return;
      const title = match[1];
      sections.push({
        title,
        line: index + 1,
        warnings: warnings.filter((warning) => warning.section === title),
      });
    });
  return sections;
};

// 본문에 없는 섹션을 가리키는 경고(`section_missing` 등)는 목차 아래 따로 보인다.
export const unplacedWarnings = (
  sections: readonly OutlineSection[],
  warnings: readonly EditorStructureWarning[],
): EditorStructureWarning[] =>
  warnings.filter((warning) => !sections.some((section) => section.title === warning.section));

// 11 9.6 임시 저장(localStorage)
export const DRAFT_SAVE_INTERVAL_MS = 5_000;
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const documentDraftKey = (projectId: string, docType: string): string =>
  `nowrite:draft:doc:${projectId}:${docType}`;

// 9.6 값에 `baseVersionNo`를 더해 "v3 기준 임시본" 문구를 버전 목록 조회 없이 만든다.
const draftSchema = z.object({
  baseVersionId: z.string().nullable(),
  baseVersionNo: z.number().int().nullable().optional(),
  content: z.string(),
  savedAt: z.string(),
});
export type DocumentDraft = z.infer<typeof draftSchema>;

// 깨진 값·7일 지난 임시본은 없는 것으로 본다.
export const parseDraft = (raw: string | null, now: number): DocumentDraft | null => {
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = draftSchema.safeParse(value);
  if (!parsed.success) return null;
  const savedAt = Date.parse(parsed.data.savedAt);
  if (Number.isNaN(savedAt) || now - savedAt > DRAFT_MAX_AGE_MS) return null;
  return parsed.data;
};

// 복원 질문에 띄울 임시본: 저장된 내용과 같으면 묻지 않는다.
export const restorableDraft = (
  draft: DocumentDraft | null,
  savedContent: string,
): DocumentDraft | null => (draft !== null && isDirty(draft.content, savedContent) ? draft : null);

const hhmm = (iso: string): string => {
  const date = new Date(Date.parse(iso) + 9 * 60 * 60 * 1000);
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
};

// 11 9.6 복원 질문. 기준 버전이 현재와 다르면 "v3 기준 임시본입니다(현재 v5)"를 덧붙인다.
export const draftRestoreMessage = (
  draft: DocumentDraft,
  current: { id: string; versionNo: number } | null,
): string => {
  const head = `저장하지 않은 편집 내용이 있습니다(${hhmm(draft.savedAt)} 임시 저장). 복원할까요?`;
  if (draft.baseVersionId === (current?.id ?? null)) return head;
  const baseNo = draft.baseVersionNo ?? null;
  const base = baseNo === null ? '버전 없음' : `v${String(baseNo)}`;
  const now = current === null ? '버전 없음' : `현재 v${String(current.versionNo)}`;
  return `${head} ${base} 기준 임시본입니다(${now})`;
};
