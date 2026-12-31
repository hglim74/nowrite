import { describe, expect, it, vi } from 'vitest';

import { runCreateOwner, runResetPassword } from '../../../scripts/lib/owner-cli';

const PASSWORD = 'correct-horse-battery';

function io(password: string | Error = PASSWORD) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    readPassword: vi.fn(() =>
      password instanceof Error ? Promise.reject(password) : Promise.resolve(password),
    ),
    stdout: (line: string) => out.push(line),
    stderr: (line: string) => err.push(line),
  };
}

describe('owner:create CLI(01 5.4)', () => {
  it('NFR-402 loginId 검증 후 비밀번호를 받아 소유자를 만들고 0을 돌려준다', async () => {
    const deps = io();
    const createOwner = vi.fn(() => Promise.resolve({ id: 'u1', loginId: 'owner' }));
    await expect(runCreateOwner(['owner'], { ...deps, createOwner })).resolves.toBe(0);
    expect(createOwner).toHaveBeenCalledWith('owner', PASSWORD);
    expect(deps.out).toEqual(['owner created: owner']);
    expect(deps.err).toEqual([]);
  });

  it('T-106 대문자 loginId 인자는 소문자로 바꿔 만들고 저장된 값을 출력한다(07 5.1, D-567)', async () => {
    const deps = io();
    const createOwner = vi.fn((loginId: string) => Promise.resolve({ id: 'u1', loginId }));
    await expect(runCreateOwner(['Owner'], { ...deps, createOwner })).resolves.toBe(0);
    expect(createOwner).toHaveBeenCalledWith('owner', PASSWORD);
    expect(deps.out).toEqual(['owner created: owner']);
  });

  it('NFR-402 인자 개수가 다르거나 loginId 규칙(07 5.1)에 어긋나면 비밀번호를 묻지 않고 1', async () => {
    for (const argv of [[], ['a', 'b'], ['Owner!'], ['ab'], ['a'.repeat(51)]]) {
      const deps = io();
      const createOwner = vi.fn();
      await expect(runCreateOwner(argv, { ...deps, createOwner })).resolves.toBe(1);
      expect(deps.readPassword).not.toHaveBeenCalled();
      expect(createOwner).not.toHaveBeenCalled();
      expect(deps.err).toHaveLength(1);
    }
  });

  it('NFR-402 비밀번호 12자 미만·128자 초과는 사유만 출력하고 값은 출력하지 않는다', async () => {
    for (const password of ['short-pass1', 'p'.repeat(129)]) {
      const deps = io(password);
      const createOwner = vi.fn();
      await expect(runCreateOwner(['owner'], { ...deps, createOwner })).resolves.toBe(1);
      expect(createOwner).not.toHaveBeenCalled();
      expect(deps.err.join('\n')).toMatch(/^invalid password: /);
      expect(deps.err.join('\n')).not.toContain(password);
    }
  });

  it('NFR-402 소유자가 이미 있으면 stderr 메시지와 1(D-458)', async () => {
    const deps = io();
    const createOwner = vi.fn(() => Promise.reject(new Error('owner already exists')));
    await expect(runCreateOwner(['owner'], { ...deps, createOwner })).resolves.toBe(1);
    expect(deps.err).toEqual(['error: owner already exists']);
    expect(deps.out).toEqual([]);
  });

  it('NFR-402 비밀번호 입력 실패(불일치·stdin 없음)는 1', async () => {
    const deps = io(new Error('passwords do not match'));
    const createOwner = vi.fn();
    await expect(runCreateOwner(['owner'], { ...deps, createOwner })).resolves.toBe(1);
    expect(deps.err).toEqual(['error: passwords do not match']);
    expect(createOwner).not.toHaveBeenCalled();
  });
});

describe('owner:reset-password CLI(12 5.1)', () => {
  it('NFR-402 비밀번호를 바꾸고 삭제한 세션 수를 출력한다', async () => {
    const deps = io();
    const resetPassword = vi.fn(() => Promise.resolve({ deletedSessions: 3 }));
    await expect(runResetPassword(['owner'], { ...deps, resetPassword })).resolves.toBe(0);
    expect(resetPassword).toHaveBeenCalledWith('owner', PASSWORD);
    expect(deps.out).toEqual(['password reset: owner, 3 sessions deleted']);
  });

  it('NFR-402 없는 loginId는 stderr 메시지와 1', async () => {
    const deps = io();
    const resetPassword = vi.fn(() => Promise.reject(new Error('user not found: nobody')));
    await expect(runResetPassword(['nobody'], { ...deps, resetPassword })).resolves.toBe(1);
    expect(deps.err).toEqual(['error: user not found: nobody']);
  });
});
