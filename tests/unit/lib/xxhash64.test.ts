// xxHash64(ADR-08, D-99). 공식 참조 구현의 알려진 값과 signed 재해석을 본다.
import { describe, expect, it } from 'vitest';

import { xxh64, xxh64Signed } from '@/lib/xxhash64';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('xxh64', () => {
  it.each([
    ['', 0xef46db3751d8e999n],
    ['a', 0xd24ec4f1a98c6e5bn],
    ['abc', 0x44bc2cf5ad770999n],
    // 32바이트 이상(4-lane 경로)
    ['Nobody inspects the spammish repetition', 0xfbcea83c8a378bf1n],
  ])('D-99 참조 값 %j', (text, expected) => {
    expect(xxh64(bytes(text))).toBe(expected);
  });

  it('D-99 signed 재해석 → PostgreSQL bigint 범위', () => {
    const signed = xxh64Signed('');
    expect(signed).toBe(0xef46db3751d8e999n - (1n << 64n));
    expect(signed < 0n).toBe(true);
    expect(xxh64Signed('abc')).toBe(0x44bc2cf5ad770999n);
  });

  it('D-99 UTF-8 바이트 기준(한글 20자)', () => {
    const text = '그날밤바람이거세게불어오자검은옷을입은';
    expect(xxh64Signed(text)).toBe(BigInt.asIntN(64, xxh64(bytes(text))));
    expect(xxh64Signed(text)).not.toBe(xxh64Signed(`${text.slice(0, 19)}다`));
  });
});
