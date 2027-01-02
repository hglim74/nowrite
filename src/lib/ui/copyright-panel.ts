// 저작권 검토 패널 표시 규칙(06 FR-472·FR-491·FR-492, 11 5.4·6.3·6.5·7.3·7.5·8.2). React 없이 순수 함수로 두어
// 단위 테스트한다. 입력 모양은 08 3.6 C-01·C-02 응답에서 패널이 읽는 부분만 둔다(lib-pure 규칙, D-353).
import { codePointToUtf16 } from '../text';
import type { DocumentTypeCode } from './version-labels';

export type CopyrightVerdict = 'pass' | 'warn' | 'block';

// 06 FR-470 순서 고정(11 6.5)
export const COPYRIGHT_ITEM_CODES = [
  'input_filter',
  'proper_noun',
  'plot_similarity',
  'text_similarity',
  'quotation',
  'trademark_person',
] as const;
export type CopyrightItemCode = (typeof COPYRIGHT_ITEM_CODES)[number];

export const COPYRIGHT_ITEM_LABELS: Record<CopyrightItemCode, string> = {
  input_filter: '입력 필터',
  proper_noun: '고유명사 충돌',
  plot_similarity: '설정·플롯 유사도',
  text_similarity: '텍스트 유사도',
  quotation: '인용',
  trademark_person: '상표·실존 인물',
};

export const itemLabel = (code: string): string =>
  Object.hasOwn(COPYRIGHT_ITEM_LABELS, code)
    ? COPYRIGHT_ITEM_LABELS[code as CopyrightItemCode]
    : '기타';

// 08 3.6 CopyrightFinding(06 FR-470)
export interface PanelFinding {
  id: string;
  itemCode: string;
  ordinal: number;
  verdict: CopyrightVerdict;
  spanStart: number | null;
  spanEnd: number | null;
  section: string | null;
  excerpt: string | null;
  unlocated: boolean;
  evidence: string;
  comparison: {
    sourceType: 'web' | 'llm_knowledge' | 'self_corpus' | 'lexicon';
    title: string;
    creator?: string;
    url?: string;
    sourceRef?: { projectId: string; versionId: string };
  } | null;
}

export interface PanelReportItem {
  itemCode: string;
  applicable: boolean;
  verdict: CopyrightVerdict | null;
}

// 08 3.6 C-02 응답에서 패널이 읽는 부분
export interface PanelReportDetail {
  report: {
    id: string;
    verdict: CopyrightVerdict;
    items: PanelReportItem[];
    versionNo: number;
    documentVersionId: string | null;
    episodeVersionId: string | null;
    checkCompletedAt: string;
    externalPlagiarism: { status: string; provider: string };
  };
  findings: PanelFinding[];
  disclaimer: { version: string; text: string };
}

// 08 3.6 C-01 항목에서 패널이 읽는 부분
export interface PanelReportListItem {
  id: string;
  verdict: CopyrightVerdict;
  versionId: string;
  versionNo: number;
  checkCompletedAt: string;
  findingCount: { block: number; warn: number; note: number };
}

export const reportVersionIdOf = (detail: PanelReportDetail): string | null =>
  detail.report.documentVersionId ?? detail.report.episodeVersionId;

// 항목 행(06 FR-472): 비적용은 회색 "해당 없음". 판정 아이콘 키는 DERIVED_VERDICT_LABELS와 같다.
export interface PanelItemRow {
  itemCode: string;
  label: string;
  applicable: boolean;
  verdict: CopyrightVerdict | null;
  findings: PanelFinding[];
}

const VERDICT_RANK: Record<CopyrightVerdict, number> = { block: 0, warn: 1, pass: 2 };

// 카드 순서: 판정(block → warn → note) → 시작 위치(위치 없음은 뒤) → ordinal(06 FR-472)
export const sortFindings = (findings: readonly PanelFinding[]): PanelFinding[] =>
  [...findings].sort(
    (a, b) =>
      VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] ||
      (a.spanStart ?? Number.MAX_SAFE_INTEGER) - (b.spanStart ?? Number.MAX_SAFE_INTEGER) ||
      a.ordinal - b.ordinal,
  );

export const itemRows = (detail: PanelReportDetail): PanelItemRow[] =>
  detail.report.items.map((item) => ({
    itemCode: item.itemCode,
    label: itemLabel(item.itemCode),
    applicable: item.applicable,
    verdict: item.applicable ? item.verdict : null,
    findings: sortFindings(detail.findings.filter((f) => f.itemCode === item.itemCode)),
  }));

export const NOT_APPLICABLE_LABEL = '해당 없음';
export const UNLOCATED_LABEL = '본문 위치를 찾지 못함';
export const EDITING_HIGHLIGHT_NOTICE = '편집 중에는 강조를 표시하지 않습니다';
export const NOT_CHECKED_HINT = '검토 요청을 하면 저작권 검사를 시작합니다';
export const EXTERNAL_NOT_CHECKED = '외부 표절 검사 미실시(2단계 예정)';

export const FINDING_VERDICT_LABELS: Record<CopyrightVerdict, string> = {
  block: '차단',
  warn: '경고',
  pass: '참고',
};

// 06 FR-492: 외부 표절 검사는 판정에 영향이 없고 미실시면 안내만 한다.
export const externalPlagiarismLine = (external: { status: string }): string | null =>
  external.status === 'not_checked' ? EXTERNAL_NOT_CHECKED : null;

// 근거 문장 안의 규칙 ID(예 "R-TX-1"). 없으면 null.
export const ruleIdOf = (evidence: string): string | null =>
  /\bR-[A-Z]+-\d+\b/.exec(evidence)?.[0] ?? null;

// 비교 대상 줄(06 FR-472): 제목·작가·URL 링크 또는 자체 프로젝트 링크
export interface ComparisonView {
  text: string;
  href: string | null;
  external: boolean;
}

export const comparisonView = (comparison: PanelFinding['comparison']): ComparisonView | null => {
  if (comparison === null) return null;
  if (comparison.sourceType === 'self_corpus') {
    return {
      text: `자체 프로젝트 ‘${comparison.title}’`,
      href:
        comparison.sourceRef === undefined ? null : `/projects/${comparison.sourceRef.projectId}`,
      external: false,
    };
  }
  const creator = comparison.creator === undefined ? '' : ` · ${comparison.creator}`;
  const url = comparison.url;
  const safeUrl = url !== undefined && /^https?:\/\//i.test(url) ? url : null;
  return { text: `${comparison.title}${creator}`, href: safeUrl, external: safeUrl !== null };
};

// 06 FR-472 이전 검사: 현재 버전이 아닌 보고서는 "이전 버전 v{n} 기준"
export const reportScopeLabel = (
  reportVersionId: string | null,
  reportVersionNo: number,
  currentVersionId: string | null,
): string | null =>
  reportVersionId !== null && reportVersionId === currentVersionId
    ? null
    : `이전 버전 v${String(reportVersionNo)} 기준`;

// 11 8.2 강조 조건: 검사한 버전 = 현재 화면 버전이고 편집하지 않은 상태
export const canHighlight = (
  reportVersionId: string | null,
  currentVersionId: string | null,
  dirty: boolean,
): boolean => !dirty && reportVersionId !== null && reportVersionId === currentVersionId;

// 본문 강조 범위(UTF-16). block 빨강·warn 노랑, note·위치 없음은 강조하지 않는다(06 FR-472, 11 8.2).
export interface HighlightRange {
  findingId: string;
  verdict: 'block' | 'warn';
  from: number;
  to: number;
}

export const HIGHLIGHT_CLASS: Record<HighlightRange['verdict'], string> = {
  block: 'bg-red-200',
  warn: 'bg-amber-200',
};

export const highlightRanges = (
  findings: readonly PanelFinding[],
  text: string,
): HighlightRange[] =>
  findings.flatMap((finding) => {
    if (finding.verdict === 'pass' || finding.spanStart === null || finding.spanEnd === null) {
      return [];
    }
    const from = codePointToUtf16(text, finding.spanStart);
    const to = codePointToUtf16(text, finding.spanEnd);
    return to > from ? [{ findingId: finding.id, verdict: finding.verdict, from, to }] : [];
  });

// 11 7.5 [걸린 부분 보기]: 첫 block finding(카드 순서 기준)
export const firstBlockFinding = (findings: readonly PanelFinding[]): PanelFinding | null =>
  sortFindings(findings).find((finding) => finding.verdict === 'block') ?? null;

// 차단 배너 문구(03 FR-128 "저작권 검토" 영역, 11 7.5)
export const BLOCKED_BANNER_MESSAGE =
  '저작권 차단 — 걸린 부분을 수정하거나 AI로 다시 생성한 뒤 재검사하세요';

// 11 7.3 경고 승인 모달: 항목 라벨별 warn 수와 첫 3건 요약 1줄
export interface WarnSummary {
  label: string;
  count: number;
  lines: string[];
}

const EXCERPT_SUMMARY_MAX = 40;

const clip = (value: string, max: number): string => {
  const points = Array.from(value);
  return points.length <= max ? value : `${points.slice(0, max).join('')}…`;
};

export const warnSummaries = (findings: readonly PanelFinding[]): WarnSummary[] =>
  COPYRIGHT_ITEM_CODES.flatMap((code) => {
    const warns = sortFindings(findings).filter(
      (finding) => finding.itemCode === code && finding.verdict === 'warn',
    );
    if (warns.length === 0) return [];
    return [
      {
        label: COPYRIGHT_ITEM_LABELS[code],
        count: warns.length,
        lines: warns.slice(0, 3).map((finding) => {
          const excerpt =
            finding.excerpt === null ? '' : `‘${clip(finding.excerpt, EXCERPT_SUMMARY_MAX)}’ — `;
          return `${COPYRIGHT_ITEM_LABELS[code]}: ${excerpt}${finding.evidence}`;
        }),
      },
    ];
  });

// "보고서 전체 보기"(새 탭, 11 S7-D 보고서 상세, D-150). 화면은 T-601이 만든다(D-746).
export const reportHref = (projectId: string, reportId: string): string =>
  `/projects/${projectId}/reviews/${reportId}`;

// C-01 이전 보고서 필터(11 5.4 `targetType=document&docTypes={docType}`)
export const documentReportsQuery = (docType: DocumentTypeCode): string =>
  `targetType=document&docTypes=${docType}`;

// 11 7.5: 422 BLOCKED_CONTENT_UNCHANGED 응답 시 배너 아래 문구(03 FR-127·04 FR-244)
export const BLOCKED_CONTENT_UNCHANGED_MESSAGE =
  '저작권 차단을 받은 내용과 같습니다. 걸린 부분을 수정하세요.';
