import { describe, expect, it } from 'vitest';

import { UNKNOWN_CLIENT_IP, getClientIp, toInetOrNull } from '@/server/domain/auth/client-ip';

const requestWithHeaders = (headers: Record<string, string>): Request =>
  new Request('http://localhost/api/auth/login', { method: 'POST', headers });

describe('클라이언트 IP(D-452)', () => {
  it('NFR-403 X-Forwarded-For의 마지막 값(리버스 프록시가 붙인 값)을 쓰고 앞쪽 위조 값은 무시한다', () => {
    expect(getClientIp(requestWithHeaders({ 'x-forwarded-for': '203.0.113.7' }))).toBe(
      '203.0.113.7',
    );
    expect(
      getClientIp(
        requestWithHeaders({
          'x-forwarded-for': '1.1.1.1, 10.0.0.1 ,  198.51.100.2 ',
          'x-real-ip': '192.0.2.9',
        }),
      ),
    ).toBe('198.51.100.2');
  });

  it('NFR-403 X-Forwarded-For가 없거나 마지막 값이 비면 X-Real-IP, 둘 다 없으면 unknown이다', () => {
    expect(getClientIp(requestWithHeaders({ 'x-real-ip': ' 192.0.2.9 ' }))).toBe('192.0.2.9');
    expect(
      getClientIp(requestWithHeaders({ 'x-forwarded-for': '1.1.1.1, ', 'x-real-ip': '192.0.2.9' })),
    ).toBe('192.0.2.9');
    expect(getClientIp(requestWithHeaders({}))).toBe(UNKNOWN_CLIENT_IP);
    expect(UNKNOWN_CLIENT_IP).toBe('unknown');
  });

  it('NFR-402 inet에 넣을 수 있는 IPv4·IPv6만 남기고 나머지는 null이다', () => {
    expect(toInetOrNull('203.0.113.7')).toBe('203.0.113.7');
    expect(toInetOrNull('2001:db8::1')).toBe('2001:db8::1');
    expect(toInetOrNull('unknown')).toBeNull();
    expect(toInetOrNull('203.0.113.7:443')).toBeNull();
    expect(toInetOrNull('')).toBeNull();
  });
});
