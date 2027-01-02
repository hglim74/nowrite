// 입력 필터 경고 UX 문구·구간 규칙(06 FR-412, 11 5.2·5.3·2.4 순위 9). React 없이 순수 함수로 두어 단위 테스트한다.
// 입력 모양은 08 3.3 P-07·P-08 응답과 3.2 `Project.inputFilter`에서 화면이 읽는 부분만 둔다(lib-pure 규칙, D-353).

// 06 FR-410 발견 종류
export type InputFilterKind =
  'real_author' | 'existing_work' | 'existing_character' | 'real_person' | 'imitation_request';

// P-07·P-08 응답 발견 사항. 구간은 trim한 입력의 NFC 코드포인트 반열린 구간이다(D-737).
export interface InputFilterPreviewFinding {
  start: number;
  end: number;
  kind: InputFilterKind;
  name: string;
  patternId?: string;
}

// 08 3.3: 미리보기 요청 상한 4,000자. 넘는 입력은 요청하지 않는다(경고 줄 없음).
export const INPUT_FILTER_PREVIEW_MAX_CHARS = 4000;
// 11 5.2: 제목·메모 등 글자 입력은 입력 정지 500ms 뒤 호출한다. 칩은 추가 즉시 호출한다.
export const INPUT_FILTER_DEBOUNCE_MS = 500;

export const INPUT_FILTER_KIND_LABELS: Readonly<Record<InputFilterKind, string>> = {
  real_author: '실존 작가',
  existing_work: '기존 작품명',
  existing_character: '기존 캐릭터명',
  real_person: '실존 인물',
  imitation_request: '모방 요청 표현',
};

// 프로젝트 입력 필드 라벨(03 FR-101 화면 라벨)
export const INPUT_FILTER_FIELD_LABELS: Readonly<Record<string, string>> = {
  title: '제목',
  keywords: '키워드',
  forbiddenElements: '금지 요소',
  ideaMemo: '기획 메모',
};

// 받침 없음·ㄹ 받침이면 "로", 그 밖의 받침이면 "으로"
const instrumentalParticle = (word: string): string => {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11_171) return '으로';
  const coda = code % 28;
  return coda === 0 || coda === 8 ? '로' : '으로';
};

// 06 FR-412 인라인 경고 문구
export const inputFilterHintMessage = (
  finding: Pick<InputFilterPreviewFinding, 'kind' | 'name'>,
) => {
  const label = INPUT_FILTER_KIND_LABELS[finding.kind];
  return `‘${finding.name}’은(는) ${label}${instrumentalParticle(label)} 보입니다. 특정 작품·인물을 모방하라는 지시는 생성에 반영되지 않으며, 결과물은 저작권 검사를 거칩니다.`;
};

// 06 FR-412 전송 확인 모달
export const INPUT_FILTER_CONFIRM_TITLE = '기존 작품·인물 언급 확인';
export const INPUT_FILTER_CONFIRM_CANCEL = '수정하기';
export const INPUT_FILTER_CONFIRM_ACTION = '그대로 보내기';
export const inputFilterConfirmMessage = (count: number): string =>
  `입력에 기존 작품·인물 언급이 ${String(count)}건 있습니다. 그대로 보내면 이 내용은 생성 기록과 저작권 검토 보고서에 경고로 남고, 승인할 때 사유를 입력해야 할 수 있습니다.`;

// 미리보기 요청 대상 텍스트(trim). 비었거나 상한을 넘으면 null(요청하지 않음).
export const previewRequestText = (text: string): string | null => {
  const trimmed = text.trim();
  if (trimmed === '' || Array.from(trimmed).length > INPUT_FILTER_PREVIEW_MAX_CHARS) return null;
  return trimmed;
};

export interface MarkedSegment {
  text: string;
  marked: boolean;
}

// 물결 밑줄을 그을 구간으로 자른다. 구간은 서버와 같은 기준(trim + NFC 코드포인트)이고, 겹치는 구간은 합친다.
export const markedSegments = (
  text: string,
  findings: readonly Pick<InputFilterPreviewFinding, 'start' | 'end'>[],
): MarkedSegment[] => {
  const chars = Array.from(text.trim().normalize('NFC'));
  const marks = Array.from({ length: chars.length }, () => false);
  for (const { start, end } of findings) {
    for (let i = Math.max(0, start); i < Math.min(end, chars.length); i += 1) marks[i] = true;
  }
  const segments: MarkedSegment[] = [];
  chars.forEach((char, i) => {
    const marked = marks[i] === true;
    const last = segments.at(-1);
    if (last?.marked === marked) last.text += char;
    else segments.push({ text: char, marked });
  });
  return segments;
};

// 11 2.4 순위 9 조건: 최신 `project_input` 보고서가 warn ∧ 숨기지 않음
export interface BannerInputFilter {
  verdict: 'pass' | 'warn' | null;
  findingCount: number;
  reportId: string | null;
  dismissed: boolean;
  firstFinding: { name: string; field: string | null } | null;
}

export const showsInputFilterBanner = (inputFilter: BannerInputFilter): boolean =>
  inputFilter.verdict === 'warn' && !inputFilter.dismissed;

// 06 FR-412 보드 배너 문구. 1건이면 "외 0건"을 붙이지 않고, 필드가 없으면 괄호를 생략한다.
export const inputFilterBannerText = (inputFilter: BannerInputFilter): string => {
  const n = inputFilter.findingCount;
  const first = inputFilter.firstFinding;
  let detail = '';
  if (first !== null) {
    const fieldLabel = first.field === null ? undefined : INPUT_FILTER_FIELD_LABELS[first.field];
    const rest = n > 1 ? ` 외 ${String(n - 1)}건` : '';
    detail = `: ‘${first.name}’${fieldLabel === undefined ? '' : `(${fieldLabel})`}${rest}`;
  }
  return `프로젝트 입력에서 기존 작품·인물 언급 ${String(n)}건이 감지되었습니다${detail}. 이 입력은 ① 작품 기획서 생성에 쓰이며, ① 저작권 검토에서 경고로 다시 표시됩니다.`;
};
