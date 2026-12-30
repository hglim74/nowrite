import { describe, expect, it } from 'vitest';

import {
  SESSION_COOKIE_NAME,
  buildClearedSessionCookie,
  buildSessionCookie,
  readSessionToken,
} from '@/server/domain/auth/cookie';
import { generateSessionToken } from '@/server/domain/auth/token';

const now = new Date('2026-12-30T00:00:00.000Z');
const expiresAt = new Date('2027-01-06T00:00:00.000Z');
const requestWithCookie = (cookie?: string): Request =>
  new Request('http://localhost/api/auth/session', {
    headers: cookie === undefined ? {} : { cookie },
  });

describe('세션 쿠키(01 5.4)', () => {
  it('NFR-402 개발 환경 쿠키는 HttpOnly·SameSite=Lax·Path=/이고 Secure가 없다', () => {
    const cookie = buildSessionCookie('tok', expiresAt, { secure: false, now });
    expect(SESSION_COOKIE_NAME).toBe('nowrite_session');
    expect(cookie).toBe(
      'nowrite_session=tok; Path=/; HttpOnly; SameSite=Lax; Expires=Wed, 06 Jan 2027 00:00:00 GMT; Max-Age=604800',
    );
  });

  it('NFR-402 운영 환경 쿠키에는 Secure가 붙는다', () => {
    const cookie = buildSessionCookie('tok', expiresAt, { secure: true, now });
    expect(cookie.split('; ')).toContain('Secure');
  });

  it('NFR-402 만료 쿠키는 값이 비고 Max-Age=0이며 같은 속성을 유지한다', () => {
    expect(buildClearedSessionCookie({ secure: true })).toBe(
      'nowrite_session=; Path=/; HttpOnly; SameSite=Lax; Secure; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0',
    );
  });

  it('NFR-402 이미 지난 만료 시각이면 Max-Age는 음수가 아니라 0이다', () => {
    const cookie = buildSessionCookie('tok', now, { secure: false, now: expiresAt });
    expect(cookie.endsWith('Max-Age=0')).toBe(true);
  });

  it('UNAUTHENTICATED 다른 쿠키와 섞인 Cookie 헤더에서 세션 토큰만 읽는다', () => {
    const token = generateSessionToken();
    expect(readSessionToken(requestWithCookie(`theme=dark; nowrite_session=${token}; a=b`))).toBe(
      token,
    );
    expect(readSessionToken(requestWithCookie(`nowrite_session=${token}`))).toBe(token);
  });

  it('UNAUTHENTICATED 쿠키가 없거나 이름이 다르거나 형식이 틀리면 null이다', () => {
    const token = generateSessionToken();
    expect(readSessionToken(requestWithCookie())).toBeNull();
    expect(readSessionToken(requestWithCookie('theme=dark'))).toBeNull();
    expect(readSessionToken(requestWithCookie(`xnowrite_session=${token}`))).toBeNull();
    expect(readSessionToken(requestWithCookie('nowrite_session='))).toBeNull();
    expect(readSessionToken(requestWithCookie('nowrite_session=short'))).toBeNull();
    expect(readSessionToken(requestWithCookie(`nowrite_session=${token}x`))).toBeNull();
    expect(readSessionToken(requestWithCookie(`nowrite_session=${token.slice(1)}+`))).toBeNull();
  });
});
