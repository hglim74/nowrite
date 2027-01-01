// 두 버전 diff 계산(05 FR-371·372, D-79). 브라우저 Web Worker(`diff.worker.ts`, D-155)와 단위 테스트가 같은 함수를 쓴다.
// 줄 비교는 jsdiff `diffArrays`(줄 배열)로 하고, 짝지어진 변경 줄은 `diffChars`로 줄 안 변경 글자를 강조한다(D-719).
import { diffArrays, diffChars } from 'diff';

import { charCount, normalizeNewlines } from './text';

export type DiffKind = 'document' | 'body' | 'beats';

// 05 FR-371 성능 한도: jsdiff `timeout` 2,000ms
export const DIFF_TIMEOUT_MS = 2_000;
// 05 FR-371: 짝 줄은 각 줄 2,000자 이하일 때만 줄 안 강조
export const INLINE_MAX_LINE_CHARS = 2_000;
// 05 FR-372 접기: 변경 없는 줄이 연속 7줄 이상이면 앞뒤 3줄만 남긴다
export const FOLD_MIN_RUN = 7;
export const FOLD_CONTEXT = 3;

// 11 8.3 보기 방식. 너비 1,280px 이상이면 "나란히"가 기본(05 FR-372, AC-372-2)
export type DiffViewMode = 'split' | 'unified';
export const DIFF_VIEW_MODE_STORAGE_KEY = 'nowrite:diff:mode';
export const SPLIT_VIEW_MIN_WIDTH = 1_280;

export const defaultDiffViewMode = (viewportWidth: number): DiffViewMode =>
  viewportWidth >= SPLIT_VIEW_MIN_WIDTH ? 'split' : 'unified';

export const parseDiffViewMode = (value: string | null): DiffViewMode | null =>
  value === 'split' || value === 'unified' ? value : null;

// 비트 diff 입력. 서버 `Beat`(07 json-types)와 같은 모양이지만 lib-pure 규칙 때문에 여기 둔다.
export interface DiffBeat {
  index: number;
  title?: string | undefined;
  purpose: string;
  characters: string[];
  summary: string;
  location?: string | undefined;
  timeHint?: string | undefined;
  targetChars?: number | undefined;
  foreshadowing?: { plant: string[]; resolve: string[] } | undefined;
}

export type DiffInput =
  | { kind: 'document'; left: string; right: string; ignoreWhitespace?: boolean }
  | { kind: 'body'; left: string[]; right: string[]; ignoreWhitespace?: boolean }
  | { kind: 'beats'; left: DiffBeat[]; right: DiffBeat[] };

export interface DiffOptions {
  timeoutMs?: number;
  // jsdiff 편집 거리 상한. 시간 초과 단계 처리를 결정적으로 시험할 때 쓴다.
  maxEditLength?: number;
  now?: () => number;
}

export interface InlineSegment {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  type: 'equal' | 'added' | 'removed';
  text: string;
  leftNo: number | null;
  rightNo: number | null;
  // 짝지어진 변경 줄의 줄 안 강조. 없으면 null
  inline: InlineSegment[] | null;
}

export interface DiffStats {
  addedChars: number;
  removedChars: number;
  changedLines: number;
}

export interface LineDiffSection {
  // 본문 구간 비교의 "비트 k" 머리글. 문서·전문 비교는 null
  title: string | null;
  lines: DiffLine[];
}

export const BEAT_FIELDS = [
  'title',
  'purpose',
  'characters',
  'summary',
  'location',
  'timeHint',
  'targetChars',
  'foreshadowing',
] as const;
export type BeatField = (typeof BEAT_FIELDS)[number];

export const BEAT_FIELD_LABELS: Record<BeatField, string> = {
  title: '제목',
  purpose: '목적',
  characters: '등장인물',
  summary: '요약',
  location: '장소',
  timeHint: '시간',
  targetChars: '목표 분량',
  foreshadowing: '떡밥',
};

export interface BeatFieldChange {
  field: BeatField;
  before: string;
  after: string;
}

export type BeatDiffEntry =
  | { index: number; status: 'added'; beat: DiffBeat }
  | { index: number; status: 'removed'; beat: DiffBeat }
  | { index: number; status: 'changed'; changes: BeatFieldChange[] }
  | { index: number; status: 'unchanged' };

export interface BeatsDiffStats {
  addedBeats: number;
  removedBeats: number;
  changedBeats: number;
}

export type DiffResult =
  | {
      kind: 'document' | 'body';
      status: 'ok';
      sections: LineDiffSection[];
      stats: DiffStats;
      // false면 시간 한도 때문에 줄 안 강조 없이 줄 단위만 계산한 결과(05 FR-371)
      inline: boolean;
    }
  | { kind: 'beats'; status: 'ok'; beats: BeatDiffEntry[]; stats: BeatsDiffStats }
  // 줄 단위도 시간 한도를 넘었다. 화면은 두 원문을 정렬 없이 나란히 보여 준다(05 FR-371)
  | { kind: DiffKind; status: 'too_large'; left: string; right: string };

// 05 FR-371 공백 무시: 줄 앞뒤 공백을 지우고 연속 공백을 1개로 줄인다.
export const normalizeWhitespace = (line: string): string => line.trim().replace(/\s+/g, ' ');

// 줄바꿈 정규화 뒤 `\n`으로 나눈다. 빈 문자열은 0줄, 끝 줄바꿈 하나는 빈 줄로 세지 않는다.
export const splitLines = (text: string): string[] => {
  const normalized = normalizeNewlines(text);
  if (normalized === '') return [];
  const lines = normalized.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
};

const sameLine = (a: string, b: string) => a === b;
const sameLineIgnoringWhitespace = (a: string, b: string) =>
  normalizeWhitespace(a) === normalizeWhitespace(b);

interface Budget {
  deadline: number;
  now: () => number;
  maxEditLength: number | undefined;
}

const remaining = (budget: Budget) => Math.max(1, Math.floor(budget.deadline - budget.now()));
const expired = (budget: Budget) => budget.now() >= budget.deadline;

// jsdiff 옵션 객체. exactOptionalPropertyTypes 때문에 undefined 키는 넣지 않는다.
const limits = (budget: Budget) =>
  budget.maxEditLength === undefined
    ? { timeout: remaining(budget) }
    : { timeout: remaining(budget), maxEditLength: budget.maxEditLength };

// 줄 단위 diff. 시간 한도를 넘으면 null
const diffLineArrays = (
  left: string[],
  right: string[],
  ignoreWhitespace: boolean,
  budget: Budget,
): DiffLine[] | null => {
  const changes = diffArrays(left, right, {
    comparator: ignoreWhitespace ? sameLineIgnoringWhitespace : sameLine,
    ...limits(budget),
  });
  if (changes === undefined) return null;
  const lines: DiffLine[] = [];
  let l = 0;
  let r = 0;
  for (const change of changes) {
    for (let i = 0; i < change.count; i += 1) {
      if (change.added) {
        lines.push({
          type: 'added',
          text: right[r] ?? '',
          leftNo: null,
          rightNo: r + 1,
          inline: null,
        });
        r += 1;
      } else if (change.removed) {
        lines.push({
          type: 'removed',
          text: left[l] ?? '',
          leftNo: l + 1,
          rightNo: null,
          inline: null,
        });
        l += 1;
      } else {
        // 공백 무시로 같다고 본 줄도 오른쪽(이후) 원문을 보여 준다.
        lines.push({
          type: 'equal',
          text: right[r] ?? '',
          leftNo: l + 1,
          rightNo: r + 1,
          inline: null,
        });
        l += 1;
        r += 1;
      }
    }
  }
  return lines;
};

// 변경 블록(연속한 removed·added 줄)의 [시작, 끝) 인덱스
export const changeBlocks = (lines: readonly DiffLine[]): [number, number][] => {
  const blocks: [number, number][] = [];
  let start = -1;
  lines.forEach((line, i) => {
    if (line.type !== 'equal' && start < 0) start = i;
    if (line.type === 'equal' && start >= 0) {
      blocks.push([start, i]);
      start = -1;
    }
  });
  if (start >= 0) blocks.push([start, lines.length]);
  return blocks;
};

// 블록 안 삭제·추가 줄 수가 같으면 k번째끼리 짝짓는다(1↔1 포함, D-719).
const pairsOf = (lines: DiffLine[]): [DiffLine, DiffLine][] => {
  const pairs: [DiffLine, DiffLine][] = [];
  for (const [start, end] of changeBlocks(lines)) {
    const block = lines.slice(start, end);
    const removed = block.filter((line) => line.type === 'removed');
    const added = block.filter((line) => line.type === 'added');
    if (removed.length !== added.length) continue;
    removed.forEach((line, k) => {
      const pair = added[k];
      if (pair !== undefined) pairs.push([line, pair]);
    });
  }
  return pairs;
};

// 짝 줄 줄 안 강조. 시간 한도를 넘으면 false(호출자가 붙인 강조를 지운다).
// jsdiff 8 `diffChars`에는 공백 무시 옵션이 없어, 공백 무시 비교에서도 짝 줄 안 공백 차이는 강조된다(D-719).
const applyInline = (lines: DiffLine[], budget: Budget): boolean => {
  for (const [removed, added] of pairsOf(lines)) {
    if (removed.text.length > INLINE_MAX_LINE_CHARS || added.text.length > INLINE_MAX_LINE_CHARS) {
      continue;
    }
    if (expired(budget)) return false;
    const parts = diffChars(removed.text, added.text, limits(budget));
    if (parts === undefined) return false;
    removed.inline = parts
      .filter((part) => !part.added)
      .map((part) => ({ text: part.value, changed: part.removed }));
    added.inline = parts
      .filter((part) => !part.removed)
      .map((part) => ({ text: part.value, changed: part.added }));
  }
  return true;
};

const clearInline = (lines: DiffLine[]) => {
  for (const line of lines) line.inline = null;
};

// 05 FR-371 통계. 글자 수는 char_count(D-15) 기준이고, 줄 안 강조가 있으면 바뀐 글자만 센다.
// 바뀐 줄 수는 변경 블록마다 max(삭제 줄, 추가 줄)의 합이다(D-719).
export const lineDiffStats = (sections: readonly LineDiffSection[]): DiffStats => {
  const stats: DiffStats = { addedChars: 0, removedChars: 0, changedLines: 0 };
  for (const { lines } of sections) {
    for (const line of lines) {
      if (line.type === 'equal') continue;
      const chars =
        line.inline === null
          ? charCount(line.text)
          : line.inline.reduce((sum, part) => sum + (part.changed ? charCount(part.text) : 0), 0);
      if (line.type === 'added') stats.addedChars += chars;
      else stats.removedChars += chars;
    }
    for (const [start, end] of changeBlocks(lines)) {
      const block = lines.slice(start, end);
      const added = block.filter((line) => line.type === 'added').length;
      stats.changedLines += Math.max(added, block.length - added);
    }
  }
  return stats;
};

interface TextPair {
  title: string | null;
  left: string;
  right: string;
}

const textPairsOf = (input: Extract<DiffInput, { kind: 'document' | 'body' }>): TextPair[] => {
  if (input.kind === 'document') return [{ title: null, left: input.left, right: input.right }];
  // 05 FR-371: 구간 수가 같으면 구간 k끼리, 다르면 전문(segments.join("\n\n"), D-97) 비교
  if (input.left.length === input.right.length) {
    return input.left.map((left, k) => ({
      title: `비트 ${String(k + 1)}`,
      left,
      right: input.right[k] ?? '',
    }));
  }
  return [{ title: null, left: input.left.join('\n\n'), right: input.right.join('\n\n') }];
};

const joinedText = (input: DiffInput, side: 'left' | 'right'): string => {
  if (input.kind === 'document') return input[side];
  if (input.kind === 'body') return input[side].join('\n\n');
  return JSON.stringify(input[side], null, 2);
};

const diffText = (
  input: Extract<DiffInput, { kind: 'document' | 'body' }>,
  budget: Budget,
): DiffResult => {
  const ignoreWhitespace = input.ignoreWhitespace ?? false;
  const pairs = textPairsOf(input);
  const sections: LineDiffSection[] = [];
  for (const pair of pairs) {
    const lines = diffLineArrays(
      splitLines(pair.left),
      splitLines(pair.right),
      ignoreWhitespace,
      budget,
    );
    if (lines === null) {
      return {
        kind: input.kind,
        status: 'too_large',
        left: joinedText(input, 'left'),
        right: joinedText(input, 'right'),
      };
    }
    sections.push({ title: pair.title, lines });
  }
  // 1단계: 줄 안 강조. 한도를 넘으면 2단계로 줄 단위 결과만 쓴다(줄 diff는 이미 한도 안에서 끝났다).
  let inline = true;
  for (const { lines } of sections) {
    if (!applyInline(lines, budget)) {
      inline = false;
      break;
    }
  }
  if (!inline) for (const { lines } of sections) clearInline(lines);
  return { kind: input.kind, status: 'ok', sections, stats: lineDiffStats(sections), inline };
};

// 비트 필드 표시 문자열. 빈 값은 "(없음)"
export const formatBeatField = (beat: DiffBeat, field: BeatField): string => {
  const value = beat[field];
  if (value === undefined || value === '') return '(없음)';
  if (field === 'characters') {
    const names = value as string[];
    return names.length === 0 ? '(없음)' : names.join(', ');
  }
  if (field === 'targetChars') return `${(value as number).toLocaleString('en-US')}자`;
  if (field === 'foreshadowing') {
    const { plant, resolve } = value as { plant: string[]; resolve: string[] };
    const list = (ids: string[]) => (ids.length === 0 ? '없음' : ids.join(', '));
    return `심기 ${list(plant)} / 회수 ${list(resolve)}`;
  }
  return value as string;
};

// 05 FR-371 비트 구조 비교: index로 짝짓고 필드별 "변경 전 → 변경 후"
export const diffBeats = (
  left: readonly DiffBeat[],
  right: readonly DiffBeat[],
): BeatDiffEntry[] => {
  const byIndex = (beats: readonly DiffBeat[]) => new Map(beats.map((beat) => [beat.index, beat]));
  const leftMap = byIndex(left);
  const rightMap = byIndex(right);
  const indices = [...new Set([...leftMap.keys(), ...rightMap.keys()])].sort((a, b) => a - b);
  return indices.map((index): BeatDiffEntry => {
    const before = leftMap.get(index);
    const after = rightMap.get(index);
    if (before === undefined)
      return after === undefined
        ? { index, status: 'unchanged' }
        : { index, status: 'added', beat: after };
    if (after === undefined) return { index, status: 'removed', beat: before };
    const changes = BEAT_FIELDS.flatMap((field) => {
      const from = formatBeatField(before, field);
      const to = formatBeatField(after, field);
      return from === to ? [] : [{ field, before: from, after: to }];
    });
    return changes.length === 0
      ? { index, status: 'unchanged' }
      : { index, status: 'changed', changes };
  });
};

export const beatsDiffStats = (entries: readonly BeatDiffEntry[]): BeatsDiffStats => ({
  addedBeats: entries.filter((entry) => entry.status === 'added').length,
  removedBeats: entries.filter((entry) => entry.status === 'removed').length,
  changedBeats: entries.filter((entry) => entry.status === 'changed').length,
});

export const computeDiff = (input: DiffInput, options: DiffOptions = {}): DiffResult => {
  if (input.kind === 'beats') {
    const beats = diffBeats(input.left, input.right);
    return { kind: 'beats', status: 'ok', beats, stats: beatsDiffStats(beats) };
  }
  const now = options.now ?? (() => performance.now());
  const budget: Budget = {
    deadline: now() + (options.timeoutMs ?? DIFF_TIMEOUT_MS),
    now,
    maxEditLength: options.maxEditLength,
  };
  return diffText(input, budget);
};

// 결과에 변경이 하나도 없는지("바뀐 내용이 없습니다", 11 8.3)
export const isUnchanged = (result: DiffResult): boolean => {
  if (result.status === 'too_large') return false;
  if (result.kind === 'beats') return result.beats.every((entry) => entry.status === 'unchanged');
  return result.sections.every(({ lines }) => lines.every((line) => line.type === 'equal'));
};

// 변경 곳 수("변경 12곳 중 3"). 줄 diff는 변경 블록, 비트 diff는 바뀐 비트 수
export const changeCount = (result: DiffResult): number => {
  if (result.status === 'too_large') return 0;
  if (result.kind === 'beats') {
    return result.beats.filter((entry) => entry.status !== 'unchanged').length;
  }
  return result.sections.reduce((sum, { lines }) => sum + changeBlocks(lines).length, 0);
};

export type DisplayRow =
  | { type: 'line'; line: DiffLine; index: number }
  // start: 접힌 첫 줄의 인덱스(펼침 상태 키)
  | { type: 'fold'; start: number; lines: DiffLine[] };

// 05 FR-372 접기. 변경 없는 줄이 연속 FOLD_MIN_RUN 줄 이상이면 변경과 맞닿은 쪽 FOLD_CONTEXT 줄만 남긴다.
// 문서 처음·끝의 연속 구간은 변경 쪽만 남기고, 변경이 아예 없으면 접지 않는다(D-719).
export const foldUnchanged = (
  lines: readonly DiffLine[],
  expanded: ReadonlySet<number> = new Set(),
): DisplayRow[] => {
  const rows: DisplayRow[] = [];
  const hasChange = lines.some((line) => line.type !== 'equal');
  let i = 0;
  const isEqual = (k: number) => lines[k]?.type === 'equal';
  while (i < lines.length) {
    const line = lines[i];
    if (line !== undefined && line.type !== 'equal') {
      rows.push({ type: 'line', line, index: i });
      i += 1;
      continue;
    }
    let end = i;
    while (end < lines.length && isEqual(end)) end += 1;
    const keepHead = i === 0 ? 0 : FOLD_CONTEXT;
    const keepTail = end === lines.length ? 0 : FOLD_CONTEXT;
    const foldStart = i + keepHead;
    const foldEnd = end - keepTail;
    const foldable = hasChange && end - i >= FOLD_MIN_RUN && foldEnd > foldStart;
    for (let k = i; k < end; k += 1) {
      if (foldable && k === foldStart && !expanded.has(foldStart)) {
        rows.push({ type: 'fold', start: foldStart, lines: lines.slice(foldStart, foldEnd) });
        k = foldEnd - 1;
        continue;
      }
      const kept = lines[k];
      if (kept !== undefined) rows.push({ type: 'line', line: kept, index: k });
    }
    i = end;
  }
  return rows;
};

export interface SplitRow {
  left: DiffLine | null;
  right: DiffLine | null;
}

// "나란히" 보기 행. 변경 블록 안에서 삭제 줄은 왼쪽, 추가 줄은 오른쪽에 위에서부터 맞춘다.
export const toSplitRows = (lines: readonly DiffLine[]): SplitRow[] => {
  const rows: SplitRow[] = [];
  let removed: DiffLine[] = [];
  let added: DiffLine[] = [];
  const flush = () => {
    for (let k = 0; k < Math.max(removed.length, added.length); k += 1) {
      rows.push({ left: removed[k] ?? null, right: added[k] ?? null });
    }
    removed = [];
    added = [];
  };
  for (const line of lines) {
    if (line.type === 'removed') removed.push(line);
    else if (line.type === 'added') added.push(line);
    else {
      flush();
      rows.push({ left: line, right: line });
    }
  }
  flush();
  return rows;
};

// 05 FR-371 방향: 선택 순서와 무관하게 versionNo가 작은 쪽이 왼쪽(이전)
export const orderVersions = <V extends { versionNo: number }>(a: V, b: V): [V, V] =>
  a.versionNo <= b.versionNo ? [a, b] : [b, a];

// 05 FR-371 통계 문구 "+1,204자 / −388자 · 37줄 변경"
export const formatDiffStats = (stats: DiffStats): string =>
  `+${stats.addedChars.toLocaleString('en-US')}자 / −${stats.removedChars.toLocaleString('en-US')}자 · ${stats.changedLines.toLocaleString('en-US')}줄 변경`;

export const formatBeatsDiffStats = (stats: BeatsDiffStats): string =>
  `비트 추가 ${String(stats.addedBeats)} · 삭제 ${String(stats.removedBeats)} · 변경 ${String(stats.changedBeats)}`;
