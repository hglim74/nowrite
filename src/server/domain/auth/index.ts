import 'server-only';

// 인증 도메인 공개 API. 도메인 밖에서는 이 파일과 schemas.ts로만 import한다(01 4장, dependency-cruiser).
import { getAuthService, type LoginInput } from './service';

export { getClientIp } from './client-ip';
export { readSessionToken, SESSION_COOKIE_NAME } from './cookie';
export { LOGIN_FAIL_LIMIT, LOGIN_FAIL_WINDOW_SEC } from './login-limiter';
export { MAX_ACTIVE_SESSIONS } from './repository';
export { loginRedirectPath, requireOwner } from './require-owner';
export {
  type AuthService,
  type AuthServiceDeps,
  createAuthService,
  getAuthService,
  type LoginInput,
  type LoginResult,
} from './service';
export type { AuthUser, SessionUser } from './types';

// 기본 인스턴스에 위임하는 함수. 라우트·withRoute·CLI가 쓴다.
export const login = (input: LoginInput) => getAuthService().login(input);
export const logout = (token: string | null) => getAuthService().logout(token);
export const getSessionUser = (token: string | null) => getAuthService().getSessionUser(token);
export const resolveSession = (request: Pick<Request, 'headers'>) =>
  getAuthService().resolveSession(request);
export const createOwner = (loginId: string, password: string) =>
  getAuthService().createOwner(loginId, password);
export const resetPassword = (loginId: string, password: string) =>
  getAuthService().resetPassword(loginId, password);
export const buildSessionCookie = (token: string, expiresAt: Date) =>
  getAuthService().sessionCookie(token, expiresAt);
export const buildClearedSessionCookie = () => getAuthService().clearedSessionCookie();
