// `pnpm check:prompt-version [--base <sha>]`: CI 6단계 프롬프트 통제(10 10.3-1, 01 7.9).
// 감시 경로가 바뀌었는데 PROMPT_VERSION이나 장르 템플릿 version이 그대로면 종료 코드 1이다(D-587~D-589).
// 버전은 git이 돌려준 소스 텍스트에서 정규식으로만 읽고 base 쪽 코드는 실행하지 않는다.
import { execFileSync } from 'node:child_process';

import { type PromptVersionGit, runCheckPromptVersion } from './lib/prompt-version';

const git = (args: string[]): string =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const deps: PromptVersionGit = {
  mergeBase: () => git(['merge-base', 'origin/main', 'HEAD']).trim(),
  // rename은 옛 경로와 새 경로를 둘 다 보도록 끈다.
  changedFiles: (base) =>
    git(['diff', '--name-only', '--no-renames', `${base}...HEAD`])
      .split('\n')
      .filter((line) => line !== ''),
  showFile: (rev, path) => {
    try {
      return git(['show', `${rev}:${path}`]);
    } catch {
      return null;
    }
  },
};

process.exitCode = runCheckPromptVersion(process.argv.slice(2), deps, {
  stdout: (line) => {
    console.log(line);
  },
  stderr: (line) => {
    console.error(line);
  },
});
