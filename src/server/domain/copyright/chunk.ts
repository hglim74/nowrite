import 'server-only';

// LLM 심사 입력 분할(06 FR-402, 09 1.6). 대상이 maxChars(코드포인트)를 넘으면 H2 경계에서 maxChars 이하 묶음으로 나누고,
// H2 하나가 maxChars를 넘으면 그 안의 H3 경계, 그것도 넘으면 줄 경계에서 자른다. 한 줄이 maxChars보다 길면 그 줄만
// 글자 단위로 자른다. 회차 비트 구간 경계 분할은 회차 검사(T-403)가 segments로 붙인다(D-741).
const HEADING_LEVELS: readonly RegExp[] = [/^##(?!#)\s/u, /^###(?!#)\s/u];

const lengthOf = (text: string) => Array.from(text).length;

// 제목 줄 앞에서 자른 조각들. 첫 제목 앞 머리말도 한 조각이다.
function splitAtHeadings(text: string, heading: RegExp): string[] {
  const parts: string[] = [];
  let current = '';
  for (const line of text.split(/(?<=\n)/u)) {
    if (heading.test(line) && current !== '') {
      parts.push(current);
      current = '';
    }
    current += line;
  }
  if (current !== '') parts.push(current);
  return parts;
}

function splitLines(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length > 0) chunks.push(current.join(''));
    current = [];
  };
  for (const line of text.split(/(?<=\n)/u)) {
    const lineChars = Array.from(line);
    if (current.length + lineChars.length <= maxChars) {
      current.push(...lineChars);
      continue;
    }
    flush();
    for (let i = 0; i < lineChars.length; i += maxChars) {
      const piece = lineChars.slice(i, i + maxChars);
      if (piece.length === maxChars) chunks.push(piece.join(''));
      else current = piece;
    }
  }
  flush();
  return chunks;
}

// 조각을 순서대로 maxChars 이하 묶음으로 담는다. 한 조각이 maxChars를 넘으면 다음 단계로 나눈다.
function pack(parts: readonly string[], maxChars: number, level: number): string[] {
  const chunks: string[] = [];
  let current = '';
  let currentLength = 0;
  for (const part of parts) {
    const length = lengthOf(part);
    if (length > maxChars) {
      if (current !== '') chunks.push(current);
      current = '';
      currentLength = 0;
      chunks.push(...splitBy(part, maxChars, level + 1));
      continue;
    }
    if (currentLength + length > maxChars) {
      chunks.push(current);
      current = '';
      currentLength = 0;
    }
    current += part;
    currentLength += length;
  }
  if (current !== '') chunks.push(current);
  return chunks;
}

function splitBy(text: string, maxChars: number, level: number): string[] {
  const heading = HEADING_LEVELS[level];
  if (heading === undefined) return splitLines(text, maxChars);
  return pack(splitAtHeadings(text, heading), maxChars, level);
}

export function splitForLlm(text: string, maxChars: number): string[] {
  if (lengthOf(text) <= maxChars) return [text];
  return splitBy(text, maxChars, 0);
}
