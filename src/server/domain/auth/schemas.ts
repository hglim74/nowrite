// 인증 입력 스키마(7.4). 클라이언트 폼도 import하므로 server-only·Node 모듈을 import하지 않는다.
import { z } from 'zod';

// 07 5.1 `users_login_id_ck`와 같은 규칙. CLI(`owner:create`·`owner:reset-password`) 인자 검증용이다.
export const LOGIN_ID_MIN_LENGTH = 3;
export const LOGIN_ID_MAX_LENGTH = 50;
export const LOGIN_ID_PATTERN = /^[a-z0-9_.-]+$/;

// 12 5.1 비밀번호 길이(code point 수, D-457). password.ts가 이 값을 다시 export한다.
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

// 08 3.1 A-01 본문 그대로. 로그인에서는 길이 규칙을 드러내지 않는다(D-457). 로그인 폼 `maxLength`도 이 값을 쓴다.
export const LOGIN_ID_MAX_INPUT = 100;
export const PASSWORD_MAX_INPUT = 200;

export const loginRequestSchema = z.strictObject({
  loginId: z.string().min(1).max(LOGIN_ID_MAX_INPUT),
  password: z.string().min(1).max(PASSWORD_MAX_INPUT),
});

export type LoginRequest = z.infer<typeof loginRequestSchema>;

// 07 5.1 "(소문자로 저장)". A-01 조회·CLI 저장 전에 같은 함수로 맞춘다(D-567). locale 영향이 없는 toLowerCase다.
export const normalizeLoginId = (value: string): string => value.toLowerCase();

export const loginIdSchema = z
  .string()
  .min(LOGIN_ID_MIN_LENGTH)
  .max(LOGIN_ID_MAX_LENGTH)
  .regex(LOGIN_ID_PATTERN, 'loginId must match ^[a-z0-9_.-]+$');

// 길이는 code point 수로 센다(D-457). 서로게이트 쌍 이모지도 1자다.
const codePointLength = (value: string): number => Array.from(value).length;

export const newPasswordSchema = z
  .string()
  .refine((value) => codePointLength(value) >= PASSWORD_MIN_LENGTH, {
    error: `password must be at least ${String(PASSWORD_MIN_LENGTH)} characters`,
  })
  .refine((value) => codePointLength(value) <= PASSWORD_MAX_LENGTH, {
    error: `password must be at most ${String(PASSWORD_MAX_LENGTH)} characters`,
  });
