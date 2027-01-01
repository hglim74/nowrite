// 임베딩 청크 분할(07 5.7·5.12, D-100). 순수 함수이고, 오프셋은 원문 코드포인트 기준 [start, end)다.
// 구간이 600자를 넘으면 문단(빈 줄) → 문장 끝(`.`·`?`·`!`·`。`) → 줄바꿈 경계 순으로 600자 이하로 나누고,
// 그래도 긴 조각은 600자에서 자른다. 겹침은 없고, 각 청크는 앞뒤 공백을 뺀 원문 구간이다.

export const EMBEDDING_CHUNK_MAX_CHARS = 600;

export interface TextChunk {
  start: number;
  end: number;
  content: string;
}

export interface SectionChunk extends TextChunk {
  // 속한 H2(+H3) 제목 경로. 예 "규칙 체계 > 마나". 첫 H2 앞 머리말은 빈 문자열이다.
  section: string;
}

type Range = readonly [number, number];

const isSpace = (ch: string | undefined): boolean => ch !== undefined && /\s/u.test(ch);

function trimRange(cps: readonly string[], [start, end]: Range): Range | null {
  let s = start;
  let e = end;
  while (s < e && isSpace(cps[s])) s += 1;
  while (e > s && isSpace(cps[e - 1])) e -= 1;
  return s < e ? [s, e] : null;
}

// 경계 뒤에서 나눈다. isBoundary(i)가 참이면 i 다음 위치가 조각 끝이다.
function splitAfter(
  cps: readonly string[],
  [start, end]: Range,
  isBoundary: (i: number) => boolean,
): Range[] {
  const pieces: Range[] = [];
  let from = start;
  for (let i = start; i < end - 1; i += 1) {
    if (isBoundary(i)) {
      pieces.push([from, i + 1]);
      from = i + 1;
    }
  }
  pieces.push([from, end]);
  return pieces;
}

const SENTENCE_END = new Set(['.', '?', '!', '。', '？', '！']);

const LEVELS: ((cps: readonly string[]) => (i: number) => boolean)[] = [
  // 문단: 빈 줄(\n 뒤 공백만 있는 줄) 앞에서 끝난다
  (cps) => (i) => cps[i] === '\n' && cps[i + 1] === '\n',
  // 문장: 끝 문장부호 뒤가 공백이면 끝(`다.` 포함, 소수점 `1.5`는 제외)
  (cps) => (i) => SENTENCE_END.has(cps[i] ?? '') && isSpace(cps[i + 1]),
  // 줄: 표·목록처럼 문장부호가 없는 글
  (cps) => (i) => cps[i] === '\n',
];

// 나눈 조각을 앞에서부터 600자 이하로 묶는다. 한 조각이 600자를 넘으면 다음 수준으로 더 나눈다.
function pack(cps: readonly string[], range: Range, level: number, max: number): Range[] {
  const trimmed = trimRange(cps, range);
  if (trimmed === null) return [];
  if (trimmed[1] - trimmed[0] <= max) return [trimmed];
  const boundary = LEVELS[level];
  if (boundary === undefined) {
    const out: Range[] = [];
    for (let s = trimmed[0]; s < trimmed[1]; s += max) {
      const piece = trimRange(cps, [s, Math.min(s + max, trimmed[1])]);
      if (piece !== null) out.push(piece);
    }
    return out;
  }
  const out: Range[] = [];
  let current: Range | null = null;
  for (const piece of splitAfter(cps, trimmed, boundary(cps))) {
    const part = trimRange(cps, piece);
    if (part === null) continue;
    if (current !== null && part[1] - current[0] <= max) {
      current = [current[0], part[1]];
      continue;
    }
    if (current !== null) out.push(current);
    if (part[1] - part[0] <= max) {
      current = part;
    } else {
      out.push(...pack(cps, part, level + 1, max));
      current = null;
    }
  }
  if (current !== null) out.push(current);
  return out;
}

const toChunk = (cps: readonly string[], [start, end]: Range): TextChunk => ({
  start,
  end,
  content: cps.slice(start, end).join(''),
});

// 구간 하나(예: 비트 구간)를 청크로 나눈다. offset은 text 첫 글자의 원문 오프셋이다.
export function splitTextChunks(
  text: string,
  { offset = 0, maxChars = EMBEDDING_CHUNK_MAX_CHARS }: { offset?: number; maxChars?: number } = {},
): TextChunk[] {
  const cps = Array.from(text);
  return pack(cps, [0, cps.length], 0, maxChars).map((range) => {
    const chunk = toChunk(cps, range);
    return { ...chunk, start: chunk.start + offset, end: chunk.end + offset };
  });
}

const HEADING = /^(#{1,3})[ \t]+(.+?)[ \t#]*$/;
const FENCE = /^(```|~~~)/;

// 설정 문서 마크다운을 H2/H3 섹션 단위로 나눈 뒤 각 섹션을 청크로 나눈다(07 5.7). 제목 줄은 청크에 넣지 않는다.
export function splitMarkdownChunks(
  markdown: string,
  maxChars: number = EMBEDDING_CHUNK_MAX_CHARS,
): SectionChunk[] {
  const cps = Array.from(markdown);
  const chunks: SectionChunk[] = [];
  let h2 = '';
  let h3 = '';
  let bodyStart = 0;
  let inFence = false;
  const flush = (end: number) => {
    const section = h3 === '' ? h2 : `${h2} > ${h3}`;
    for (const range of pack(cps, [bodyStart, end], 0, maxChars)) {
      chunks.push({ ...toChunk(cps, range), section });
    }
  };
  let lineStart = 0;
  while (lineStart <= cps.length) {
    let lineEnd = lineStart;
    while (lineEnd < cps.length && cps[lineEnd] !== '\n') lineEnd += 1;
    const line = cps.slice(lineStart, lineEnd).join('');
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : HEADING.exec(line);
    if (heading !== null) {
      flush(lineStart);
      const level = heading[1]?.length ?? 0;
      const title = heading[2]?.trim() ?? '';
      // H1은 문서 제목이라 경로에 넣지 않고 머리말로 둔다.
      if (level === 2) {
        h2 = title;
        h3 = '';
      } else if (level === 3) {
        h3 = title;
      }
      bodyStart = Math.min(lineEnd + 1, cps.length);
    }
    lineStart = lineEnd + 1;
  }
  flush(cps.length);
  return chunks;
}
