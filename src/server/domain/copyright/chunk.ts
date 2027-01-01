import 'server-only';

// LLM 심사 입력 분할(06 FR-402, 09 1.6). 대상이 maxChars(코드포인트)를 넘으면 줄 경계에서 maxChars 이하로 나누고,
// 한 줄이 maxChars보다 길면 그 줄만 글자 단위로 자른다. H2·비트 구간 경계 분할은 T-304에서 바꾼다(D-722).
export function splitForLlm(text: string, maxChars: number): string[] {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return [text];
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
