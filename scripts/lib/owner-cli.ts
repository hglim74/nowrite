// `owner:create`·`owner:reset-password` 공통 흐름(01 5.4, 12 5.1). 진입 스크립트는 의존만 넘기고 종료 코드를 받는다.
// 인자·입력 검증 실패와 서비스 오류는 메시지만 stderr에 쓰고 1을 돌려준다(D-458). 비밀번호 값은 출력하지 않는다.
import type { z } from 'zod';

import { loginIdSchema, newPasswordSchema, normalizeLoginId } from '@/server/domain/auth/schemas';

export interface OwnerCliIo {
  readPassword: () => Promise<string>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

export interface CreateOwnerCliDeps extends OwnerCliIo {
  createOwner: (loginId: string, password: string) => Promise<{ loginId: string }>;
}

export interface ResetPasswordCliDeps extends OwnerCliIo {
  resetPassword: (loginId: string, password: string) => Promise<{ deletedSessions: number }>;
}

const issueMessages = (error: z.ZodError): string => error.issues.map((i) => i.message).join('; ');

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// 인자 소문자 변환·검증(07 5.1, D-567) → 비밀번호 입력·검증 → 실행 순서. 처음 실패한 단계에서 멈춘다.
async function runOwnerCommand(
  command: string,
  argv: readonly string[],
  io: OwnerCliIo,
  execute: (loginId: string, password: string) => Promise<string>,
): Promise<number> {
  if (argv.length !== 1) {
    io.stderr(`usage: pnpm ${command} <loginId>`);
    return 1;
  }
  const loginId = loginIdSchema.safeParse(normalizeLoginId(argv[0] ?? ''));
  if (!loginId.success) {
    io.stderr(`invalid loginId: ${issueMessages(loginId.error)}`);
    return 1;
  }
  try {
    const password = newPasswordSchema.safeParse(await io.readPassword());
    if (!password.success) {
      io.stderr(`invalid password: ${issueMessages(password.error)}`);
      return 1;
    }
    io.stdout(await execute(loginId.data, password.data));
    return 0;
  } catch (error) {
    io.stderr(`error: ${errorMessage(error)}`);
    return 1;
  }
}

export function runCreateOwner(argv: readonly string[], deps: CreateOwnerCliDeps): Promise<number> {
  return runOwnerCommand('owner:create', argv, deps, async (loginId, password) => {
    const owner = await deps.createOwner(loginId, password);
    return `owner created: ${owner.loginId}`;
  });
}

export function runResetPassword(
  argv: readonly string[],
  deps: ResetPasswordCliDeps,
): Promise<number> {
  return runOwnerCommand('owner:reset-password', argv, deps, async (loginId, password) => {
    const { deletedSessions } = await deps.resetPassword(loginId, password);
    return `password reset: ${loginId}, ${String(deletedSessions)} sessions deleted`;
  });
}
