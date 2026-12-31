// 글자 수·줄바꿈 정규화(00 7.3 D-15, 03 FR-125).
import { describe, expect, it } from 'vitest';

import { charCount, normalizeNewlines } from '@/lib/text';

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
});
