import 'server-only';

// 입력 필터 L1 결정적 규칙(06 FR-410 L1-a 모방 지시 패턴 + L1-b 사전 일치, D-82). LLM 없이 동기로 끝난다(미리보기 ≤ 50ms).
// 구간은 입력을 NFC로 정규화한 텍스트의 코드포인트 반열린 구간 [start, end)다.
// L1-a 일치는 대상이 사전 항목이면 그 사전 발견에 patternId만 붙이고(1건으로 합침), 따옴표·괄호로 감싼 대상이면
// imitation_request 발견, 그 밖이면 L2 "모방 요청 후보" 힌트로만 넘긴다.
import type { InputFilterFindingKind } from '@/db/schema/json-types';

import { getLexiconIndex, type LexiconIndex } from './lexicon';

export type L1PatternId = 'imitate_like' | 'imitate_reference' | 'imitate_copy_setting';

export interface L1Finding {
  start: number;
  end: number;
  kind: InputFilterFindingKind;
  name: string;
  detector: 'l1_lexicon' | 'l1_pattern';
  patternId?: L1PatternId;
  lexiconEntryId?: string;
}

// 대상이 사전 항목·인용부호가 아닌 패턴 일치. L2가 대상이 기존 작품·작가·캐릭터인지 판단한다.
export interface L1PatternHint {
  patternId: L1PatternId;
  // 대상 시작부터 동사 끝까지의 원문
  quote: string;
  target: string;
  start: number;
  end: number;
}

export interface L1Result {
  findings: L1Finding[];
  hints: L1PatternHint[];
}

// 06 FR-410 대상명 캡처 길이
export const L1_TARGET_MAX_CHARS = 40;
// 입력 1개당 상한(반복 입력으로 발견 사항이 불어나지 않게)
export const L1_MAX_FINDINGS = 50;
export const L1_MAX_HINTS = 10;

// 06 FR-410 L1-a. 대상 뒤에 붙는 표지부터 동사까지를 찾고, 대상은 표지 앞에서 거꾸로 잘라 낸다.
const PATTERNS: readonly { id: L1PatternId; re: RegExp }[] = [
  {
    id: 'imitate_like',
    re: /(?:처럼|같이|같은|풍으로|스타일로|느낌으로|식으로)[^\n]{0,10}?(?:써|작성|만들|구성|전개|그려)/gu,
  },
  { id: 'imitate_reference', re: /[을를][^\n]{0,5}?(?:참고|모방|베껴|패러디|오마주)/gu },
  {
    id: 'imitate_copy_setting',
    re: /의\s*(?:설정|세계관|전개|캐릭터|문체|줄거리)[^\n]{0,5}?(?:그대로|똑같이|비슷하게|따라)/gu,
  },
];

// 닫는 인용부호 → 여는 인용부호(따옴표·『』·「」·<>와 그 전각·겹괄호 변형)
const CLOSE_TO_OPEN: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'",
  '”': '“',
  '’': '‘',
  '』': '『',
  '」': '「',
  '>': '<',
  '》': '《',
  '〉': '〈',
};

// 사전 토큰 경계(06 FR-410: 공백·문장부호로 나눈 단위)
const TOKEN_BOUNDARY = /[\s\p{P}\p{S}]/u;
// 따옴표 없는 대상의 왼쪽 끝(문장·절 구분)
const TARGET_BREAK = /[\n.!?;:,·、。"'“”‘’『』「」<>《》〈〉()[\]{}]/u;
const SPACE = /\s/u;

interface Prepared {
  cps: string[];
  text: string;
  // UTF-16 오프셋 → 코드포인트 오프셋(길이 text.length + 1)
  cpAt: number[];
}

function prepare(input: string): Prepared {
  const text = input.normalize('NFC');
  const cps = Array.from(text);
  const cpAt: number[] = [];
  cps.forEach((cp, i) => {
    // UTF-16 단위 수만큼(서로게이트 쌍은 2)
    cpAt.push(...new Array<number>(cp.length).fill(i));
  });
  cpAt.push(cps.length);
  return { cps, text, cpAt };
}

const isBoundary = (ch: string | undefined) => ch === undefined || TOKEN_BOUNDARY.test(ch);

// L1-b: 정규화 텍스트에서 사전 이름을 모두 찾고, 다른 적중 안에 포함된 적중은 버린다.
function lexiconHits({ cps }: Prepared, index: LexiconIndex): L1Finding[] {
  let normalized = '';
  // normalized의 UTF-16 오프셋 → 원문 코드포인트 오프셋
  const origin: number[] = [];
  cps.forEach((cp, i) => {
    if (SPACE.test(cp)) return;
    const lower = cp.toLowerCase();
    normalized += lower;
    origin.push(...new Array<number>(lower.length).fill(i));
  });

  const hits: L1Finding[] = [];
  for (const term of index.terms) {
    for (let at = normalized.indexOf(term.normalized); at !== -1;) {
      const start = origin[at] ?? 0;
      const end = (origin[at + term.normalized.length - 1] ?? start) + 1;
      if (!term.exact || (isBoundary(cps[start - 1]) && isBoundary(cps[end]))) {
        hits.push({
          start,
          end,
          kind: term.entry.kind,
          name: term.entry.name,
          detector: 'l1_lexicon',
          lexiconEntryId: term.entry.id,
        });
      }
      at = normalized.indexOf(term.normalized, at + 1);
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start));
  const kept: L1Finding[] = [];
  for (const hit of hits) {
    if (kept.some((k) => k.start <= hit.start && hit.end <= k.end)) continue;
    kept.push(hit);
  }
  return kept;
}

interface Target {
  start: number;
  end: number;
  name: string;
  quoted: boolean;
  // 인용부호 안쪽 끝(따옴표 없는 대상이면 end)
  innerEnd: number;
}

// 표지 시작점 앞의 대상. 인용부호로 끝나면 짝이 되는 여는 부호까지, 아니면 절 구분 문자까지(최대 40자).
function targetBefore(cps: readonly string[], markerStart: number): Target | null {
  let end = markerStart;
  while (end > 0 && SPACE.test(cps[end - 1] ?? '')) end--;
  if (end === 0) return null;
  const open = CLOSE_TO_OPEN[cps[end - 1] ?? ''];
  if (open !== undefined) {
    const innerEnd = end - 1;
    for (let j = innerEnd - 1; j >= Math.max(0, innerEnd - L1_TARGET_MAX_CHARS - 1); j--) {
      if (cps[j] !== open) continue;
      const name = cps
        .slice(j + 1, innerEnd)
        .join('')
        .trim();
      if (name === '' || innerEnd - j - 1 > L1_TARGET_MAX_CHARS) break;
      return { start: j, end, name, quoted: true, innerEnd };
    }
  }
  let start = end;
  while (
    start > 0 &&
    end - start < L1_TARGET_MAX_CHARS &&
    !TARGET_BREAK.test(cps[start - 1] ?? '')
  ) {
    start--;
  }
  while (start < end && SPACE.test(cps[start] ?? '')) start++;
  if (start === end) return null;
  return { start, end, name: cps.slice(start, end).join(''), quoted: false, innerEnd: end };
}

// 입력 1개(필드 1개 또는 지시문 1개)의 L1 검사.
export function detectL1(input: string, index: LexiconIndex = getLexiconIndex()): L1Result {
  const prepared = prepare(input);
  const { cps, text, cpAt } = prepared;
  const lexicon = lexiconHits(prepared, index);
  const patterned: L1Finding[] = [];
  const hints: L1PatternHint[] = [];

  for (const { id, re } of PATTERNS) {
    for (const match of text.matchAll(re)) {
      const markerStart = cpAt[match.index] ?? 0;
      const matchEnd = cpAt[match.index + match[0].length] ?? cps.length;
      const target = targetBefore(cps, markerStart);
      if (target === null) continue;
      // ① 대상이 사전 항목: 사전 발견 1건으로 합친다(06 AC-410-1)
      const linked = lexicon
        .filter((hit) => hit.end === target.end || hit.end === target.innerEnd)
        .sort((a, b) => b.end - b.start - (a.end - a.start))[0];
      if (linked !== undefined) {
        linked.patternId ??= id;
        continue;
      }
      // ② 인용부호로 감싼 대상
      if (target.quoted) {
        patterned.push({
          start: target.start,
          end: matchEnd,
          kind: 'imitation_request',
          name: target.name,
          detector: 'l1_pattern',
          patternId: id,
        });
        continue;
      }
      if (hints.some((h) => h.start === target.start && h.end === matchEnd)) continue;
      hints.push({
        patternId: id,
        quote: cps.slice(target.start, matchEnd).join(''),
        target: target.name,
        start: target.start,
        end: matchEnd,
      });
    }
  }

  const findings = [...lexicon, ...patterned]
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .slice(0, L1_MAX_FINDINGS);
  return { findings, hints: hints.slice(0, L1_MAX_HINTS) };
}
