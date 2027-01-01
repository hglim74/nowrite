// diff 진입점의 좌우 버전(05 FR-373 표). 화면은 `?compare=<leftVersionId>,<rightVersionId>`로 diff를 연다(11 2.x).
// 순서는 표 그대로 넘기고, 표시 방향은 VersionDiff가 versionNo로 다시 정한다(05 FR-371).

export interface VersionPair {
  leftVersionId: string;
  rightVersionId: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const formatCompareParam = ({ leftVersionId, rightVersionId }: VersionPair): string =>
  `${leftVersionId},${rightVersionId}`;

// 잘못된 형식이면 null. 같은 ID 두 개는 그대로 돌려주고 화면이 "바뀐 내용이 없습니다"를 보여 준다(11 8.3).
export const parseCompareParam = (value: string | null | undefined): VersionPair | null => {
  if (value == null) return null;
  const parts = value.split(',');
  if (parts.length !== 2) return null;
  const [left, right] = parts.map((part) => part.trim().toLowerCase()) as [string, string];
  if (!UUID_RE.test(left) || !UUID_RE.test(right)) return null;
  return { leftVersionId: left, rightVersionId: right };
};

// 11 2.x S3 문서 에디터 경로 + diff 검색 파라미터
export const documentDiffHref = (projectId: string, docType: string, pair: VersionPair): string =>
  `/projects/${projectId}/documents/${docType}?compare=${encodeURIComponent(formatCompareParam(pair))}`;

// 문서 버전 탭 "비교"·회차 본문 버전 탭 "비교": 사용자 선택 두 개. 같은 버전이면 비교 버튼 비활성(05 FR-371).
export const SAME_VERSION_REASON = '서로 다른 두 버전을 선택하세요';

export const selectedVersionsPair = (selected: readonly string[]): VersionPair | null => {
  if (selected.length !== 2) return null;
  const [left, right] = selected as [string, string];
  return left === right ? null : { leftVersionId: left, rightVersionId: right };
};

interface VersionRef {
  id: string;
  versionNo: number;
}

// AI 수정 말풍선 "변경 보기"·회차 비트 "이전 비트와 비교": 직전 버전(versionNo − 1) ↔ 대상 버전.
// 직전 버전이 목록에 없으면(v1) null
export const previousVersionPair = (
  versions: readonly VersionRef[],
  target: VersionRef,
): VersionPair | null => {
  const previous = versions.find((version) => version.versionNo === target.versionNo - 1);
  return previous === undefined ? null : { leftVersionId: previous.id, rightVersionId: target.id };
};

// 문서 "승인본과 비교": 현재 버전 ≠ 승인본일 때만 승인본 ↔ 현재 버전
export const approvedComparePair = (doc: {
  currentVersionId: string | null;
  approvedVersionId: string | null;
}): VersionPair | null =>
  doc.currentVersionId === null ||
  doc.approvedVersionId === null ||
  doc.currentVersionId === doc.approvedVersionId
    ? null
    : { leftVersionId: doc.approvedVersionId, rightVersionId: doc.currentVersionId };

export interface StaleDiffInput {
  staleReason: string | null;
  staleSourceDocumentType: string | null;
  // 이 문서 basis(07 documents.basis). 문서 의존이면 { docType: versionId }
  basis: unknown;
}

export interface StaleDiffTarget extends VersionPair {
  docType: string;
}

const basisVersionOf = (basis: unknown, docType: string): string | null => {
  if (typeof basis !== 'object' || basis === null || !Object.hasOwn(basis, docType)) return null;
  const value = (basis as Record<string, unknown>)[docType];
  return typeof value === 'string' ? value : null;
};

// stale "무엇이 바뀌었나"(`upstream_changed`, 03 FR-141): stale_source 문서의 (이 문서 basis에 기록된 버전)
// ↔ (stale_source 문서의 현재 승인 버전). 다른 stale 사유이거나 basis에 기록이 없으면 null
export const staleDiffTarget = (
  doc: StaleDiffInput,
  sourceApprovedVersionId: string | null,
): StaleDiffTarget | null => {
  if (doc.staleReason !== 'upstream_changed' || doc.staleSourceDocumentType === null) return null;
  const basisVersionId = basisVersionOf(doc.basis, doc.staleSourceDocumentType);
  if (basisVersionId === null || sourceApprovedVersionId === null) return null;
  return {
    docType: doc.staleSourceDocumentType,
    leftVersionId: basisVersionId,
    rightVersionId: sourceApprovedVersionId,
  };
};
