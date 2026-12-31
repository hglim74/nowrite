import 'server-only';

// 세션 쿠키(01 5.4). Set-Cookie 문자열을 직접 만들고, Cookie 헤더도 라이브러리 없이 읽는다.
import { SESSION_TOKEN_PATTERN } from './token';

export const SESSION_COOKIE_NAME = 'nowrite_session';

export interface SessionCookieOptions {
  // 운영(`NODE_ENV=production`)에서만 true다(01 9장).
  secure: boolean;
}

const baseAttributes = ({ secure }: SessionCookieOptions): string[] => [
  'Path=/',
  'HttpOnly',
  'SameSite=Lax',
  ...(secure ? ['Secure'] : []),
];

// Max-Age는 Expires보다 우선하므로 둘 다 같은 만료를 가리키게 `now`를 받아 계산한다(시각은 앱 Clock 값).
export const buildSessionCookie = (
  token: string,
  expiresAt: Date,
  options: SessionCookieOptions & { now: Date },
): string => {
  const maxAgeSec = Math.max(0, Math.floor((expiresAt.getTime() - options.now.getTime()) / 1000));
  return [
    `${SESSION_COOKIE_NAME}=${token}`,
    ...baseAttributes(options),
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${String(maxAgeSec)}`,
  ].join('; ');
};

export const buildClearedSessionCookie = (options: SessionCookieOptions): string =>
  [
    `${SESSION_COOKIE_NAME}=`,
    ...baseAttributes(options),
    `Expires=${new Date(0).toUTCString()}`,
    'Max-Age=0',
  ].join('; ');

// 세션 토큰 형식(base64url 43자)이 아니면 DB를 조회하지 않도록 null을 돌려준다.
export const readSessionToken = (request: Pick<Request, 'headers'>): string | null => {
  const header = request.headers.get('cookie');
  if (header === null) return null;
  for (const pair of header.split(';')) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    if (pair.slice(0, eq).trim() !== SESSION_COOKIE_NAME) continue;
    const value = pair.slice(eq + 1).trim();
    return SESSION_TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
};
