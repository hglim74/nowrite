import 'server-only';

// 텍스트 유사도 정규화(06 FR-440, D-84). 색인(J10)과 검사(J5 text_similarity)가 이 함수 하나를 쓴다.
// 정규화 텍스트의 글자마다 원문 코드포인트 구간 [start, end)를 같이 들고 가서 일치 구간을 원문 span으로 되돌린다.
// 규칙이 바뀌면 NORMALIZER_VERSION을 올리고 전체를 다시 색인한다(07 5.21).

export const NORMALIZER_VERSION = 'fr440-v1';

export interface NormalizedText {
  // 정규화 텍스트의 코드포인트 배열
  chars: string[];
  // chars[i]가 온 원문 코드포인트 구간 [starts[i], ends[i])
  starts: number[];
  ends: number[];
}

export interface NormalizeOptions {
  // 7단계 Markdown 표기 제거(문서만)
  markdown: boolean;
}

interface Unit {
  ch: string;
  start: number;
  end: number;
}

// 1단계: NFC. 이미 NFC면 대응표가 항등이다. 아니면 합쳐지는 코드포인트를 한 묶음으로 보고 묶음 구간을 준다.
function nfcUnits(text: string): Unit[] {
  const cps = Array.from(text);
  if (text.normalize('NFC') === text) {
    return cps.map((ch, i) => ({ ch, start: i, end: i + 1 }));
  }
  const units: Unit[] = [];
  let cluster = '';
  let clusterStart = 0;
  const flush = (end: number) => {
    for (const ch of cluster.normalize('NFC')) units.push({ ch, start: clusterStart, end });
  };
  cps.forEach((cp, i) => {
    if (cluster !== '') {
      const joined = (cluster + cp).normalize('NFC');
      if (joined !== cluster.normalize('NFC') + cp.normalize('NFC')) {
        cluster += cp;
        return;
      }
      flush(i);
    }
    cluster = cp;
    clusterStart = i;
  });
  if (cluster !== '') flush(cps.length);
  return units;
}

const DOUBLE_QUOTES = new Set(['“', '”', '„', '「', '」', '『', '』', '＂']);
const SINGLE_QUOTES = new Set(['‘', '’', '‚', '＇']);
const PUNCT = /^\p{P}$/u;
const LATIN = /^\p{Script=Latin}$/u;
const SPACE = /^[\s​-‍﻿]$/u;

// 2~5단계: 전각 → 반각, 따옴표·말줄임 통일, 라틴 소문자. 글자 하나가 여러 글자가 되면 같은 구간을 나눠 갖는다.
function mapChars(units: Unit[]): Unit[] {
  const out: Unit[] = [];
  for (const unit of units) {
    const code = unit.ch.codePointAt(0) ?? 0;
    let ch = unit.ch;
    if (code >= 0xff01 && code <= 0xff5e) ch = String.fromCodePoint(code - 0xfee0);
    else if (code === 0x3000) ch = ' ';
    if (DOUBLE_QUOTES.has(ch)) ch = '"';
    else if (SINGLE_QUOTES.has(ch)) ch = "'";
    else if (ch === '…') ch = '...';
    else if (ch === '‥') ch = '..';
    else if (LATIN.test(ch)) ch = ch.toLowerCase();
    for (const c of ch) out.push({ ch: c, start: unit.start, end: unit.end });
  }
  return out;
}

// 4단계 뒷부분: 같은 문장부호 4개 이상 연속은 3개로 줄인다.
function squeezePunctuation(units: Unit[]): Unit[] {
  const out: Unit[] = [];
  let run = 0;
  units.forEach((unit, i) => {
    run = i > 0 && units[i - 1]?.ch === unit.ch ? run + 1 : 1;
    if (run <= 3 || !PUNCT.test(unit.ch)) out.push(unit);
  });
  return out;
}

const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/u;
const HORIZONTAL_RULE = /^\s*([-*_])(\s*\1){2,}\s*$/u;
const LIST_NUMBER = /^\d{1,9}[.)]$/u;

// 줄 머리 표지(`#`·`-`·`*`·`>`·숫자 목록)를 뺀 위치. 인용 안 목록(`> - `)처럼 겹친 표지도 벗긴다.
function skipLineMarkers(line: Unit[]): number {
  let i = 0;
  for (;;) {
    while (i < line.length && SPACE.test(line[i]?.ch ?? '')) i += 1;
    const ch = line[i]?.ch;
    const isSpaceAt = (k: number) => k >= line.length || SPACE.test(line[k]?.ch ?? '');
    if (ch === '#') {
      let k = i;
      while (line[k]?.ch === '#') k += 1;
      if (!isSpaceAt(k)) return i;
      i = k;
    } else if (ch === '>') {
      i += 1;
    } else if ((ch === '-' || ch === '*') && isSpaceAt(i + 1)) {
      i += 1;
    } else {
      let k = i;
      while (k < line.length && /\d/u.test(line[k]?.ch ?? '')) k += 1;
      const marker = line
        .slice(i, k + 1)
        .map((u) => u.ch)
        .join('');
      if (k === i || !LIST_NUMBER.test(marker) || !isSpaceAt(k + 1)) return i;
      i = k + 1;
    }
  }
}

// 7단계: Markdown 표기 제거. 줄 구조가 필요해서 공백 제거(6단계) 전에 줄 단위로 처리한다(결과는 규칙 순서와 같다).
// 표 구분 줄(`|---|---|`)과 가로줄(`---`)은 줄 전체가 표기라 지운다. 셀 텍스트는 남긴다.
function stripMarkdown(units: Unit[]): Unit[] {
  const out: Unit[] = [];
  let line: Unit[] = [];
  const flushLine = () => {
    const text = line.map((u) => u.ch).join('');
    if (!TABLE_SEPARATOR.test(text) && !HORIZONTAL_RULE.test(text)) {
      const rest = line.slice(skipLineMarkers(line));
      for (let i = 0; i < rest.length; i += 1) {
        const unit = rest[i];
        if (unit === undefined || unit.ch === '|') continue;
        if ((unit.ch === '*' || unit.ch === '_') && rest[i + 1]?.ch === unit.ch) {
          i += 1;
          continue;
        }
        out.push(unit);
      }
    }
    line = [];
  };
  for (const unit of units) {
    if (unit.ch === '\n') {
      flushLine();
      out.push(unit);
    } else {
      line.push(unit);
    }
  }
  flushLine();
  return out;
}

export function normalizeForSimilarity(text: string, options: NormalizeOptions): NormalizedText {
  let units = squeezePunctuation(mapChars(nfcUnits(text)));
  if (options.markdown) units = stripMarkdown(units);
  const chars: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  for (const unit of units) {
    if (SPACE.test(unit.ch)) continue;
    chars.push(unit.ch);
    starts.push(unit.start);
    ends.push(unit.end);
  }
  return { chars, starts, ends };
}

// 정규화 구간 [start, end)를 원문 코드포인트 구간으로 되돌린다.
export function toOriginalSpan(
  normalized: NormalizedText,
  start: number,
  end: number,
): { start: number; end: number } {
  return { start: normalized.starts[start] ?? 0, end: normalized.ends[end - 1] ?? 0 };
}
