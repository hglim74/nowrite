// CLI 비밀번호 입력(D-455). TTY면 에코 없는 프롬프트, TTY가 아니면 stdin 첫 줄을 읽는다.
// 비밀번호는 인자·환경 변수로 받지 않는다(셸 기록·프로세스 목록 노출 방지).
import { createInterface } from 'node:readline';

export interface PasswordInput extends NodeJS.ReadableStream {
  readonly isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
}

export interface PasswordOutput {
  write(chunk: string): unknown;
}

export class PasswordInputError extends Error {
  override readonly name = 'PasswordInputError';
}

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const BACKSPACE = '\u007f';
const CTRL_H = '\b';

// TTY가 아닌 입력에서 첫 줄(끝의 \r 제외)을 읽는다. 줄 없이 끝나면 오류다.
export function readFirstLine(input: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const rl = createInterface({ input, terminal: false });
    let done = false;
    rl.once('line', (line) => {
      done = true;
      rl.close();
      resolve(line.replace(/\r$/, ''));
    });
    rl.once('close', () => {
      if (!done) reject(new PasswordInputError('no password on stdin'));
    });
  });
}

// raw 모드로 한 글자씩 읽어 화면에 아무것도 출력하지 않는다. Enter로 끝, Ctrl+C·Ctrl+D는 취소다.
export function promptHidden(
  input: PasswordInput,
  output: PasswordOutput,
  prompt: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    let value = '';
    output.write(prompt);
    input.setRawMode?.(true);
    input.setEncoding('utf8');
    input.resume();

    const finish = (error: Error | null) => {
      input.removeListener('data', onData);
      input.setRawMode?.(false);
      input.pause();
      output.write('\n');
      if (error === null) resolve(value);
      else reject(error);
    };

    function onData(chunk: string | Buffer) {
      for (const char of String(chunk)) {
        if (char === '\r' || char === '\n') {
          finish(null);
          return;
        }
        if (char === CTRL_C || char === CTRL_D) {
          finish(new PasswordInputError('password input cancelled'));
          return;
        }
        if (char === BACKSPACE || char === CTRL_H) {
          value = Array.from(value).slice(0, -1).join('');
          continue;
        }
        value += char;
      }
    }

    input.on('data', onData);
  });
}

// TTY면 두 번 입력받아 같은지 확인한다(D-455).
export async function readPassword(
  input: PasswordInput = process.stdin,
  output: PasswordOutput = process.stderr,
): Promise<string> {
  if (input.isTTY !== true) return readFirstLine(input);
  const first = await promptHidden(input, output, 'Password: ');
  const second = await promptHidden(input, output, 'Confirm password: ');
  if (first !== second) throw new PasswordInputError('passwords do not match');
  return first;
}
