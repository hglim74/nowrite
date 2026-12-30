import { describe, expect, it } from 'vitest';

import {
  ARGON2_OPTIONS,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  hashPassword,
  verifyPassword,
} from '@/server/domain/auth/password';

describe('비밀번호 해시(12 5.1)', () => {
  it('NFR-402 argon2id m=19456·t=2·p=1 PHC 문자열로 해시한다', async () => {
    const passwordHash = await hashPassword('correct horse battery');
    expect(passwordHash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(ARGON2_OPTIONS).toEqual({
      algorithm: 2,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
    });
  });

  it('NFR-402 같은 비밀번호도 솔트가 달라 해시 결과가 다르고 원문을 담지 않는다', async () => {
    const plain = 'correct horse battery';
    const [a, b] = await Promise.all([hashPassword(plain), hashPassword(plain)]);
    expect(a).not.toBe(b);
    expect(a).not.toContain(plain);
  });

  it('NFR-402 맞는 비밀번호는 true, 틀린 비밀번호는 false로 검증한다', async () => {
    const passwordHash = await hashPassword('correct horse battery');
    await expect(verifyPassword(passwordHash, 'correct horse battery')).resolves.toBe(true);
    await expect(verifyPassword(passwordHash, 'correct horse batterz')).resolves.toBe(false);
  });

  it('NFR-402 저장된 해시가 PHC 형식이 아니면 false가 아니라 예외를 던진다', async () => {
    await expect(verifyPassword('not-a-hash', 'correct horse battery')).rejects.toThrow();
  });

  it('NFR-402 비밀번호 길이 상수는 12~128자다', () => {
    expect([PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH]).toEqual([12, 128]);
  });
});
