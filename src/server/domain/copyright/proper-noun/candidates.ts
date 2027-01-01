import 'server-only';

// 고유명사 후보 정리·검색 대상 선정(06 FR-420, D-83·D-86). LLM·DB 없는 순수 함수다.
// ①②③ 결정적 파싱은 호출자(document)가 시드로 넘기고, ④⑤⑥·회차 본문은 P-CR-PN-X 추출 결과를 여기서 거른다(10 5.2.1).
import type { ProperNounCandidate, ProperNounKind } from '../types';

// 06 FR-420 우선순위: 제목 > 인물 > 능력 > 지명 > 조직
export const PROPER_NOUN_KIND_PRIORITY: readonly ProperNounKind[] = [
  'title',
  'person',
  'ability',
  'place',
  'organization',
];

// P-CR-PN-X 추출 상한(06 FR-420 표, 10 5.2.1)
export const PROPER_NOUN_EXTRACT_MAX = 30;

// 06 FR-420 `normalizedName`: NFC → 소문자 → 공백 제거. 설정 사전 키(03 FR-161)와 같은 규칙이다.
export const normalizeProperNoun = (value: string): string =>
  value.normalize('NFC').toLowerCase().replace(/\s+/gu, '');

const codepointLength = (value: string): number => Array.from(value).length;

// name이 text에 처음 나오는 코드포인트 구간(NFC 기준). 없으면 null.
export function firstSpanOf(text: string, name: string): { start: number; end: number } | null {
  const haystack = text.normalize('NFC');
  const needle = name.normalize('NFC').trim();
  if (needle === '') return null;
  const at = haystack.indexOf(needle);
  if (at === -1) return null;
  const start = codepointLength(haystack.slice(0, at));
  return { start, end: start + codepointLength(needle) };
}

export interface RawProperNoun {
  name: string;
  kind: ProperNounKind;
}

// 이름 목록 → 후보. 정규화 후 중복 제거(먼저 나온 것 유지), 1자 이름 제외(06 FR-420).
export function toCandidates(
  text: string,
  names: readonly RawProperNoun[],
  source: ProperNounCandidate['source'],
): ProperNounCandidate[] {
  const seen = new Set<string>();
  const out: ProperNounCandidate[] = [];
  for (const { name: rawName, kind } of names) {
    const name = rawName.normalize('NFC').trim();
    const normalizedName = normalizeProperNoun(name);
    if (codepointLength(normalizedName) < 2 || seen.has(normalizedName)) continue;
    seen.add(normalizedName);
    out.push({ name, normalizedName, kind, firstSpan: firstSpanOf(text, name), source });
  }
  return out;
}

// P-CR-PN-X 추출 결과(묶음 순서대로 합친 것) → 후보. 설정 사전 이름·별칭(normalizedName)과 같으면 버리고
// (LLM이 놓친 경우 방어, 10 5.2.1), 최대 30개만 남긴다.
export function extractedCandidates(
  text: string,
  extracted: readonly RawProperNoun[],
  dictionaryKeys: ReadonlySet<string>,
): ProperNounCandidate[] {
  const fresh = extracted.filter(({ name }) => !dictionaryKeys.has(normalizeProperNoun(name)));
  return toCandidates(text, fresh, 'llm_extracted').slice(0, PROPER_NOUN_EXTRACT_MAX);
}

// 06 FR-421 1단계 질의 형식. 원문 최소 전송 원칙(01 6.1-7, NFR-802)에 따라 후보 이름만 넣는다.
export function properNounQuery(candidate: Pick<ProperNounCandidate, 'name' | 'kind'>): string {
  const quoted = `"${candidate.name.replace(/"/gu, '')}"`;
  return candidate.kind === 'title'
    ? `${quoted} 소설 OR 웹툰 OR 드라마 OR 영화 OR 게임`
    : `${quoted} 웹소설 OR 웹툰 OR 등장인물 OR 세계관`;
}

// 06 FR-420 정렬: 종류 우선순위 → 텍스트 첫 등장 순서(위치를 모르면 뒤로) → 입력 순서.
export function sortCandidates(candidates: readonly ProperNounCandidate[]): ProperNounCandidate[] {
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => {
      const kind =
        PROPER_NOUN_KIND_PRIORITY.indexOf(a.candidate.kind) -
        PROPER_NOUN_KIND_PRIORITY.indexOf(b.candidate.kind);
      if (kind !== 0) return kind;
      const aStart = a.candidate.firstSpan?.start ?? Number.POSITIVE_INFINITY;
      const bStart = b.candidate.firstSpan?.start ?? Number.POSITIVE_INFINITY;
      if (aStart !== bStart) return aStart < bStart ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ candidate }) => candidate);
}

export interface SearchPlan {
  // 캐시 적중. 상한에 세지 않는다
  cached: ProperNounCandidate[];
  // 이번 검사에서 새로 웹 검색할 후보(≤ maxSearch)
  toSearch: ProperNounCandidate[];
  // 상한 초과로 검색하지 않은 후보(R-PN-7)
  notSearched: ProperNounCandidate[];
}

// 후보 → 검색 계획(06 FR-420 후보 상한, D-86). 캐시에 있는 이름은 상한에 세지 않는다.
export function planProperNounSearch(
  candidates: readonly ProperNounCandidate[],
  maxSearch: number,
  isCached: (candidate: ProperNounCandidate) => boolean,
): SearchPlan {
  const plan: SearchPlan = { cached: [], toSearch: [], notSearched: [] };
  for (const candidate of sortCandidates(candidates)) {
    if (isCached(candidate)) plan.cached.push(candidate);
    else if (plan.toSearch.length < maxSearch) plan.toSearch.push(candidate);
    else plan.notSearched.push(candidate);
  }
  return plan;
}
