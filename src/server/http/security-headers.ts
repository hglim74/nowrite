// 응답 보안 헤더 값(12 5.2, NFR-406, D-632). next.config.ts가 상대 경로로 import하고 proxy와 함께 쓰므로
// Next·env·별칭 import 없이 Web Crypto만 쓰는 순수 모듈로 둔다. next.config.ts는 Next 밖 Node에서 로드되므로
// server-only 가드의 예외다(01 3.3-5, D-698).

export interface HeaderEntry {
  key: string;
  value: string;
}

export interface CspOptions {
  nonce: string;
  // 개발 모드에서만 Next가 eval을 쓰므로 'unsafe-eval'을 더한다(D-632).
  dev: boolean;
}

export const NONCE_BYTES = 16;

// proxy가 요청 헤더로 넘기는 원래 경로(pathname + search). requireOwner가 `/login?next=`에 쓴다(D-638).
export const ORIGINAL_PATH_HEADER = 'x-nowrite-path';

// 12 5.2 표의 지시어 순서를 그대로 따른다.
export function buildCsp({ nonce, dev }: CspOptions): string {
  const scriptSrc = ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"];
  if (dev) scriptSrc.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

export function staticSecurityHeaders({ production }: { production: boolean }): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'same-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ];
  if (production) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }
  return headers;
}

// 요청별 CSP nonce. Node·proxy 런타임 모두에 있는 Web Crypto를 쓴다.
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
