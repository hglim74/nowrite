// 문서 이름(11 6.8)·버전 출처 라벨(11 6.6)·diff 머리글(05 FR-372). lib-pure 규칙 때문에 코드 목록을 여기 둔다.
// T-213 테스트가 pgEnum 값과 이 목록이 같은지 확인한다.

export const DOCUMENT_TYPE_CODES = [
  'project_brief',
  'worldbuilding',
  'characters',
  'arc_structure',
  'episode_outline',
  'style_guide',
] as const;
export type DocumentTypeCode = (typeof DOCUMENT_TYPE_CODES)[number];

export const DOCUMENT_TYPE_NAMES: Record<DocumentTypeCode, string> = {
  project_brief: '① 작품 기획서',
  worldbuilding: '② 세계관 설정',
  characters: '③ 인물 설정',
  arc_structure: '④ 전체 구성',
  episode_outline: '⑤ 회차별 아웃라인',
  style_guide: '⑥ 문체 가이드',
};

// 03 FR-141 문구의 문서 표기 "②(세계관 설정)"
export const documentQuotedName = (docType: DocumentTypeCode): string => {
  const [mark, ...rest] = DOCUMENT_TYPE_NAMES[docType].split(' ');
  return `${mark ?? ''}(${rest.join(' ')})`;
};

// 받침 있으면 "이", 없으면 "가"(한글 음절 밖은 "이")
export const subjectParticle = (word: string): string => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11_171) return '이';
  return code % 28 === 0 ? '가' : '이';
};

// 03 FR-141 `upstream_changed` 안내 "②(세계관 설정)이 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다."
export const staleSourceMessage = (docType: string): string => {
  if (!isDocumentTypeCode(docType))
    return '상위 문서가 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다.';
  const name = DOCUMENT_TYPE_NAMES[docType];
  return `${documentQuotedName(docType)}${subjectParticle(name)} 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다.`;
};

export const isDocumentTypeCode = (value: string): value is DocumentTypeCode =>
  Object.hasOwn(DOCUMENT_TYPE_NAMES, value);

// 11 6.6 문서·본문·비트 출처 라벨. `revert`는 원본 번호를 알 때만 "(v{n})"을 붙인다.
const VERSION_SOURCE_LABELS: Record<string, string> = {
  ai_generate: 'AI 생성',
  ai_revise: 'AI 수정',
  ai_regenerate_full: 'AI 전체 재생성',
  ai_regenerate_beat: 'AI 비트 재생성',
  human_edit: '직접 편집',
  revert: '되돌리기',
};

export const versionSourceLabel = (
  source: string,
  extra: { revertedFromVersionNo?: number | null; beatIndex?: number | null } = {},
): string => {
  if (source === 'revert' && extra.revertedFromVersionNo != null) {
    return `되돌리기(v${String(extra.revertedFromVersionNo)})`;
  }
  if (source === 'ai_regenerate_beat' && extra.beatIndex != null) {
    return `AI 비트 ${String(extra.beatIndex)} 재생성`;
  }
  return Object.hasOwn(VERSION_SOURCE_LABELS, source)
    ? (VERSION_SOURCE_LABELS[source] ?? '알 수 없음')
    : '알 수 없음';
};

// 11 1.x 시각 표시: API UTC ISO → KST "2026-12-20 14:03"(01 7.x `Asia/Seoul`)
const KST_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export const formatKstDateTime = (iso: string): string => {
  const parts = Object.fromEntries(
    KST_FORMAT.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
  const part = (type: string) => parts[type] ?? '';
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}`;
};

export interface VersionHeaderInput {
  versionNo: number;
  source: string;
  createdAt: string;
  charCount: number;
  revertedFromVersionNo?: number | null;
}

// 05 FR-372 머리글 "v2 · AI 생성 · 2026-12-20 14:03 · 5,812자"
export const formatVersionHeader = (version: VersionHeaderInput): string =>
  [
    `v${String(version.versionNo)}`,
    versionSourceLabel(version.source, { revertedFromVersionNo: version.revertedFromVersionNo }),
    formatKstDateTime(version.createdAt),
    `${version.charCount.toLocaleString('en-US')}자`,
  ].join(' · ');
