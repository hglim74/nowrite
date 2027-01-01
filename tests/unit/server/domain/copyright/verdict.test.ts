// 판정 집계(06 FR-460, 14 4.5, T-207). aggregateVerdict·itemVerdict는 순수 함수다.
import { describe, expect, it } from 'vitest';

import { COPYRIGHT_ITEM_CODES, type CopyrightVerdict } from '@/db/schema/enums';
import { CheckIncompleteError } from '@/server/domain/copyright/errors';
import { aggregateVerdict, type ItemResult, itemVerdict } from '@/server/domain/copyright/verdict';

// 6항목 판정 배열 → ItemResult[](COPYRIGHT_ITEM_CODES 순서). null은 비적용.
const results = (verdicts: (CopyrightVerdict | null)[]): ItemResult[] =>
  COPYRIGHT_ITEM_CODES.map((itemCode, i) => {
    const verdict = verdicts[i] ?? null;
    return { itemCode, applicable: verdict !== null, status: 'completed', verdict };
  });

const incomplete = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(CheckIncompleteError);
    return error as CheckIncompleteError;
  }
  throw new Error('CheckIncompleteError가 나지 않음');
};

describe('aggregateVerdict(06 FR-460)', () => {
  it.each<[(CopyrightVerdict | null)[], CopyrightVerdict]>([
    [['pass', 'pass', 'pass', 'pass', 'pass', 'pass'], 'pass'],
    [['pass', 'warn', 'pass', 'pass', 'pass', 'pass'], 'warn'],
    [['warn', 'pass', 'block', 'warn', 'pass', 'pass'], 'block'],
    [['block', 'block', 'block', 'block', 'block', 'block'], 'block'],
    [['pass', 'pass', 'pass', 'pass', 'pass', 'warn'], 'warn'],
    [[null, 'pass', 'pass', 'block', 'pass', 'pass'], 'block'],
  ])('AC-460-1 AC-460-2: %j → %s(가장 심한 판정)', (verdicts, expected) => {
    expect(aggregateVerdict(results(verdicts))).toBe(expected);
  });

  it('AC-460-3 AC-401-1: plot_similarity 비적용은 집계에서 빼고 누락으로 보지 않는다', () => {
    expect(aggregateVerdict(results(['pass', 'pass', null, 'pass', 'pass', 'pass']))).toBe('pass');
  });

  it('AC-460-3: 비적용 항목의 verdict는 무시한다', () => {
    const items = results(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    items[2] = {
      itemCode: 'plot_similarity',
      applicable: false,
      status: 'completed',
      verdict: 'block',
    };
    expect(aggregateVerdict(items)).toBe('pass');
  });

  it('입력 순서와 무관하다', () => {
    const items = results(['warn', 'pass', 'block', 'warn', 'pass', 'pass']).reverse();
    expect(aggregateVerdict(items)).toBe('block');
  });

  it.each(COPYRIGHT_ITEM_CODES)(
    'R-EX-CR-3 CHECK_INCOMPLETE: 항목 %s가 빠지면 예외(6종 각각)',
    (missing) => {
      const items = results(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']).filter(
        (item) => item.itemCode !== missing,
      );
      const error = incomplete(() => aggregateVerdict(items));
      expect(error.code).toBe('CHECK_INCOMPLETE');
      expect(error.item).toBe(missing);
    },
  );

  it('R-EX-CR-3 CHECK_INCOMPLETE: 같은 항목이 두 번이면 예외(item = null)', () => {
    const items = results(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    const error = incomplete(() => aggregateVerdict([...items, ...items.slice(0, 1)]));
    expect(error.item).toBeNull();
  });

  it('AC-460-4 CHECK_INCOMPLETE: 적용 항목이 failed면 예외', () => {
    const items = results(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    items[4] = { itemCode: 'quotation', applicable: true, status: 'failed', verdict: null };
    expect(incomplete(() => aggregateVerdict(items)).item).toBe('quotation');
  });

  it('R-EX-CR-2 CHECK_INCOMPLETE: 적용 항목 verdict가 null이면 pass로 채우지 않고 예외', () => {
    const items = results(['pass', 'pass', 'pass', 'pass', 'pass', 'pass']);
    items[1] = { itemCode: 'proper_noun', applicable: true, status: 'completed', verdict: null };
    expect(incomplete(() => aggregateVerdict(items)).item).toBe('proper_noun');
  });

  it('비적용 항목은 failed여도 집계를 막지 않는다(06 FR-401)', () => {
    const items = results(['pass', 'warn', 'pass', 'pass', 'pass', 'pass']);
    items[0] = { itemCode: 'input_filter', applicable: false, status: 'failed', verdict: null };
    expect(aggregateVerdict(items)).toBe('warn');
  });
});

describe('itemVerdict(06 FR-460 항목 판정)', () => {
  it('발견 0건이면 pass', () => {
    expect(itemVerdict([])).toBe('pass');
  });

  it('AC-460-5: note(pass) finding만 있으면 pass', () => {
    expect(itemVerdict([{ verdict: 'pass' }, { verdict: 'pass' }, { verdict: 'pass' }])).toBe(
      'pass',
    );
  });

  it('finding 판정의 최댓값', () => {
    expect(itemVerdict([{ verdict: 'pass' }, { verdict: 'warn' }])).toBe('warn');
    expect(itemVerdict([{ verdict: 'warn' }, { verdict: 'block' }, { verdict: 'pass' }])).toBe(
      'block',
    );
  });
});
