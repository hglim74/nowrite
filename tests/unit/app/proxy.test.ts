import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { config, NONCE_HEADER, ORIGINAL_PATH_HEADER, proxy } from '@/proxy';

// NextResponse.next({ request: { headers } })는 바뀐 요청 헤더를 x-middleware-request-* 응답 헤더로 넘긴다.
const forwarded = (response: Response, name: string) =>
  response.headers.get(`x-middleware-request-${name.toLowerCase()}`);

describe('proxy', () => {
  it('NFR-406 D-632: 응답 CSP와 요청 헤더 CSP·x-nonce가 같은 nonce를 쓴다', () => {
    const response = proxy(new NextRequest('http://localhost:3000/login'));

    const csp = response.headers.get('Content-Security-Policy');
    const nonce = forwarded(response, NONCE_HEADER) ?? '';
    expect(nonce).not.toBe('');
    expect(csp).toContain(`'nonce-${nonce}'`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(forwarded(response, 'Content-Security-Policy')).toBe(csp);
  });

  it('NFR-406: 요청마다 nonce가 바뀐다', () => {
    const first = proxy(new NextRequest('http://localhost:3000/'));
    const second = proxy(new NextRequest('http://localhost:3000/'));

    expect(forwarded(first, NONCE_HEADER)).not.toBe(forwarded(second, NONCE_HEADER));
  });

  it('NFR-401 D-638: x-nowrite-path에 경로와 쿼리를 넘긴다', () => {
    const response = proxy(new NextRequest('http://localhost:3000/projects/x?a=1&b=2'));

    expect(forwarded(response, ORIGINAL_PATH_HEADER)).toBe('/projects/x?a=1&b=2');
  });

  it('NFR-406 D-632: matcher는 정적 자산만 빼고 API·페이지를 포함한다', () => {
    expect(config.matcher).toHaveLength(1);
    const { source, missing } = config.matcher[0] ?? { source: '', missing: [] };
    const matches = (path: string) => new RegExp(`^${source}$`).test(path);

    expect(matches('/_next/static/chunks/x.js')).toBe(false);
    expect(matches('/_next/image')).toBe(false);
    expect(matches('/favicon.ico')).toBe(false);
    expect(matches('/api/health')).toBe(true);
    expect(matches('/login')).toBe(true);
    expect(matches('/')).toBe(true);
    expect(missing.map(({ key }) => key)).toEqual(['next-router-prefetch', 'purpose']);
  });
});
