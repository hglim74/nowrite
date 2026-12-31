import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SessionUser } from '@/server/domain/auth';
import { loginRedirectPath, requireOwner } from '@/server/domain/auth/require-owner';

// next/headers·next/navigation은 요청 범위 밖에서 쓸 수 없으므로 대체한다.
// redirect는 Next처럼 예외를 던져 흐름을 끊는다.
const next = vi.hoisted(() => ({
  headers: vi.fn<() => Promise<Headers>>(),
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));
vi.mock('next/headers', () => ({ headers: next.headers }));
vi.mock('next/navigation', () => ({ redirect: next.redirect }));

// 기본 서비스 인스턴스(DB·Redis)는 만들지 않는다.
const service = vi.hoisted(() => ({ getSessionUser: vi.fn() }));
const getAuthService = vi.hoisted(() => vi.fn(() => service));
vi.mock('@/server/domain/auth/service', () => ({ getAuthService }));

const TOKEN = 'a'.repeat(43);
const SESSION: SessionUser = {
  sessionId: '0194d6f2-0000-7000-8000-0000000000a1',
  ownerId: '0194d6f2-0000-7000-8000-0000000000aa',
  loginId: 'owner',
  expiresAt: new Date('2027-01-06T00:00:00.000Z'),
};

const withRequest = (init: Record<string, string>) => {
  next.headers.mockResolvedValue(new Headers(init));
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('requireOwner(01 3장, 11 2.1)', () => {
  it('NFR-401 D-638: 쿠키 없음 → DB 조회 없이 /login?next=<원래 경로> 리다이렉트', async () => {
    withRequest({ 'x-nowrite-path': '/projects/x?a=1' });

    await expect(requireOwner()).rejects.toThrow('NEXT_REDIRECT');

    expect(next.redirect).toHaveBeenCalledWith('/login?next=%2Fprojects%2Fx%3Fa%3D1');
    expect(getAuthService).not.toHaveBeenCalled();
  });

  it('NFR-401 D-638: 토큰 형식이 아닌 쿠키 → DB 조회 없이 리다이렉트', async () => {
    withRequest({ cookie: 'nowrite_session=short', 'x-nowrite-path': '/projects' });

    await expect(requireOwner()).rejects.toThrow('NEXT_REDIRECT');

    expect(next.redirect).toHaveBeenCalledWith('/login?next=%2Fprojects');
    expect(getAuthService).not.toHaveBeenCalled();
  });

  it('NFR-401: 무효·만료 세션 → 리다이렉트', async () => {
    withRequest({ cookie: `nowrite_session=${TOKEN}`, 'x-nowrite-path': '/projects' });
    service.getSessionUser.mockResolvedValue(null);

    await expect(requireOwner()).rejects.toThrow('NEXT_REDIRECT');

    expect(service.getSessionUser).toHaveBeenCalledWith(TOKEN);
    expect(next.redirect).toHaveBeenCalledWith('/login?next=%2Fprojects');
  });

  it('NFR-401: 유효 세션 → SessionUser 반환, 리다이렉트 없음', async () => {
    withRequest({ cookie: `other=1; nowrite_session=${TOKEN}` });
    service.getSessionUser.mockResolvedValue(SESSION);

    await expect(requireOwner()).resolves.toEqual(SESSION);

    expect(next.redirect).not.toHaveBeenCalled();
  });

  it('NFR-401 D-638: 원래 경로 헤더가 없으면 next는 /projects', () => {
    expect(loginRedirectPath(null)).toBe('/login?next=%2Fprojects');
  });
});
