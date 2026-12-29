import net from 'node:net';
import tls from 'node:tls';

import { afterAll, afterEach, describe, expect, it } from 'vitest';

import {
  currentConnect,
  installNetworkGuard,
  isAllowedTarget,
  normalizeTarget,
  uninstallNetworkGuard,
} from '../../helpers/network-guard';

// no-io setupFile이 이미 deny-all로 설치해 두었으므로 원래 connect를 잡으려고 먼저 해제하고, 끝나면 되돌린다.
uninstallNetworkGuard();
const originalConnect = currentConnect();

afterEach(() => {
  uninstallNetworkGuard();
});

afterAll(() => {
  installNetworkGuard('deny-all');
});

describe('normalizeTarget', () => {
  it('14 9.3 connect 인자 형태 (port, host)·옵션·path·URL·정규화 배열 → 같은 대상', () => {
    expect(normalizeTarget([80, 'example.com'])).toEqual({
      kind: 'tcp',
      host: 'example.com',
      port: '80',
    });
    expect(normalizeTarget([5432])).toEqual({ kind: 'tcp', host: 'localhost', port: '5432' });
    expect(normalizeTarget([{ host: 'example.com', port: 443 }])).toEqual({
      kind: 'tcp',
      host: 'example.com',
      port: '443',
    });
    expect(normalizeTarget([{ path: '/tmp/pg.sock' }])).toEqual({
      kind: 'path',
      path: '/tmp/pg.sock',
    });
    expect(normalizeTarget(['/tmp/redis.sock'])).toEqual({ kind: 'path', path: '/tmp/redis.sock' });
    expect(normalizeTarget(['https://api.anthropic.com:443/v1'])).toEqual({
      kind: 'tcp',
      host: 'api.anthropic.com',
      port: '443',
    });
    expect(normalizeTarget([[{ host: 'example.com', port: 80 }, null]])).toEqual({
      kind: 'tcp',
      host: 'example.com',
      port: '80',
    });
  });
});

describe('isAllowedTarget', () => {
  it('14 9.3 network-guard localhost-only → 외부 호스트 차단, 127.0.0.1 허용', () => {
    const mode = 'localhost-only';
    expect(isAllowedTarget([{ host: 'example.com', port: 80 }], mode)).toBe(false);
    expect(isAllowedTarget(['https://api.anthropic.com'], mode)).toBe(false);
    expect(isAllowedTarget([{ host: '127.0.0.1', port: 5432 }], mode)).toBe(true);
    expect(isAllowedTarget([{ host: 'localhost', port: 6380 }], mode)).toBe(true);
    expect(isAllowedTarget([{ host: '::1', port: 5432 }], mode)).toBe(true);
    expect(isAllowedTarget(['http://[::1]:3100/api/health'], mode)).toBe(true);
    expect(isAllowedTarget([{ port: 3100 }], mode)).toBe(true);
    expect(isAllowedTarget([{ path: '/var/run/postgresql/.s.PGSQL.5432' }], mode)).toBe(true);
  });

  it('D-301 network-guard deny-all → localhost·유닉스 소켓도 차단', () => {
    expect(isAllowedTarget([{ host: '127.0.0.1', port: 5432 }], 'deny-all')).toBe(false);
    expect(isAllowedTarget([{ path: '/tmp/pg.sock' }], 'deny-all')).toBe(false);
  });
});

describe('installNetworkGuard', () => {
  it('14 9.3 설치 후 net.connect 외부 호스트 → 실제 연결 없이 동기 예외', () => {
    installNetworkGuard('localhost-only');
    expect(() => net.connect({ host: 'example.com', port: 80 })).toThrow(
      '[network-guard] 차단된 연결: example.com:80',
    );
  });

  it('14 9.3 설치 후 tls.connect 외부 호스트 → 동기 예외', () => {
    installNetworkGuard('localhost-only');
    expect(() => tls.connect({ host: 'example.com', port: 443 })).toThrow(
      '[network-guard] 차단된 연결: example.com:443',
    );
  });

  it('D-301 deny-all 설치 후 net.connect localhost → 동기 예외', () => {
    installNetworkGuard('deny-all');
    expect(() => net.connect(5432, '127.0.0.1')).toThrow(
      '[network-guard] 차단된 연결: 127.0.0.1:5432',
    );
  });

  it('14 9.3 재설치는 모드만 바꾸고, 해제하면 원래 connect로 복원', () => {
    installNetworkGuard('deny-all');
    installNetworkGuard('localhost-only');
    expect(currentConnect()).not.toBe(originalConnect);
    uninstallNetworkGuard();
    expect(currentConnect()).toBe(originalConnect);
  });
});
