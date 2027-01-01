// 문서 에디터 오른쪽 패널·모달 규칙(11 5.4·7.3·7.4, 03 FR-121·122·126·130~132, 06 FR-461). React 없이 순수 함수로
// 두어 단위 테스트한다. 입력 모양은 08 3.3 D-05·D-10·D-12 응답에서 화면이 읽는 부분만 둔다(lib-pure 규칙, D-353).
import { type VersionPair, previousVersionPair } from '../diff-entry';
import { countCodePoints } from '../text';
import { DOCUMENT_TYPE_CODES, DOCUMENT_TYPE_NAMES, subjectParticle } from './version-labels';

// 08 3.3 D-05 항목
export interface DocumentVersionListItem {
  id: string;
  versionNo: number;
  source: string;
  charCount: number;
  verdict: 'pass' | 'warn' | 'block' | null;
  isApproved: boolean;
  instruction: string | null;
  createdAt: string;
}

// 08 3.3 D-12 항목
export interface DocumentApprovalListItem {
  id: string;
  decision: 'approve' | 'request_changes';
  versionNo: number | null;
  reason: string | null;
  report: { id: string; verdict: 'pass' | 'warn' | 'block' } | null;
  createdAt: string;
}

// 03 FR-121·122, 10 1.3 지시문 상한
export const INSTRUCTION_MAX = 4_000;
// 02 6.4 승인·수정 요청 사유 상한
export const REASON_MAX = 2_000;
// 02 6.3 G-REASON
export const MIN_WARN_REASON = 10;

const num = (value: number): string => value.toLocaleString('en-US');

export const counterLine = (text: string, max: number): string =>
  `${num(countCodePoints(text))}/${num(max)}`;

// 11 5.4 AI 수정 패널: `source = ai_revise` 버전을 시간순(오래된 것 위) 말풍선으로. "변경 보기" = 직전 버전 ↔ 대상.
export interface ReviseBubble {
  versionId: string;
  versionNo: number;
  instruction: string;
  createdAt: string;
  diff: VersionPair | null;
}

export const reviseBubbles = (versions: readonly DocumentVersionListItem[]): ReviseBubble[] =>
  versions
    .filter((version) => version.source === 'ai_revise')
    .toSorted((a, b) => a.versionNo - b.versionNo)
    .map((version) => ({
      versionId: version.id,
      versionNo: version.versionNo,
      instruction: version.instruction ?? '',
      createdAt: version.createdAt,
      diff: previousVersionPair(versions, version),
    }));

// 03 FR-122: 지시문은 trim 뒤 1~4,000자
export const canSendInstruction = (text: string): boolean => {
  const length = countCodePoints(text.trim());
  return length >= 1 && length <= INSTRUCTION_MAX;
};

// 11 5.4 버전 패널 배지(05 FR-370-7 중 문서 해당분: 현재·승인본)
export const versionBadges = (
  item: Pick<DocumentVersionListItem, 'id' | 'isApproved'>,
  currentVersionId: string | null,
): string[] => [
  ...(item.id === currentVersionId ? ['현재'] : []),
  ...(item.isApproved ? ['승인본'] : []),
];

// 11 5.4 행 메뉴: 현재 버전 행은 되돌리기 없음, 승인본 행은 하위 문서 영향 없음 문구(03 FR-126)
export const revertLabel = (
  item: Pick<DocumentVersionListItem, 'id' | 'isApproved'>,
  currentVersionId: string | null,
): string | null => {
  if (item.id === currentVersionId) return null;
  return item.isApproved ? '승인본으로 되돌리기(하위 문서 영향 없음)' : '이 버전으로 되돌리기';
};

// 03 FR-132 결정 라벨
export const APPROVAL_DECISION_LABELS: Record<DocumentApprovalListItem['decision'], string> = {
  approve: '승인',
  request_changes: '수정 요청',
};

// 03 FR-121 재생성 확인(버전 있는 문서 "AI 생성")
export const REGENERATE_CONFIRM_MESSAGE =
  '새 버전이 만들어지고 이 문서는 다시 저작권 검토·승인을 받아야 합니다. 승인본은 버전 이력에 남습니다.';

// 03 FR-131 수정 요청 예시 문구
export const REQUEST_CHANGES_PLACEHOLDER = '예: 주인공의 결핍을 더 구체적으로';

// 06 FR-461 경고 승인 사유 자리표시자
export const WARN_REASON_PLACEHOLDER =
  '예: 34자 일치 구간은 장르에서 흔한 관용구이며 표현을 바꿨습니다 / 실존 인물이 아닌 동명이인 가상 인물입니다';
export const WARN_REASON_SHORT_MESSAGE = '사유를 10자 이상 입력하세요';

const marks = (types: readonly string[]): string =>
  DOCUMENT_TYPE_CODES.filter((type) => types.includes(type))
    .map((type) => DOCUMENT_TYPE_NAMES[type].split(' ')[0] ?? '')
    .join('');

export interface ApprovalImpact {
  propagates: boolean;
  staleDocuments: readonly string[];
  resetEpisode: number | null;
}

// 11 7.3-1 영향 확인 단계가 필요한가(03 FR-130)
export const needsImpactConfirm = (impact: ApprovalImpact): boolean =>
  impact.propagates && (impact.staleDocuments.length > 0 || impact.resetEpisode !== null);

// 11 7.3-1 "승인하면 ③④⑤⑥이 재검토 필요 상태가 되고, 진행 중인 12화가 비트 초안으로 돌아갑니다."
export const approvalImpactMessage = (impact: ApprovalImpact): string => {
  const docs = marks(impact.staleDocuments);
  const staleClause = docs === '' ? null : `${docs}${subjectParticle(docs)} 재검토 필요 상태가 `;
  const episodeClause =
    impact.resetEpisode === null
      ? null
      : `진행 중인 ${String(impact.resetEpisode)}화가 비트 초안으로 돌아갑니다.`;
  if (staleClause !== null && episodeClause !== null) {
    return `승인하면 ${staleClause}되고, ${episodeClause}`;
  }
  if (staleClause !== null) return `승인하면 ${staleClause}됩니다.`;
  return `승인하면 ${episodeClause ?? ''}`;
};

// 11 7.3-2 판정별 모달. `block`·미검사는 모달을 열지 않는다(버튼이 서버 값으로 비활성).
export type ApproveMode = 'pass' | 'warn';

export const approveMode = (verdict: string): ApproveMode | null =>
  verdict === 'pass' || verdict === 'warn' ? verdict : null;

export const approveDialogTitle = (mode: ApproveMode, docName: string): string =>
  mode === 'warn' ? '저작권 경고 확인 후 승인' : `${docName} 승인`;

// 11 7.3-2 확인 버튼 조건. `warn`은 `countCodePoints(trim(NFC)) ≥ 10`, 둘 다 2,000자 이하(maxLength와 같은 기준).
export const reasonLength = (reason: string): number =>
  countCodePoints(reason.normalize('NFC').trim());

export const canConfirmApproval = (mode: ApproveMode, reason: string): boolean => {
  if (countCodePoints(reason) > REASON_MAX) return false;
  return mode === 'pass' || reasonLength(reason) >= MIN_WARN_REASON;
};

// 08 3.3 D-10 응답 `impact`에서 화면이 읽는 부분
export interface ApproveResultImpact {
  staleDocuments: readonly string[];
  writingGate: { open: boolean };
}

// 11 7.3-5 성공 안내. 게이트는 승인 전 닫혀 있다가 열렸을 때만 알린다.
export const approvalSuccessMessages = (
  impact: ApproveResultImpact,
  gateWasOpen: boolean,
): string[] => {
  const messages: string[] = [];
  const docs = marks(impact.staleDocuments);
  if (docs !== '') messages.push(`${docs}${subjectParticle(docs)} 재검토 필요 상태가 되었습니다`);
  if (impact.writingGate.open && !gateWasOpen) messages.push('집필 게이트가 열렸습니다');
  return messages;
};
