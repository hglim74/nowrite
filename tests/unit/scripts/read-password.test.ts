import { PassThrough, Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import {
  PasswordInputError,
  promptHidden,
  readFirstLine,
  readPassword,
} from '../../../scripts/lib/read-password';

function fakeTty(chunks: string[]) {
  const stream = new PassThrough() as PassThrough & {
    isTTY: boolean;
    rawModes: boolean[];
    setRawMode: (mode: boolean) => void;
  };
  stream.isTTY = true;
  stream.rawModes = [];
  stream.setRawMode = (mode) => stream.rawModes.push(mode);
  // 프롬프트가 리스너를 단 뒤에 입력이 오도록 한 틱 미룬다.
  setImmediate(() => {
    for (const chunk of chunks) stream.write(chunk);
  });
  return stream;
}

function captureOutput() {
  const written: string[] = [];
  return { written, write: (chunk: string) => written.push(chunk) };
}

describe('CLI 비밀번호 입력(D-455)', () => {
  it('NFR-402 TTY가 아니면 stdin 첫 줄만 읽고 \\r을 뗀다', async () => {
    await expect(readFirstLine(Readable.from(['pass-word-123\r\nsecond\n']))).resolves.toBe(
      'pass-word-123',
    );
    await expect(readPassword(Readable.from(['no-newline-pass']))).resolves.toBe('no-newline-pass');
  });

  it('NFR-402 stdin이 비어 있으면 PasswordInputError', async () => {
    await expect(readFirstLine(Readable.from([]))).rejects.toBeInstanceOf(PasswordInputError);
  });

  it('NFR-402 TTY 프롬프트는 입력 문자를 출력하지 않고 백스페이스를 반영하며 raw 모드를 되돌린다', async () => {
    const input = fakeTty(['secret', 'x\u007f', '!\r']);
    const output = captureOutput();
    await expect(promptHidden(input, output, 'Password: ')).resolves.toBe('secret!');
    expect(output.written.join('')).toBe('Password: \n');
    expect(input.rawModes).toEqual([true, false]);
  });

  it('NFR-402 TTY 프롬프트에서 Ctrl+C는 취소 오류', async () => {
    const input = fakeTty(['abc\u0003']);
    await expect(promptHidden(input, captureOutput(), 'Password: ')).rejects.toThrow(
      'password input cancelled',
    );
    expect(input.rawModes).toEqual([true, false]);
  });

  it('NFR-402 TTY에서는 두 번 입력받아 같으면 돌려주고 다르면 오류', async () => {
    const same = fakeTty(['long-password-1\r']);
    setImmediate(() => setImmediate(() => same.write('long-password-1\r')));
    await expect(readPassword(same, captureOutput())).resolves.toBe('long-password-1');

    const diff = fakeTty(['long-password-1\r']);
    setImmediate(() => setImmediate(() => diff.write('long-password-2\r')));
    await expect(readPassword(diff, captureOutput())).rejects.toThrow('passwords do not match');
  });
});
