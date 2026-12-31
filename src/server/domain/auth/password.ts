import 'server-only';

// 비밀번호 해시(12 5.1, NFR-402). argon2id 파라미터는 라이브러리 기본값에 기대지 않고 상수로 고정한다(D-456).
import { hash, verify, type Algorithm, type Options } from '@node-rs/argon2';

// 12 5.1 비밀번호 길이. 원본과 검증(newPasswordSchema)은 schemas.ts에 있다.
export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './schemas';

// Algorithm은 ambient const enum이라 isolatedModules에서 멤버를 참조할 수 없다. Argon2id = 2.
// eslint-disable-next-line @typescript-eslint/no-unsafe-enum-assignment -- const enum 값을 리터럴로 쓴다
const ARGON2ID = 2 as Algorithm;

export const ARGON2_OPTIONS = {
  algorithm: ARGON2ID,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const satisfies Options;

export const hashPassword = (plain: string): Promise<string> => hash(plain, ARGON2_OPTIONS);

// 비밀번호가 맞으면 true. 저장된 해시가 PHC 형식이 아니면 숨기지 않고 예외를 그대로 던진다(7.3).
export const verifyPassword = (passwordHash: string, plain: string): Promise<boolean> =>
  verify(passwordHash, plain);
