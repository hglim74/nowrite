import 'server-only';

// 기획 문서 Markdown 조각 읽기(03 FR-110-1·7). parseDocument와 구조 검사가 쓰는 순수 함수만 둔다.
// CommonMark 전체를 해석하지 않고, 문서 형식 규칙이 쓰는 H2·H3·목록·필드·GFM 표만 줄 단위로 읽는다(D-715).

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const H2 = /^ {0,3}## +(.*?)(?: +#+)? *$/;
const H3 = /^ {0,3}### +(.*?)(?: +#+)? *$/;
const LIST_ITEM = /^( *)(?:[-*+]|\d{1,9}[.)])[ \t]+(.*)$/;
const FIELD = /^ {0,3}[-*+][ \t]+\*\*(.+?)\*\*[ \t]*[:：][ \t]*(.*)$/;
const FIELD_COLON_INSIDE = /^ {0,3}[-*+][ \t]+\*\*(.+?)[:：]\*\*[ \t]*(.*)$/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

export const normalizeNewlines = (text: string): string => text.replace(/\r\n?/g, '\n');

// 글자 수는 코드 포인트 기준이다(auth schemas의 codePointLength와 같음).
export const charLength = (text: string): number => Array.from(text).length;

export interface Section {
  title: string;
  // 제목 줄 다음부터 다음 같은 수준 제목 앞까지(앞뒤 공백 줄 제거)
  body: string;
}

// 코드 펜스 안의 줄은 제목으로 보지 않는다.
const splitByHeading = (
  text: string,
  heading: RegExp,
): { preamble: string; sections: Section[] } => {
  const lines = normalizeNewlines(text).split('\n');
  const preamble: string[] = [];
  const sections: { title: string; lines: string[] }[] = [];
  let fence: string | null = null;
  for (const line of lines) {
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1] ?? '';
      if (fence === null) fence = marker[0] ?? null;
      else if (marker.startsWith(fence)) fence = null;
    }
    const match = fence === null && !fenceMatch ? heading.exec(line) : null;
    if (match) {
      sections.push({ title: (match[1] ?? '').trim(), lines: [] });
      continue;
    }
    const current = sections.at(-1);
    if (current) current.lines.push(line);
    else preamble.push(line);
  }
  return {
    preamble: preamble.join('\n').trim(),
    sections: sections.map((s) => ({ title: s.title, body: s.lines.join('\n').trim() })),
  };
};

// H2 섹션 목록. 같은 제목이 여러 번이면 모두 돌려주고, 고르는 규칙은 호출 측이 정한다.
export const splitH2 = (markdown: string): Section[] => splitByHeading(markdown, H2).sections;

// 섹션 본문을 H3 앞 부분(preamble)과 H3 항목으로 나눈다.
export const splitH3 = (body: string): { preamble: string; items: Section[] } => {
  const { preamble, sections } = splitByHeading(body, H3);
  return { preamble, items: sections };
};

// 들여쓰기 2칸 미만의 목록 항목만 센다(하위 목록은 상위 항목에 속함). 필드 줄도 목록 항목이다.
export const listItems = (text: string): string[] =>
  normalizeNewlines(text)
    .split('\n')
    .flatMap((line) => {
      const match = LIST_ITEM.exec(line);
      if (!match || (match[1] ?? '').length >= 2) return [];
      return [(match[2] ?? '').trim()];
    })
    .filter((item) => item !== '');

// 목록·표·제목이 아닌 줄(서술 문단)만 남긴다.
export const proseText = (text: string): string =>
  normalizeNewlines(text)
    .split('\n')
    .filter((line) => !LIST_ITEM.test(line) && !line.trimStart().startsWith('|'))
    .join('\n')
    .trim();

// "- **필드명**: 값" → { 필드명: 값 }. 같은 필드가 여러 번이면 처음 값을 쓴다.
export const parseFields = (text: string): Record<string, string> => {
  const fields: Record<string, string> = {};
  for (const line of normalizeNewlines(text).split('\n')) {
    const match = FIELD.exec(line) ?? FIELD_COLON_INSIDE.exec(line);
    if (!match) continue;
    const name = (match[1] ?? '').trim();
    if (name !== '' && !Object.hasOwn(fields, name)) fields[name] = (match[2] ?? '').trim();
  }
  return fields;
};

// 쉼표 구분 값(전각 쉼표·가운뎃점 쉼표 포함). 빈 값은 버린다.
export const splitCommaList = (value: string): string[] =>
  value
    .split(/[,，、]/)
    .map((part) => part.trim())
    .filter((part) => part !== '');

export interface TableRow {
  cells: string[];
  // 데이터 행 번호(1부터)
  row: number;
}

export interface Table {
  header: string[];
  rows: TableRow[];
}

const splitCells = (line: string): string[] => {
  let inner = line.trim();
  if (inner.startsWith('|')) inner = inner.slice(1);
  if (inner.endsWith('|') && !inner.endsWith('\\|')) inner = inner.slice(0, -1);
  return inner.split(/(?<!\\)\|/).map((cell) => cell.replaceAll('\\|', '|').trim());
};

// 본문의 첫 GFM 표. 헤더 다음 줄이 구분선이어야 표로 인정한다. 표가 없으면 null.
export const firstTable = (text: string): Table | null => {
  const lines = normalizeNewlines(text).split('\n');
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const headerLine = lines[i] ?? '';
    if (!headerLine.includes('|') || !TABLE_SEPARATOR.test(lines[i + 1] ?? '')) continue;
    if (!(lines[i + 1] ?? '').includes('-')) continue;
    const rows: TableRow[] = [];
    for (let j = i + 2; j < lines.length; j += 1) {
      const line = lines[j] ?? '';
      if (line.trim() === '' || !line.includes('|')) break;
      rows.push({ cells: splitCells(line), row: rows.length + 1 });
    }
    return { header: splitCells(headerLine), rows };
  }
  return null;
};

// "(12화)" 위치 표기. 여러 개면 마지막 것을 쓴다.
export const episodeMarker = (text: string): number | null => {
  const matches = [...text.matchAll(/\((\d+)\s*화\)/g)];
  const last = matches.at(-1);
  return last ? Number(last[1]) : null;
};

// 회차 번호 목록을 "3화", "26-30화"처럼 묶어 쓴다.
export const formatEpisodeNumbers = (numbers: readonly number[]): string => {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const parts: string[] = [];
  let start: number | null = null;
  let prev: number | null = null;
  const flush = () => {
    if (start === null || prev === null) return;
    parts.push(start === prev ? `${String(start)}화` : `${String(start)}-${String(prev)}화`);
  };
  for (const n of sorted) {
    if (prev !== null && n === prev + 1) {
      prev = n;
      continue;
    }
    flush();
    start = n;
    prev = n;
  }
  flush();
  return parts.join(', ');
};
