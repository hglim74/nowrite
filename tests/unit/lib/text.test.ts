// 글자 수·줄바꿈 정규화(00 7.3 D-15, 03 FR-125).
import { describe, expect, it } from 'vitest';

import { charCount, codePointToUtf16, normalizeNewlines } from '@/lib/text';

describe('lib/text(FR-125, D-15)', () => {
  it('FR-125 AC-124-2: \\r\\n·\\r → \\n, 이미 \\n이면 그대로', () => {
    expect(normalizeNewlines('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
    expect(normalizeNewlines('a\r\r\nb')).toBe('a\n\nb');
    expect(normalizeNewlines('가\n나')).toBe('가\n나');
  });

  it('FR-125 D-15: char_count는 공백·탭 포함, 줄바꿈 제외, 코드포인트 기준', () => {
    expect(charCount('')).toBe(0);
    expect(charCount('가 나\t다')).toBe(5);
    expect(charCount('가\n나\r\n다')).toBe(3);
    expect(charCount('😀a')).toBe(2);
  });

  it('FR-472 11 8.2: 코드포인트 오프셋 → UTF-16 위치, 길이를 넘으면 끝', () => {
    expect(codePointToUtf16('가나다', 2)).toBe(2);
    expect(codePointToUtf16('😀a😀', 2)).toBe(3);
    expect(codePointToUtf16('😀a', 0)).toBe(0);
    expect(codePointToUtf16('ab', 9)).toBe(2);
  });
});
