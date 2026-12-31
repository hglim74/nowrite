import 'server-only';

// 세션 토큰(01 5.4, NFR-402). 원문은 쿠키에만 두고 DB에는 SHA-256 hex만 저장한다.
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_TOKEN_BYTES = 32;

// 32바이트 base64url(패딩 없음)은 항상 43자다.
export const SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const generateSessionToken = (): string =>
  randomBytes(SESSION_TOKEN_BYTES).toString('base64url');

// 07 5.2 `sessions.token_hash` CHECK(소문자 hex 64자)와 같은 형식이다.
export const hashSessionToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');
