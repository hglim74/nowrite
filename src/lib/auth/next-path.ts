// 로그인 뒤 이동 경로 검사(11 5.0, NFR-406, D-638). 같은 출처 경로만 그대로 쓰고 나머지는 `/projects`로 바꾼다.
export const DEFAULT_NEXT_PATH = '/projects';

const PROBE_ORIGIN = 'http://nowrite.invalid';

const UNSAFE_CHARS = /[\u0000-\u001f\u007f\\]/;

const isLoginPath = (pathname: string): boolean =>
  pathname === '/login' || pathname.startsWith('/login/');

export const safeNextPath = (raw: string | null | undefined): string => {
  if (raw === null || raw === undefined) return DEFAULT_NEXT_PATH;
  // `//host`·`/\host`는 브라우저가 다른 출처로 해석한다. 역슬래시·제어 문자는 어디에 있든 거부한다.
  if (!raw.startsWith('/') || raw.startsWith('//') || UNSAFE_CHARS.test(raw)) {
    return DEFAULT_NEXT_PATH;
  }
  let url: URL;
  try {
    url = new URL(raw, PROBE_ORIGIN);
  } catch {
    return DEFAULT_NEXT_PATH;
  }
  if (url.origin !== PROBE_ORIGIN) return DEFAULT_NEXT_PATH;
  // 로그인 화면으로 다시 보내면 리다이렉트가 돈다.
  if (isLoginPath(url.pathname)) return DEFAULT_NEXT_PATH;
  return raw;
};
