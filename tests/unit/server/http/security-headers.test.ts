import { describe, expect, it } from 'vitest';

import {
  buildCsp,
  createNonce,
  NONCE_BYTES,
  staticSecurityHeaders,
} from '@/server/http/security-headers';

// 12 5.2 표 원문. {요청별}만 nonce로 바뀐다.
const SPEC_CSP =
  "default-src 'self'; script-src 'self' 'nonce-{요청별}' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

describe('buildCsp', () => {
  it('NFR-406 12 5.2: 운영 CSP는 표 원문과 nonce만 다르다', () => {
    const csp = buildCsp({ nonce: 'abc123==', dev: false });

    expect(csp).toBe(SPEC_CSP.replace('{요청별}', 'abc123=='));
  });

  it("NFR-406: frame-ancestors 'none'과 object-src 'none'을 포함한다", () => {
    const directives = buildCsp({ nonce: 'n', dev: false }).split('; ');

    expect(directives).toContain("frame-ancestors 'none'");
    expect(directives).toContain("object-src 'none'");
  });

  it("NFR-406 D-632: dev에서만 script-src에 'unsafe-eval'을 더한다", () => {
    const prod = buildCsp({ nonce: 'n', dev: false });
    const dev = buildCsp({ nonce: 'n', dev: true });

    expect(prod).not.toContain("'unsafe-eval'");
    expect(dev).toContain("script-src 'self' 'nonce-n' 'strict-dynamic' 'unsafe-eval';");
    expect(dev.replace(" 'unsafe-eval'", '')).toBe(prod);
  });
});

describe('staticSecurityHeaders', () => {
  it('NFR-406 12 5.2: 운영에서는 nosniff·Referrer-Policy·Permissions-Policy·HSTS를 낸다', () => {
    expect(staticSecurityHeaders({ production: true })).toEqual([
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
    ]);
  });

  it('NFR-406 12 5.2: 운영이 아니면 HSTS를 내지 않는다', () => {
    const keys = staticSecurityHeaders({ production: false }).map((h) => h.key);

    expect(keys).toEqual(['X-Content-Type-Options', 'Referrer-Policy', 'Permissions-Policy']);
  });
});

describe('createNonce', () => {
  it('NFR-406 D-632: 16바이트 base64 nonce를 호출마다 새로 만든다', () => {
    const a = createNonce();
    const b = createNonce();

    expect(a).toMatch(BASE64);
    expect(Buffer.from(a, 'base64')).toHaveLength(NONCE_BYTES);
    expect(a).not.toBe(b);
  });
});
