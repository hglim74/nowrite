import { describe, expect, it } from 'vitest';

import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  loginIdSchema,
  loginRequestSchema,
  newPasswordSchema,
  normalizeLoginId,
} from '@/server/domain/auth/schemas';

describe('A-01 로그인 요청 스키마(08 3.1)', () => {
  it('A-01 VALIDATION_ERROR loginId 100자·password 200자까지 받고 101자·201자는 거절한다', () => {
    expect(
      loginRequestSchema.safeParse({ loginId: 'a'.repeat(100), password: 'p'.repeat(200) }).success,
    ).toBe(true);
    expect(
      loginRequestSchema.safeParse({ loginId: 'a'.repeat(101), password: 'p'.repeat(200) }).success,
    ).toBe(false);
    expect(
      loginRequestSchema.safeParse({ loginId: 'a'.repeat(100), password: 'p'.repeat(201) }).success,
    ).toBe(false);
  });

  it('A-01 VALIDATION_ERROR 빈 문자열·누락·모르는 필드를 거절한다', () => {
    expect(loginRequestSchema.safeParse({ loginId: '', password: 'x' }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ loginId: 'owner', password: '' }).success).toBe(false);
    expect(loginRequestSchema.safeParse({ loginId: 'owner' }).success).toBe(false);
    expect(
      loginRequestSchema.safeParse({ loginId: 'owner', password: 'x', remember: true }).success,
    ).toBe(false);
  });

  it('A-01 로그인에서는 비밀번호 길이 규칙(12자)을 검사하지 않는다(D-457)', () => {
    expect(loginRequestSchema.safeParse({ loginId: 'owner', password: 'short' }).success).toBe(
      true,
    );
  });
});

describe('loginId 규칙(07 5.1 users_login_id_ck)', () => {
  it('T-106 07 5.1 loginId 3~50자 소문자·숫자·_.-만 받는다', () => {
    for (const ok of ['own', 'owner', 'a.b_c-1', 'a'.repeat(50)]) {
      expect(loginIdSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of ['ab', 'a'.repeat(51), 'Owner', 'own er', 'owner!', '오너오너']) {
      expect(loginIdSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('loginId 정규화(07 5.1 소문자 저장)', () => {
  it('T-106 normalizeLoginId는 소문자로만 바꾸고 다른 문자는 그대로 둔다(D-567)', () => {
    expect(normalizeLoginId('Owner.Main_1')).toBe('owner.main_1');
    expect(normalizeLoginId('owner')).toBe('owner');
    expect(normalizeLoginId(' Owner!')).toBe(' owner!');
    expect(loginIdSchema.safeParse(normalizeLoginId('OWNER')).success).toBe(true);
  });
});

describe('새 비밀번호 규칙(12 5.1)', () => {
  it('NFR-402 12~128자만 받는다(11·12·128·129자 경계)', () => {
    expect([PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH]).toEqual([12, 128]);
    expect(newPasswordSchema.safeParse('p'.repeat(11)).success).toBe(false);
    expect(newPasswordSchema.safeParse('p'.repeat(12)).success).toBe(true);
    expect(newPasswordSchema.safeParse('p'.repeat(128)).success).toBe(true);
    expect(newPasswordSchema.safeParse('p'.repeat(129)).success).toBe(false);
  });

  it('NFR-402 길이는 code point 수로 센다(D-457)', () => {
    // 이모지 12개는 UTF-16으로 24단위지만 12자다.
    expect(newPasswordSchema.safeParse('😀'.repeat(12)).success).toBe(true);
    expect(newPasswordSchema.safeParse('😀'.repeat(11)).success).toBe(false);
    // 이모지 128개는 UTF-16 256단위지만 128자라 받는다.
    expect(newPasswordSchema.safeParse('😀'.repeat(128)).success).toBe(true);
  });

  it('NFR-402 실패 메시지에 입력값을 넣지 않는다', () => {
    const secret = 'shortsecret';
    const result = newPasswordSchema.safeParse(secret);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).not.toContain(secret);
  });
});
