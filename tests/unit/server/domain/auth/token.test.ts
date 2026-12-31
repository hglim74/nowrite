import { describe, expect, it } from 'vitest';

import {
  SESSION_TOKEN_PATTERN,
  generateSessionToken,
  hashSessionToken,
} from '@/server/domain/auth/token';

describe('세션 토큰(01 5.4)', () => {
  it('NFR-402 32바이트 난수를 base64url 43자로 만들고 매번 다르다', () => {
    const tokens = Array.from({ length: 100 }, generateSessionToken);
    for (const token of tokens) {
      expect(token).toMatch(SESSION_TOKEN_PATTERN);
      expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    }
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it('NFR-402 토큰 해시는 소문자 hex 64자 SHA-256이고 결정적이다', () => {
    const token = generateSessionToken();
    const hash = hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(hash);
    expect(hash).not.toContain(token);
    // 'abc'의 SHA-256 표준 테스트 벡터
    expect(hashSessionToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
