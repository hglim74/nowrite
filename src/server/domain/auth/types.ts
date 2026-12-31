import 'server-only';

// 인증 도메인 공개 타입(08 3.1 A-01·A-03 응답의 원천).

export interface AuthUser {
  id: string;
  loginId: string;
}

// 쿠키 토큰으로 찾은 유효 세션. withRoute `Session`(D-451)과 같은 모양이다.
export interface SessionUser {
  sessionId: string;
  ownerId: string;
  loginId: string;
  expiresAt: Date;
}
