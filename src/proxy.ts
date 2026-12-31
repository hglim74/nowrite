// 요청별 CSP nonce를 만드는 Next 16 proxy(12 5.2, NFR-406, D-632).
// Next는 요청 헤더의 CSP에서 nonce를 읽어 SSR 스크립트에 붙이므로 요청·응답 양쪽에 같은 CSP를 넣는다.
import { type NextRequest, NextResponse } from 'next/server';

import { buildCsp, createNonce, ORIGINAL_PATH_HEADER } from '@/server/http/security-headers';

export { ORIGINAL_PATH_HEADER };
export const NONCE_HEADER = 'x-nonce';

export function proxy(request: NextRequest): NextResponse {
  const nonce = createNonce();
  const csp = buildCsp({ nonce, dev: process.env.NODE_ENV === 'development' });

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('Content-Security-Policy', csp);
  requestHeaders.set(NONCE_HEADER, nonce);
  requestHeaders.set(ORIGINAL_PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

// Next 가이드 형식에서 api 제외만 뺐다. API 응답에도 CSP를 붙인다(D-632).
export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
