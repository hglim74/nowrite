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

// 입력 한도 길이: 줄바꿈을 포함한 유니코드 코드포인트 수(03 1.3-5, 11 8.4 "원문 n/200,000").
export const countCodePoints = (value: string): number => {
  let count = value.length;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    // 서로게이트 쌍(상위 0xD800~0xDBFF + 하위 0xDC00~0xDFFF)은 코드포인트 1개다.
    if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < value.length) {
      const next = value.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        count -= 1;
        i += 1;
      }
    }
  }
  return count;
};

// 서버 코드포인트 오프셋 → UTF-16 코드 유닛 위치(11 8.2, CodeMirror 좌표). 텍스트 길이를 넘으면 끝으로 자른다.
export const codePointToUtf16 = (text: string, cp: number): number => {
  let units = 0;
  let points = 0;
  while (points < cp && units < text.length) {
    const unit = text.charCodeAt(units);
    const next = units + 1 < text.length ? text.charCodeAt(units + 1) : 0;
    units += unit >= 0xd800 && unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff ? 2 : 1;
    points += 1;
  }
  return units;
};
