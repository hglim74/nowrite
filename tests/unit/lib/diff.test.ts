// 두 버전 diff 계산·접기·보기 방식(05 FR-371·372, D-79·D-155). 워커 메시지 처리도 같은 함수를 쓰므로 여기서 함께 본다.
import { describe, expect, it } from 'vitest';

import {
  changeCount,
  computeDiff,
  defaultDiffViewMode,
  type DiffBeat,
  type DiffLine,
  type DiffResult,
  foldUnchanged,
  formatDiffStats,
  isUnchanged,
  normalizeWhitespace,
  orderVersions,
  parseDiffViewMode,
  splitLines,
  toSplitRows,
} from '@/lib/diff';
import { handleDiffRequest } from '@/lib/diff.worker';

type LineResult = Extract<DiffResult, { kind: 'document' | 'body'; status: 'ok' }>;

const lineResult = (result: DiffResult): LineResult => {
  if (result.status !== 'ok' || result.kind === 'beats') throw new Error('not a line diff');
  return result;
};

const lines = (n: number, prefix = '줄') =>
  Array.from({ length: n }, (_, k) => `${prefix} ${String(k + 1)}`);

const equal = (n: number): DiffLine[] =>
  lines(n).map((text, k) => ({ type: 'equal', text, leftNo: k + 1, rightNo: k + 1, inline: null }));

const changed = (text: string): DiffLine => ({
  type: 'added',
  text,
  leftNo: null,
  rightNo: 1,
  inline: null,
});

const beat = (index: number, patch: Partial<DiffBeat> = {}): DiffBeat => ({
  index,
  purpose: `목적 ${String(index)}`,
  characters: ['서윤'],
  summary: `요약 ${String(index)}`,
  ...patch,
});

describe('lib/diff 접기(FR-372, D-79)', () => {
  it('GWT-372-1 AC-372-1: 변경 사이 변경 없는 줄 10줄 연속 → 앞 3줄·뒤 3줄 표시, "변경 없는 4줄" 접기', () => {
    const input = [changed('앞 변경'), ...equal(10), changed('뒤 변경')];
    const rows = foldUnchanged(input);

    const folds = rows.filter((row) => row.type === 'fold');
    expect(folds).toHaveLength(1);
    expect(folds[0]?.lines.map((line) => line.text)).toEqual(['줄 4', '줄 5', '줄 6', '줄 7']);
    const shown = rows.flatMap((row) => (row.type === 'line' ? [row.line.text] : ['[fold]']));
    expect(shown).toEqual([
      '앞 변경',
      '줄 1',
      '줄 2',
      '줄 3',
      '[fold]',
      '줄 8',
      '줄 9',
      '줄 10',
      '뒤 변경',
    ]);
  });

  it('GWT-372-1 FR-372: 실제 문서 diff에서도 변경 없는 10줄은 4줄 접기 1개가 된다', () => {
    const left = ['머리', ...lines(10), '꼬리'].join('\n');
    const right = ['머리 수정', ...lines(10), '꼬리 수정'].join('\n');
    const [section] = lineResult(computeDiff({ kind: 'document', left, right })).sections;
    const folds = foldUnchanged(section?.lines ?? []).filter((row) => row.type === 'fold');
    expect(folds.map((row) => row.lines.length)).toEqual([4]);
  });

  it('FR-372 D-79: 연속 6줄은 접지 않고 7줄부터 접는다(7줄 → 1줄 접기)', () => {
    const six = foldUnchanged([changed('a'), ...equal(6), changed('b')]);
    expect(six.some((row) => row.type === 'fold')).toBe(false);
    const seven = foldUnchanged([changed('a'), ...equal(7), changed('b')]);
    expect(seven.filter((row) => row.type === 'fold').map((row) => row.lines.length)).toEqual([1]);
  });

  it('FR-372 D-719: 문서 처음·끝의 변경 없는 구간은 변경 쪽 3줄만 남기고, 변경이 없으면 접지 않는다', () => {
    const head = foldUnchanged([...equal(10), changed('끝 변경')]);
    expect(head[0]).toMatchObject({ type: 'fold', start: 0 });
    expect(head.filter((row) => row.type === 'line')).toHaveLength(4);

    const tail = foldUnchanged([changed('첫 변경'), ...equal(10)]);
    expect(tail.at(-1)).toMatchObject({ type: 'fold', start: 4 });

    expect(foldUnchanged(equal(20)).some((row) => row.type === 'fold')).toBe(false);
  });

  it('FR-372: 펼친 접기(start 키)는 다시 모든 줄을 보여 준다', () => {
    const input = [changed('a'), ...equal(10), changed('b')];
    const [fold] = foldUnchanged(input).filter((row) => row.type === 'fold');
    const rows = foldUnchanged(input, new Set([fold?.type === 'fold' ? fold.start : -1]));
    expect(rows.every((row) => row.type === 'line')).toBe(true);
    expect(rows).toHaveLength(12);
  });
});

describe('lib/diff 문서 계산(FR-371, D-79)', () => {
  it('FR-371: 줄 단위 비교, 짝 줄은 줄 안 변경 글자 강조, 통계 "+n자 / −n자 · n줄 변경"', () => {
    const result = lineResult(
      computeDiff({
        kind: 'document',
        left: '## 개요\n서윤은 검을 들었다.\n끝',
        right: '## 개요\n서윤은 칼을 들었다.\n끝\n새 줄',
      }),
    );
    expect(result.inline).toBe(true);
    const sectionLines = result.sections[0]?.lines ?? [];
    expect(sectionLines.map((line) => line.type)).toEqual([
      'equal',
      'removed',
      'added',
      'equal',
      'added',
    ]);
    const changedText = (line: DiffLine | undefined) =>
      line?.inline?.filter((part) => part.changed).map((part) => part.text);
    expect(changedText(sectionLines[1])).toEqual(['검']);
    expect(changedText(sectionLines[2])).toEqual(['칼']);
    // 짝 없는 추가 줄은 강조 없이 줄 전체(char_count)를 센다.
    expect(sectionLines[4]?.inline).toBeNull();
    expect(result.stats).toEqual({ addedChars: 1 + 3, removedChars: 1, changedLines: 2 });
    expect(formatDiffStats(result.stats)).toBe('+4자 / −1자 · 2줄 변경');
    expect(changeCount(result)).toBe(2);
  });

  it('FR-371: \\r\\n·\\r 줄바꿈은 \\n으로 정규화해 같은 줄로 본다', () => {
    const result = computeDiff({ kind: 'document', left: 'a\r\nb\rc', right: 'a\nb\nc\n' });
    expect(isUnchanged(result)).toBe(true);
    expect(splitLines('')).toEqual([]);
    expect(splitLines('a\n')).toEqual(['a']);
  });

  it('FR-371: 공백 무시를 켜면 줄 앞뒤·연속 공백 차이를 같은 줄로 본다(기본 꺼짐)', () => {
    const left = '서윤은  검을 들었다.';
    const right = '  서윤은 검을 들었다. ';
    expect(isUnchanged(computeDiff({ kind: 'document', left, right }))).toBe(false);
    expect(
      isUnchanged(computeDiff({ kind: 'document', left, right, ignoreWhitespace: true })),
    ).toBe(true);
    expect(normalizeWhitespace(' a \t b ')).toBe('a b');
  });

  it('FR-371: 짝 줄이 2,000자를 넘으면 줄 안 강조를 하지 않는다', () => {
    const long = '가'.repeat(2_001);
    const result = lineResult(computeDiff({ kind: 'document', left: long, right: `${long}나` }));
    expect(result.sections[0]?.lines.every((line) => line.inline === null)).toBe(true);
  });

  it('FR-371 시간 초과 1단계: 줄 안 강조가 한도를 넘으면 줄 단위 결과만 돌려준다(inline false)', () => {
    // 시계를 읽을 때마다 1,000ms 흐른다: 마감 계산(0) → 줄 diff 남은 시간(1,000) → 줄 안 강조 직전(2,000, 마감).
    let t = -1_000;
    const now = () => (t += 1_000);
    const result = computeDiff(
      { kind: 'document', left: 'a\nb', right: 'a\nc' },
      { now, timeoutMs: 2_000 },
    );
    const ok = lineResult(result);
    expect(ok.inline).toBe(false);
    expect(ok.sections[0]?.lines.every((line) => line.inline === null)).toBe(true);
    expect(ok.stats.changedLines).toBe(1);
  });

  it('FR-371 시간 초과 2단계: 줄 단위도 한도를 넘으면 too_large와 두 원문', () => {
    const left = lines(50).join('\n');
    const right = lines(50, '다른').join('\n');
    const result = computeDiff({ kind: 'document', left, right }, { maxEditLength: 1 });
    expect(result).toEqual({ kind: 'document', status: 'too_large', left, right });
    expect(isUnchanged(result)).toBe(false);
    expect(changeCount(result)).toBe(0);
  });
});

describe('lib/diff 본문·비트(FR-371)', () => {
  it('AC-371-3: 구간 4개씩, 비트 2 구간만 다름 → "비트 2" 묶음에만 변경, 통계 = 비트 2 차이', () => {
    const left = ['첫 장면.', '객잔의 밤.', '추격.', '결말.'];
    const right = ['첫 장면.', '객잔의 긴 밤.', '추격.', '결말.'];
    const result = lineResult(computeDiff({ kind: 'body', left, right }));
    expect(result.sections.map((section) => section.title)).toEqual([
      '비트 1',
      '비트 2',
      '비트 3',
      '비트 4',
    ]);
    const changedTitles = result.sections
      .filter((section) => section.lines.some((line) => line.type !== 'equal'))
      .map((section) => section.title);
    expect(changedTitles).toEqual(['비트 2']);
    expect(result.stats).toEqual({ addedChars: 2, removedChars: 0, changedLines: 1 });
  });

  it('FR-371: 구간 수가 다르면 전문(segments.join("\\n\\n")) 한 묶음으로 비교', () => {
    const result = lineResult(
      computeDiff({ kind: 'body', left: ['가', '나'], right: ['가', '나', '다'] }),
    );
    expect(result.sections).toHaveLength(1);
    expect(result.sections[0]?.title).toBeNull();
    expect(result.stats.addedChars).toBe(1);
  });

  it('AC-371-4: 비트 v1(4개)·v2(3번 뒤 1개 추가, 5개) → index 기준 짝짓기, index 5 "추가"', () => {
    const v1 = [beat(1), beat(2), beat(3), beat(4)];
    const v2 = [beat(1), beat(2), beat(3), beat(4), beat(5)];
    const result = computeDiff({ kind: 'beats', left: v1, right: v2 });
    if (result.status !== 'ok' || result.kind !== 'beats') throw new Error('not beats');
    expect(result.beats.map((entry) => [entry.index, entry.status])).toEqual([
      [1, 'unchanged'],
      [2, 'unchanged'],
      [3, 'unchanged'],
      [4, 'unchanged'],
      [5, 'added'],
    ]);
    expect(result.stats).toEqual({ addedBeats: 1, removedBeats: 0, changedBeats: 0 });
  });

  it('FR-371: 비트 필드별 "변경 전 → 변경 후", 삭제된 비트는 통째로', () => {
    const result = computeDiff({
      kind: 'beats',
      left: [beat(1), beat(2, { targetChars: 1_400 })],
      right: [beat(1, { characters: ['서윤', '하진'], location: '객잔' })],
    });
    if (result.status !== 'ok' || result.kind !== 'beats') throw new Error('not beats');
    expect(result.beats[0]).toEqual({
      index: 1,
      status: 'changed',
      changes: [
        { field: 'characters', before: '서윤', after: '서윤, 하진' },
        { field: 'location', before: '(없음)', after: '객잔' },
      ],
    });
    expect(result.beats[1]).toMatchObject({ index: 2, status: 'removed' });
    expect(changeCount(result)).toBe(2);
  });
});

describe('lib/diff 보기·방향(FR-371·372)', () => {
  it('AC-371-1: v5와 v2를 이 순서로 선택 → 왼쪽 v2, 오른쪽 v5', () => {
    const [left, right] = orderVersions({ id: 'a', versionNo: 5 }, { id: 'b', versionNo: 2 });
    expect([left.versionNo, right.versionNo]).toEqual([2, 5]);
  });

  it('AC-372-2: 너비 1,024px에서 처음 열면 "한 줄", 1,280px 이상이면 "나란히"', () => {
    expect(defaultDiffViewMode(1_024)).toBe('unified');
    expect(defaultDiffViewMode(1_279)).toBe('unified');
    expect(defaultDiffViewMode(1_280)).toBe('split');
    expect(parseDiffViewMode('split')).toBe('split');
    expect(parseDiffViewMode('wide')).toBeNull();
    expect(parseDiffViewMode(null)).toBeNull();
  });

  it('FR-372: 나란히 보기는 변경 블록의 삭제 줄을 왼쪽, 추가 줄을 오른쪽에 위에서부터 맞춘다', () => {
    const [section] = lineResult(
      computeDiff({ kind: 'document', left: 'a\nb\nc', right: 'a\nB\nC\nD' }),
    ).sections;
    const rows = toSplitRows(section?.lines ?? []);
    expect(rows.map((row) => [row.left?.text ?? null, row.right?.text ?? null])).toEqual([
      ['a', 'a'],
      ['b', 'B'],
      ['c', 'C'],
      [null, 'D'],
    ]);
  });
});

describe('lib/diff.worker(D-155)', () => {
  it('D-155: 워커 요청 { id, input } → { id, result, elapsedMs }', () => {
    const response = handleDiffRequest({
      id: 7,
      input: { kind: 'document', left: 'a', right: 'b' },
    });
    expect(response.id).toBe(7);
    expect(response.result.status).toBe('ok');
    expect(response.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it('NFR-111 FR-371: 175,000자 ⑤ 두 버전(변경 5%)은 시간 한도 안에서 줄 안 강조까지 끝난다', () => {
    const base = Array.from(
      { length: 2_500 },
      (_, k) =>
        `- ${String(k + 1)}화: 서윤이 객잔에서 단서를 찾고 하진과 부딪친다. 떡밥 F-${String(k % 40)}.`,
    );
    const left = base.join('\n').padEnd(175_000, '가');
    const right = base
      .map((line, k) => (k % 20 === 0 ? line.replace('단서를', '새 단서를') : line))
      .join('\n')
      .padEnd(175_000, '가');
    const { result, elapsedMs } = handleDiffRequest({
      id: 1,
      input: { kind: 'document', left, right },
    });
    expect(lineResult(result).inline).toBe(true);
    expect(elapsedMs).toBeLessThan(2_000);
  });
});
