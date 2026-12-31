// 글자 수·줄바꿈 정규화(00 7.3 D-15, 03 FR-125). 서버 저장과 에디터 표시가 같은 규칙을 쓴다.

// 줄바꿈 `\r\n`·`\r` → `\n`(03 FR-124 변경 없는 저장 판정, FR-125 content).
export const normalizeNewlines = (value: string): string => value.replace(/\r\n?/g, '\n');

// char_count: 공백·탭을 포함하고 줄바꿈 문자(`\n`·`\r`)를 뺀 유니코드 코드포인트 수(D-15).
export const charCount = (value: string): number => {
  let count = 0;
  for (const ch of value) {
    if (ch !== '\n' && ch !== '\r') count += 1;
  }
  return count;
};
