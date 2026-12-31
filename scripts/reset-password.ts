// `pnpm owner:reset-password <loginId>`: 비밀번호 해시를 바꾸고 그 사용자 세션을 전부 지운다(12 5.1, D-170).
// 비밀번호는 TTY면 숨김 입력 2회, 아니면 stdin 첫 줄로 받는다(D-455).
import { resetPassword } from '@/server/domain/auth';

import { closeConnections } from './lib/close-connections';
import { runResetPassword } from './lib/owner-cli';
import { readPassword } from './lib/read-password';

// tsx가 CJS로 변환하므로 top-level await 대신 then으로 종료 코드를 정한다.
void runResetPassword(process.argv.slice(2), {
  resetPassword,
  readPassword: () => readPassword(),
  stdout: (line) => {
    console.log(line);
  },
  stderr: (line) => {
    console.error(line);
  },
})
  .finally(closeConnections)
  .then((code) => {
    process.exitCode = code;
  });
