// 명세 마크다운 표를 읽어 코드 상수와 1:1인지 비교하는 테스트 헬퍼(D-369).
// 파일 읽기만 하므로 unit 프로젝트(no-io)에서도 쓸 수 있다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const HEADING = /^(#{1,6})\s/;
const FENCE = /^\s*(```|~~~)/;

// 코드 블록 안의 `#` 줄은 제목으로 보지 않는다.
const headingLevels = (lines: readonly string[]): (number | undefined)[] => {
  let inFence = false;
  return lines.map((line) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return undefined;
    }
    if (inFence) return undefined;
    return HEADING.exec(line)?.[1]?.length;
  });
};

// `headingPrefix`(예 `### 9.1`)로 시작하는 제목부터 같은 수준 이상의 다음 제목 전까지 돌려준다.
// `### 9.1`이 `### 9.10`에 걸리지 않도록 접두 뒤는 공백이나 줄 끝이어야 한다.
export const sliceSection = (markdown: string, headingPrefix: string): string => {
  const lines = markdown.split(/\r?\n/);
  const levels = headingLevels(lines);
  const start = lines.findIndex(
    (line, i) =>
      levels[i] !== undefined &&
      line.startsWith(headingPrefix) &&
      /^(\s|$)/.test(line.slice(headingPrefix.length)),
  );
  if (start === -1) throw new Error(`[spec-table] 제목을 찾지 못함: ${headingPrefix}`);
  const level = levels[start] ?? 0;
  const end = levels.findIndex((l, i) => i > start && l !== undefined && l <= level);
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
};

// 저장소 루트 기준 명세 파일(예 `spec/02-state-machines.md`)에서 한 절을 잘라 읽는다.
export const readSpecSection = (relPath: string, headingPrefix: string): string =>
  sliceSection(readFileSync(`${REPO_ROOT}${relPath}`, 'utf8'), headingPrefix);

const ESCAPED_PIPE = '\u0000';

const splitRow = (line: string): string[] => {
  let body = line.trim().replaceAll('\\|', ESCAPED_PIPE);
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|')) body = body.slice(0, -1);
  return body.split('|').map((cell) => cell.replaceAll(ESCAPED_PIPE, '|').trim());
};

const isSeparatorRow = (cells: readonly string[]): boolean =>
  cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell));

// `|`로 시작하는 연속 행을 표 하나로 보고, `tableIndex`번째 표의 헤더·구분선을 뺀 본문 행을 돌려준다.
export const parseMarkdownTable = (section: string, tableIndex = 0): string[][] => {
  const tables: string[][] = [];
  let current: string[] | undefined;
  for (const line of section.split(/\r?\n/)) {
    if (line.trimStart().startsWith('|')) {
      current ??= [];
      current.push(line);
    } else if (current) {
      tables.push(current);
      current = undefined;
    }
  }
  if (current) tables.push(current);

  const table = tables[tableIndex];
  if (!table) {
    throw new Error(
      `[spec-table] 표 ${String(tableIndex)}번이 없음(표 ${String(tables.length)}개)`,
    );
  }
  const rows = table.map(splitRow);
  if (rows.length < 2 || !isSeparatorRow(rows[1] ?? [])) {
    throw new Error(`[spec-table] 표 ${String(tableIndex)}번에 헤더 구분선이 없음`);
  }
  return rows.slice(2);
};

// 셀에서 백틱으로 감싼 토큰을 순서대로 뽑는다.
export const extractCodes = (cell: string): string[] =>
  [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');
