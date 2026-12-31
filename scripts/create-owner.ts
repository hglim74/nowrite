// `pnpm owner:create <loginId>`: 단일 소유자 계정을 만든다(01 5.4). 이미 1명 있으면 종료 코드 1.
// 비밀번호는 TTY면 숨김 입력 2회, 아니면 stdin 첫 줄로 받는다(D-455).
import { createOwner } from '@/server/domain/auth';

import { closeConnections } from './lib/close-connections';
import { runCreateOwner } from './lib/owner-cli';
import { readPassword } from './lib/read-password';

// tsx가 CJS로 변환하므로 top-level await 대신 then으로 종료 코드를 정한다.
void runCreateOwner(process.argv.slice(2), {
  createOwner,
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
