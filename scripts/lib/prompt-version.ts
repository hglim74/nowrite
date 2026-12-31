// `check-prompt-version` 판정 로직(10 10.1·10.3-1). git 호출 없이 변경 파일 목록과 양쪽 버전 값만으로 판정한다.
// 감시 경로는 D-587, 증가 규칙은 D-589, 장르 템플릿 version은 D-146을 따른다.

export const PROMPT_INDEX_PATH = 'src/server/llm/prompts/index.ts';
export const GENRE_TEMPLATE_DIR = 'src/server/llm/genre-templates/';

// 바뀌면 PROMPT_VERSION 증가가 필요한 경로(D-587). 끝이 '/'면 그 아래 전부, 아니면 파일 하나다.
export const PROMPT_WATCH_PATHS: readonly string[] = [
  'src/server/llm/prompts/',
  'src/server/llm/output-schemas/',
  'src/server/llm/parse/',
  'src/server/llm/caching.ts',
  'src/server/llm/system-block-sources.ts',
  'tests/prompts/__snapshots__/',
];

const PROMPT_VERSION_FORMAT = /^(\d{8})\.(\d+)$/;
const PROMPT_VERSION_SOURCE = /export const PROMPT_VERSION\s*=\s*'([^']*)'/;
const GENRE_VERSION_SOURCE = /\bversion:\s*'[a-z_]+@(\d+)'/;

export interface PromptVersionSide {
  // prompts/index.ts가 없거나 상수를 찾지 못하면 null.
  promptVersion: string | null;
  // 장르 템플릿 파일 경로 → version 정수부. `version: '<genre>@n'`이 있는 파일만 담는다.
  genreVersions: Readonly<Record<string, number>>;
}

export interface PromptVersionInput {
  changedFiles: readonly string[];
  base: PromptVersionSide;
  head: PromptVersionSide;
}

export interface PromptVersionResult {
  ok: boolean;
  errors: string[];
}

export function isPromptWatchedPath(path: string): boolean {
  return PROMPT_WATCH_PATHS.some((watch) =>
    watch.endsWith('/') ? path.startsWith(watch) : path === watch,
  );
}

export function isGenreTemplateCandidate(path: string): boolean {
  return path.startsWith(GENRE_TEMPLATE_DIR) && path.endsWith('.ts');
}

export function extractPromptVersion(source: string): string | null {
  return PROMPT_VERSION_SOURCE.exec(source)?.[1] ?? null;
}

export function extractGenreVersion(source: string): number | null {
  const match = GENRE_VERSION_SOURCE.exec(source);
  return match?.[1] === undefined ? null : Number(match[1]);
}

// 'YYYYMMDD.n' → [날짜, n]. 형식이 아니면 null.
export function parsePromptVersion(value: string): [number, number] | null {
  const match = PROMPT_VERSION_FORMAT.exec(value);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return [Number(match[1]), Number(match[2])];
}

function checkPromptVersion(base: string | null, head: string | null): string[] {
  // base에 상수가 없으면 최초 도입이다(D-587).
  if (base === null) return [];
  if (head === null) {
    return [`${PROMPT_INDEX_PATH}에서 PROMPT_VERSION을 찾지 못했습니다.`];
  }
  const headParsed = parsePromptVersion(head);
  if (headParsed === null) {
    return [`PROMPT_VERSION '${head}'이 'YYYYMMDD.n' 형식이 아닙니다.`];
  }
  if (head === base) {
    return [
      `프롬프트 감시 경로가 바뀌었는데 PROMPT_VERSION이 '${base}' 그대로입니다. ${PROMPT_INDEX_PATH}의 값을 올리세요(10 10.1).`,
    ];
  }
  const baseParsed = parsePromptVersion(base);
  if (baseParsed === null) return [];
  const [headDate, headN] = headParsed;
  const [baseDate, baseN] = baseParsed;
  if (headDate < baseDate || (headDate === baseDate && headN <= baseN)) {
    return [`PROMPT_VERSION '${head}'이 base '${base}'보다 커야 합니다(D-589).`];
  }
  return [];
}

function checkGenreVersion(path: string, base: number | undefined, head: number | undefined) {
  // 새 장르 파일이거나 삭제된 파일이면 비교할 값이 없다.
  if (base === undefined || head === undefined) return [];
  if (head > base) return [];
  return [
    `장르 템플릿 ${path}이 바뀌었는데 version 정수가 ${String(base)}에서 ${String(head)}입니다. 정수를 올리세요(10 10.1, D-146).`,
  ];
}

export function evaluatePromptVersion(input: PromptVersionInput): PromptVersionResult {
  const errors: string[] = [];
  if (input.changedFiles.some(isPromptWatchedPath)) {
    errors.push(...checkPromptVersion(input.base.promptVersion, input.head.promptVersion));
  }
  for (const path of input.changedFiles) {
    if (!isGenreTemplateCandidate(path)) continue;
    errors.push(
      ...checkGenreVersion(path, input.base.genreVersions[path], input.head.genreVersions[path]),
    );
  }
  return { ok: errors.length === 0, errors };
}

// 0으로만 채운 SHA는 push 이벤트의 새 브랜치 `before` 값이다(D-588).
export function isMissingBase(base: string | undefined): boolean {
  return base === undefined || base.trim() === '' || /^0+$/.test(base.trim());
}

export interface PromptVersionGit {
  mergeBase: () => string;
  changedFiles: (base: string) => string[];
  // 파일이 없으면 null.
  showFile: (rev: string, path: string) => string | null;
}

export interface PromptVersionCliIo {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

function readSide(git: PromptVersionGit, rev: string, files: readonly string[]): PromptVersionSide {
  const index = git.showFile(rev, PROMPT_INDEX_PATH);
  const genreVersions: Record<string, number> = {};
  for (const path of files.filter(isGenreTemplateCandidate)) {
    const source = git.showFile(rev, path);
    const version = source === null ? null : extractGenreVersion(source);
    if (version !== null) genreVersions[path] = version;
  }
  return { promptVersion: index === null ? null : extractPromptVersion(index), genreVersions };
}

function parseBaseArg(argv: readonly string[]): { base?: string } | { error: string } {
  if (argv.length === 0) return {};
  if (argv.length === 2 && argv[0] === '--base') return { base: argv[1] ?? '' };
  const inline = argv.length === 1 ? /^--base=(.*)$/.exec(argv[0] ?? '') : null;
  if (inline) return { base: inline[1] ?? '' };
  return { error: 'usage: pnpm check:prompt-version [--base <sha>]' };
}

// CI 6단계 진입점. 실패 이유는 GitHub Actions 주석 형식(`::error::`)으로 쓴다.
export function runCheckPromptVersion(
  argv: readonly string[],
  git: PromptVersionGit,
  io: PromptVersionCliIo,
): number {
  const parsed = parseBaseArg(argv);
  if ('error' in parsed) {
    io.stderr(parsed.error);
    return 1;
  }
  let files: string[];
  let result: PromptVersionResult;
  try {
    const base = parsed.base ?? git.mergeBase();
    if (isMissingBase(base)) {
      io.stdout('::warning::비교할 base 커밋이 없어 프롬프트 버전 검사를 건너뜁니다.');
      return 0;
    }
    files = git.changedFiles(base);
    result = evaluatePromptVersion({
      changedFiles: files,
      base: readSide(git, base, files),
      head: readSide(git, 'HEAD', files),
    });
  } catch (error) {
    io.stdout(
      `::error::git 명령이 실패했습니다: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 1;
  }
  if (!result.ok) {
    for (const error of result.errors) io.stdout(`::error::${error}`);
    return 1;
  }
  io.stdout(`prompt version ok (${String(files.length)} changed files)`);
  return 0;
}
