import 'server-only';

// 페이지용 소유자 확인(01 3장, 11 2.1, NFR-401, D-638). `(app)/layout.tsx`가 부른다.
// API는 withRoute 세션 해석기(D-451)를 쓰고, 이 함수는 서버 컴포넌트에서 무세션이면 `/login`으로 보낸다.
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';

import { ORIGINAL_PATH_HEADER } from '@/server/http/security-headers';

import { readSessionToken } from './cookie';
import { getAuthService } from './service';
import type { SessionUser } from './types';

const DEFAULT_NEXT_PATH = '/projects';

export const loginRedirectPath = (originalPath: string | null): string =>
  `/login?next=${encodeURIComponent(originalPath ?? DEFAULT_NEXT_PATH)}`;

export async function requireOwner(): Promise<SessionUser> {
  const requestHeaders = await headers();
  // 쿠키가 없거나 토큰 형식이 아니면 DB를 조회하지 않는다(E2E 준비 확인이 DB 복제 전에 와도 안전, D-312).
  const token = readSessionToken({ headers: requestHeaders });
  const session = token === null ? null : await getAuthService().getSessionUser(token);
  if (session !== null) return session;
  redirect(loginRedirectPath(requestHeaders.get(ORIGINAL_PATH_HEADER)));
}
