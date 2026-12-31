// `pnpm owner:create`·`pnpm owner:reset-password` CLI(01 5.4, 12 5.1, D-455). 실제 스크립트를 자식 프로세스로
// fork별 테스트 DB에 돌리고, 만든 계정으로 A-01을 호출한다. 비밀번호는 stdin 첫 줄로 넣는다.
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { getDb } from '@/db/client';
import { sessions, users } from '@/db/schema';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const TSX = resolve('node_modules/.bin/tsx');
// package.json owner:* 스크립트처럼 server-only를 빈 모듈로 푼다(D-698).
const SERVER_ONLY_HOOK = resolve('scripts/register-server-only.mjs');

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

// DATABASE_URL·REDIS_URL은 setupFile이 fork별로 바꾼 값을 그대로 물려준다.
function runCli(script: string, args: string[], stdin: string): Promise<CliResult> {
  return new Promise((done, fail) => {
    const child = spawn(TSX, ['--import', SERVER_ONLY_HOOK, `scripts/${script}`, ...args], {
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    child.on('error', fail);
    child.on('close', (code) => {
      done({ code, stdout, stderr });
    });
    child.stdin.end(stdin);
  });
}

const login = (password: string, ip: string) =>
  loginPost(loginRequest({ loginId: 'owner', password }, { ip }), routeCtx());

let auth: TestAuth;

beforeEach(async () => {
  await getDb().delete(users);
  auth = installTestAuth();
});

afterEach(() => {
  auth.dispose();
});

describe('owner:create', () => {
  it('A-01: pnpm owner:create owner로 만든 계정 로그인 → 200', async () => {
    const created = await runCli('create-owner.ts', ['owner'], `${TEST_OWNER_PASSWORD}\n`);

    expect(created).toMatchObject({ code: 0, stdout: 'owner created: owner\n' });
    expect(created.stdout + created.stderr).not.toContain(TEST_OWNER_PASSWORD);

    const response = await login(TEST_OWNER_PASSWORD, '203.0.113.51');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ user: { loginId: 'owner' } });
    expect(response.headers.get('set-cookie')).toMatch(
      /^nowrite_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; /,
    );
  });

  it('T-106 01 5.4: 소유자가 이미 있으면 종료 코드 1, 두 번째 계정을 만들지 않는다', async () => {
    await auth.service.createOwner('owner', TEST_OWNER_PASSWORD);

    const second = await runCli('create-owner.ts', ['other'], `${TEST_OWNER_PASSWORD}\n`);

    expect(second.code).toBe(1);
    expect(second.stderr).toContain('owner already exists');
    expect(await getDb().select().from(users)).toHaveLength(1);
  });

  it('NFR-402 12 5.1: 11자 비밀번호는 사유만 출력하고 종료 코드 1', async () => {
    const result = await runCli('create-owner.ts', ['owner'], 'short-pass1\n');

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('invalid password');
    expect(result.stderr).not.toContain('short-pass1');
    expect(await getDb().select().from(users)).toHaveLength(0);
  });
});

describe('owner:reset-password', () => {
  it('NFR-402 12 5.1: 재설정하면 기존 세션이 모두 지워지고 새 비밀번호로만 로그인된다', async () => {
    await auth.service.createOwner('owner', TEST_OWNER_PASSWORD);
    expect((await login(TEST_OWNER_PASSWORD, '203.0.113.61')).status).toBe(200);
    expect((await login(TEST_OWNER_PASSWORD, '203.0.113.61')).status).toBe(200);
    const newPassword = 'brand-new-password-2027';

    const result = await runCli('reset-password.ts', ['owner'], `${newPassword}\n`);

    expect(result).toMatchObject({
      code: 0,
      stdout: 'password reset: owner, 2 sessions deleted\n',
    });
    expect(await getDb().select().from(sessions)).toHaveLength(0);
    expect((await login(TEST_OWNER_PASSWORD, '203.0.113.62')).status).toBe(401);
    expect((await login(newPassword, '203.0.113.63')).status).toBe(200);
  });

  it('T-106 12 5.1: 없는 loginId는 종료 코드 1', async () => {
    const result = await runCli('reset-password.ts', ['ghost'], `${TEST_OWNER_PASSWORD}\n`);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('user not found');
  });
});
