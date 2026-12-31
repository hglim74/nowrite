// `pnpm check:prompt-version` CLI(10 10.3-1, 15 T-202 완료 조건 3). 임시 git 저장소에 감시 파일을 커밋하고
// 실제 스크립트를 자식 프로세스로 돌려 종료 코드를 확인한다(D-587~D-589).
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const TSX = resolve('node_modules/.bin/tsx');
const SCRIPT = resolve('scripts/check-prompt-version.ts');

const INDEX = 'src/server/llm/prompts/index.ts';
const WRITER_ROLE = 'src/server/llm/prompts/shared/writer-role.ko.ts';
const WUXIA = 'src/server/llm/genre-templates/wuxia.ts';

let repo: string;

const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

function write(path: string, content: string) {
  const full = join(repo, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

function commit(files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) write(path, content);
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD').trim();
}

const index = (version: string) => `export const PROMPT_VERSION = '${version}';\n`;
const wuxia = (n: number, label = '무협') =>
  `export const WUXIA = {\n  id: 'wuxia',\n  version: 'wuxia@${String(n)}',\n  label: '${label}',\n};\n`;

function check(base: string) {
  const result = spawnSync(TSX, [SCRIPT, '--base', base], { cwd: repo, encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

let base: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'nowrite-prompt-version-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
  base = commit(
    {
      [INDEX]: index('20261231.1'),
      [WRITER_ROLE]: "export const WRITER_ROLE_KO = '작가';\n",
      [WUXIA]: wuxia(1),
      'README.md': 'readme\n',
    },
    'base',
  );
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe('check-prompt-version CLI(10 10.3-1)', () => {
  it('10 10.3-1: (a) 프롬프트만 바꾸고 PROMPT_VERSION이 그대로면 종료 코드 1', () => {
    commit({ [WRITER_ROLE]: "export const WRITER_ROLE_KO = '작가 ';\n" }, 'prompt only');
    const result = check(base);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('::error::');
    expect(result.stdout).toContain('PROMPT_VERSION');
  });

  it('10 10.3-1: (b) 프롬프트와 PROMPT_VERSION을 함께 올리면 종료 코드 0', () => {
    commit(
      {
        [WRITER_ROLE]: "export const WRITER_ROLE_KO = '작가 ';\n",
        [INDEX]: index('20261231.2'),
      },
      'prompt and version',
    );
    expect(check(base).code).toBe(0);
  });

  it('D-589: (c) PROMPT_VERSION을 내리면 종료 코드 1', () => {
    commit({ [INDEX]: index('20261230.5') }, 'version down');
    const result = check(base);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain('D-589');
  });

  it('D-146: (d) 장르 템플릿만 바꾸고 version 정수가 그대로면 종료 코드 1', () => {
    commit({ [WUXIA]: wuxia(1, '무협물') }, 'genre only');
    const result = check(base);
    expect(result.code).toBe(1);
    expect(result.stdout).toContain(WUXIA);
  });

  it('10 10.1 D-146: 장르 템플릿 version 정수를 올리면 PROMPT_VERSION 없이 종료 코드 0', () => {
    commit({ [WUXIA]: wuxia(2, '무협물') }, 'genre bump');
    expect(check(base).code).toBe(0);
  });

  it('10 10.1: (e) 감시 밖 파일만 바꾸면 종료 코드 0', () => {
    commit({ 'README.md': 'readme 2\n', 'src/server/llm/client.ts': 'export {};\n' }, 'other');
    expect(check(base).code).toBe(0);
  });

  it('D-587: (f) base에 prompts/index.ts가 없으면 최초 도입으로 종료 코드 0', () => {
    git('rm', '-q', INDEX);
    const empty = commit({}, 'no prompts index');
    commit({ [INDEX]: index('20261231.1'), [WRITER_ROLE]: "export const X = 'y';\n" }, 'introduce');
    expect(check(empty).code).toBe(0);
  });

  it('D-588: 0으로 채운 base SHA는 warning 후 종료 코드 0', () => {
    commit({ [WRITER_ROLE]: "export const WRITER_ROLE_KO = '작가 ';\n" }, 'prompt only');
    const result = check('0000000000000000000000000000000000000000');
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('::warning::');
  });
});
