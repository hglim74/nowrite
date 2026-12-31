// E2E 공용 상수(14 7.1, D-306). playwright.config.ts·global-setup.ts·스펙이 함께 쓴다. @playwright/test를 import하지 않는다.
import { loadTestEnv } from '../helpers/test-env';

export const E2E_PORT = 3100;
export const E2E_BASE_URL = `http://localhost:${String(E2E_PORT)}`;
export const E2E_DB = 'nowrite_e2e';
// 개발 하트비트 키와 분리한 Redis DB 번호
export const E2E_REDIS_DB = '14';

// global-setup이 복제 DB에 시드하는 소유자(T-107). 비밀번호는 12자 이상(12 5.1)이다.
export const E2E_OWNER_LOGIN_ID = 'e2e-owner';
export const E2E_OWNER_PASSWORD = 'e2e-owner-password-123';

export function e2eRedisUrl(): string {
  const url = loadTestEnv().REDIS_URL;
  if (url === undefined) throw new Error('[playwright] 필수 환경 변수가 없습니다: REDIS_URL');
  const parsed = new URL(url);
  parsed.pathname = `/${E2E_REDIS_DB}`;
  return parsed.toString();
}
