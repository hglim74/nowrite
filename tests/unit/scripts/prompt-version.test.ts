import { describe, expect, it } from 'vitest';

import {
  evaluatePromptVersion,
  extractGenreVersion,
  extractPromptVersion,
  isMissingBase,
  isPromptWatchedPath,
  parsePromptVersion,
  type PromptVersionGit,
  type PromptVersionSide,
  runCheckPromptVersion,
} from '../../../scripts/lib/prompt-version';

const WUXIA = 'src/server/llm/genre-templates/wuxia.ts';

const side = (
  promptVersion: string | null,
  genreVersions: Record<string, number> = {},
): PromptVersionSide => ({ promptVersion, genreVersions });

describe('감시 경로(10 10.1, D-587)', () => {
  it.each([
    'src/server/llm/prompts/shared/writer-role.ko.ts',
    'src/server/llm/prompts/index.ts',
    'src/server/llm/output-schemas/episode.ts',
    'src/server/llm/parse/markers.ts',
    'src/server/llm/caching.ts',
    'src/server/llm/system-block-sources.ts',
    'tests/prompts/__snapshots__/render/system-a/write.txt',
  ])('10 10.1: %s는 감시 경로다', (path) => {
    expect(isPromptWatchedPath(path)).toBe(true);
  });

  it.each([
    'src/server/llm/client.ts',
    'src/server/llm/genre-templates/wuxia.ts',
    'src/server/llm/caching.test.ts',
    'tests/prompts/render.snapshot.test.ts',
    'src/server/llm/prompts-old/index.ts',
  ])('10 10.1: %s는 감시 경로가 아니다', (path) => {
    expect(isPromptWatchedPath(path)).toBe(false);
  });
});

describe('소스 텍스트에서 버전 읽기(D-588)', () => {
  it('D-588: PROMPT_VERSION 상수 값을 읽는다', () => {
    expect(extractPromptVersion("export const PROMPT_VERSION = '20261231.2';\n")).toBe(
      '20261231.2',
    );
    expect(extractPromptVersion('export const OTHER = 1;')).toBeNull();
  });

  it('D-146: 장르 템플릿 version 정수부를 읽는다', () => {
    expect(extractGenreVersion("    version: 'romance_fantasy@12',\n")).toBe(12);
    expect(extractGenreVersion('export function guidance() {}')).toBeNull();
  });

  it("D-589: 'YYYYMMDD.n' 형식만 받는다", () => {
    expect(parsePromptVersion('20261231.10')).toEqual([20261231, 10]);
    expect(parsePromptVersion('2026-12-31.1')).toBeNull();
    expect(parsePromptVersion('20261231')).toBeNull();
  });

  it('D-588: 빈 base와 0으로 채운 SHA는 base 없음이다', () => {
    expect(isMissingBase(undefined)).toBe(true);
    expect(isMissingBase('')).toBe(true);
    expect(isMissingBase('0000000000000000000000000000000000000000')).toBe(true);
    expect(isMissingBase('c0111d4')).toBe(false);
  });
});

describe('evaluatePromptVersion(10 10.3-1)', () => {
  const prompt = ['src/server/llm/prompts/shared/writer-role.ko.ts'];

  it('10 10.3-1: 감시 경로가 바뀌고 PROMPT_VERSION이 그대로면 실패한다', () => {
    const result = evaluatePromptVersion({
      changedFiles: prompt,
      base: side('20261231.1'),
      head: side('20261231.1'),
    });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain('PROMPT_VERSION');
  });

  it('D-589: 같은 날 n이 오르거나 날짜가 오르면 통과한다', () => {
    for (const head of ['20261231.2', '20270101.1']) {
      expect(
        evaluatePromptVersion({ changedFiles: prompt, base: side('20261231.1'), head: side(head) })
          .ok,
      ).toBe(true);
    }
  });

  it('D-589: 값이 바뀌었어도 작아지면 실패한다', () => {
    for (const head of ['20261230.9', '20261231.0']) {
      expect(
        evaluatePromptVersion({ changedFiles: prompt, base: side('20261231.1'), head: side(head) })
          .ok,
      ).toBe(false);
    }
  });

  it('D-589: head 값이 형식에 맞지 않거나 없으면 실패한다', () => {
    for (const head of ['2026.1', null]) {
      expect(
        evaluatePromptVersion({ changedFiles: prompt, base: side('20261231.1'), head: side(head) })
          .ok,
      ).toBe(false);
    }
  });

  it('D-587: base에 PROMPT_VERSION이 없으면 최초 도입으로 통과한다', () => {
    expect(
      evaluatePromptVersion({ changedFiles: prompt, base: side(null), head: side('20261231.1') })
        .ok,
    ).toBe(true);
  });

  it('10 10.1: 감시 밖 파일만 바뀌면 PROMPT_VERSION을 보지 않는다', () => {
    expect(
      evaluatePromptVersion({
        changedFiles: ['src/server/llm/client.ts', 'README.md'],
        base: side('20261231.1'),
        head: side('20261231.1'),
      }).ok,
    ).toBe(true);
  });

  it('10 10.1 D-146: 장르 템플릿만 바뀌면 version 정수 증가만 요구한다', () => {
    expect(
      evaluatePromptVersion({
        changedFiles: [WUXIA],
        base: side('20261231.1', { [WUXIA]: 1 }),
        head: side('20261231.1', { [WUXIA]: 2 }),
      }),
    ).toEqual({ ok: true, errors: [] });
  });

  it('D-146: 장르 템플릿 파일이 바뀌고 version 정수가 그대로면 실패한다', () => {
    const result = evaluatePromptVersion({
      changedFiles: [WUXIA],
      base: side('20261231.1', { [WUXIA]: 1 }),
      head: side('20261231.1', { [WUXIA]: 1 }),
    });
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toContain(WUXIA);
  });

  it('D-146: version이 없는 장르 디렉터리 파일과 새 장르 파일은 비교하지 않는다', () => {
    expect(
      evaluatePromptVersion({
        changedFiles: ['src/server/llm/genre-templates/guidance.ts', WUXIA],
        base: side('20261231.1'),
        head: side('20261231.1', { [WUXIA]: 1 }),
      }).ok,
    ).toBe(true);
  });

  it('10 10.1: 프롬프트와 장르 템플릿이 함께 바뀌면 두 위반을 모두 알린다', () => {
    const result = evaluatePromptVersion({
      changedFiles: [...prompt, WUXIA],
      base: side('20261231.1', { [WUXIA]: 1 }),
      head: side('20261231.1', { [WUXIA]: 1 }),
    });
    expect(result.errors).toHaveLength(2);
  });
});

describe('runCheckPromptVersion(D-588)', () => {
  function fakeGit(files: Record<string, Record<string, string>>, changed: string[]) {
    const calls: string[] = [];
    const git: PromptVersionGit = {
      mergeBase: () => {
        calls.push('merge-base');
        return 'base';
      },
      changedFiles: (base) => {
        calls.push(`diff ${base}`);
        return changed;
      },
      showFile: (rev, path) => files[rev]?.[path] ?? null,
    };
    return { git, calls };
  }

  function run(argv: string[], git: PromptVersionGit) {
    const out: string[] = [];
    const err: string[] = [];
    const code = runCheckPromptVersion(argv, git, {
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    });
    return { code, out, err };
  }

  const index = (v: string) => `export const PROMPT_VERSION = '${v}';\n`;
  const PROMPT_INDEX = 'src/server/llm/prompts/index.ts';

  it('D-588: --base가 없으면 merge-base를 기준으로 비교한다', () => {
    const { git, calls } = fakeGit(
      {
        base: { [PROMPT_INDEX]: index('20261231.1') },
        HEAD: { [PROMPT_INDEX]: index('20261231.1') },
      },
      [PROMPT_INDEX],
    );
    const result = run([], git);
    expect(calls).toEqual(['merge-base', 'diff base']);
    expect(result.code).toBe(1);
    expect(result.out[0]).toMatch(/^::error::/);
  });

  it('D-588: --base <sha>와 --base=<sha>를 받는다', () => {
    const { git, calls } = fakeGit(
      {
        abc: { [PROMPT_INDEX]: index('20261231.1') },
        HEAD: { [PROMPT_INDEX]: index('20261231.2') },
      },
      [PROMPT_INDEX],
    );
    expect(run(['--base', 'abc'], git).code).toBe(0);
    expect(run(['--base=abc'], git).code).toBe(0);
    expect(calls).toEqual(['diff abc', 'diff abc']);
  });

  it('D-588: 0으로 채운 SHA나 빈 base는 warning 후 통과한다', () => {
    const { git, calls } = fakeGit({}, [PROMPT_INDEX]);
    for (const base of ['0000000000000000000000000000000000000000', '']) {
      const result = run(['--base', base], git);
      expect(result.code).toBe(0);
      expect(result.out[0]).toMatch(/^::warning::/);
    }
    expect(calls).toEqual([]);
  });

  it('D-588: 알 수 없는 인자는 사용법을 쓰고 1을 돌려준다', () => {
    const { git } = fakeGit({}, []);
    const result = run(['--head', 'x'], git);
    expect(result.code).toBe(1);
    expect(result.err[0]).toContain('usage');
  });

  it('D-588: git 명령이 실패하면 ::error::를 쓰고 1을 돌려준다', () => {
    const git: PromptVersionGit = {
      mergeBase: () => {
        throw new Error('no origin/main');
      },
      changedFiles: () => [],
      showFile: () => null,
    };
    const result = run([], git);
    expect(result.code).toBe(1);
    expect(result.out[0]).toContain('no origin/main');
  });
});
