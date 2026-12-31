// 통합 테스트 시드 팩토리(14 2.5, T-111). 상태는 도메인 서비스를 통해서만 만든다(DB 상태 컬럼 직접 쓰기 금지).
// 이 파일은 `seedOwner`만 둔다. `seedProject` 같은 도메인 빌더는 각 도메인 작업이 여기에 더한다(15 3.1 T-111).
import { type AuthUser, SESSION_COOKIE_NAME } from '@/server/domain/auth';

import { installTestAuth, TEST_OWNER_PASSWORD, type TestAuth } from './auth';

export interface SeedOwnerOptions {
  // 이미 설치한 테스트 인증을 쓴다. 없으면 새로 설치하고 결과의 auth로 돌려준다(호출자가 dispose).
  auth?: TestAuth;
  loginId?: string;
  password?: string;
}

export interface SeededOwner {
  auth: TestAuth;
  user: AuthUser;
  loginId: string;
  password: string;
  // 다음 요청의 Cookie 헤더 값(`nowrite_session=<token>`)
  cookie: string;
  token: string;
  expiresAt: Date;
}

// 소유자 1명 + 세션 쿠키(14 2.5). 계정은 CLI와 같은 createOwner, 세션은 로그인 서비스로 만든다.
export async function seedOwner({
  auth = installTestAuth(),
  loginId = 'owner',
  password = TEST_OWNER_PASSWORD,
}: SeedOwnerOptions = {}): Promise<SeededOwner> {
  const user = await auth.service.createOwner(loginId, password);
  const { token, expiresAt } = await auth.service.login({
    loginId,
    password,
    ip: '203.0.113.10',
    userAgent: 'vitest',
  });
  return {
    auth,
    user,
    loginId,
    password,
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    token,
    expiresAt,
  };
}
