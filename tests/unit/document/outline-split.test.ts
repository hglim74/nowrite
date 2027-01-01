// ⑤ 회차별 아웃라인 분할 생성 규칙(09 7.2.3, 10 3.6, D-127·D-139·D-728). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  checkOutlinePart,
  foreshadowingRowsFor,
  lastOutlineItems,
  mergeOutlineParts,
  outlineArcPlanOf,
  outlineItemsInRange,
  planOutlineSplits,
  validateDocumentStructure,
} from '@/server/domain/document';
import { episodeOutlineTimeoutSec } from '@/server/jobs/handlers/document-generation';

import { ARC_STRUCTURE, episodeOutline } from './structure/fixtures';

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
// 분할 출력: H2 없이 `### n화:` 항목만
const items = (numbers: readonly number[]) =>
  episodeOutline(numbers).replace('## 회차별 아웃라인\n\n', '');

const project = { forbiddenElements: ['회귀'], approvedForeshadowingIds: ['F-001', 'F-002'] };

describe('planOutlineSplits(09 7.2.3-1·2)', () => {
  it('FR-115 09 7.2.3-1: 40화 이하면 아크와 무관하게 1회', () => {
    expect(
      planOutlineSplits(
        [
          { from: 1, to: 20 },
          { from: 21, to: 40 },
        ],
        40,
      ),
    ).toEqual([{ from: 1, to: 40 }]);
  });

  it('FR-115 09 7.2.3-2: 200화·아크 4개 → 7회 분할, 마감 2,400초(09 7.2.3 예)', () => {
    const arcs = [
      { from: 1, to: 50 },
      { from: 51, to: 100 },
      { from: 101, to: 160 },
      { from: 161, to: 200 },
    ];
    const splits = planOutlineSplits(arcs, 200);
    expect(splits).toEqual([
      { from: 1, to: 40 },
      { from: 41, to: 50 },
      { from: 51, to: 90 },
      { from: 91, to: 100 },
      { from: 101, to: 140 },
      { from: 141, to: 160 },
      { from: 161, to: 200 },
    ]);
    expect(episodeOutlineTimeoutSec(splits.length)).toBe(2_400);
    expect(episodeOutlineTimeoutSec(20)).toBe(3_600);
  });

  it('FR-115 D-728: 아크 표가 없거나 빈틈·겹침이 있어도 1~total을 빠짐없이 한 번씩 덮는다', () => {
    expect(planOutlineSplits(null, 120)).toEqual([
      { from: 1, to: 40 },
      { from: 41, to: 80 },
      { from: 81, to: 120 },
    ]);
    const splits = planOutlineSplits(
      [
        { from: 1, to: 30 },
        { from: 25, to: 60 },
        { from: 90, to: 150 },
      ],
      100,
    );
    expect(splits.flatMap(({ from, to }) => range(from, to))).toEqual(range(1, 100));
    expect(splits.every(({ from, to }) => to - from + 1 <= 40)).toBe(true);
  });
});

describe('checkOutlinePart(09 7.2.3-4, D-139)', () => {
  it('FR-115 09 7.2.3-4: 범위 항목을 빠짐없이 쓰면 위반 없음', () => {
    expect(checkOutlinePart(items(range(41, 45)), { from: 41, to: 45 }, project)).toEqual([]);
  });

  it('FR-115 09 7.2.3-4 range_invalid: 누락·범위 밖 번호를 메시지로 알린다', () => {
    const [warning] = checkOutlinePart(items([41, 42, 44, 46]), { from: 41, to: 45 }, project);
    expect(warning).toMatchObject({ code: 'range_invalid' });
    expect(warning!.message).toContain('43, 45화 누락');
    expect(warning!.message).toContain('46화는 범위 밖');
  });

  it('FR-115 D-139 format_invalid: 분할 출력에 "## " 제목이 있으면 위반', () => {
    const [warning] = checkOutlinePart(episodeOutline(range(1, 3)), { from: 1, to: 3 }, project);
    expect(warning).toMatchObject({ code: 'format_invalid' });
  });
});

describe('연결·병합·revise 범위(09 7.2.3-3·5, 10 3.6)', () => {
  it('FR-115 09 7.2.3-3: 연결용 앞 항목은 마지막 3개, 1,050자를 넘으면 앞 항목부터 뺀다', () => {
    const prev = lastOutlineItems(items(range(1, 10)), 3, 1_050);
    expect(prev).toMatch(/^### 8화:/);
    expect(prev).toContain('### 10화:');
    const short = lastOutlineItems(items(range(1, 10)), 3, 150);
    expect(short).toMatch(/^### 10화:/);
    expect(lastOutlineItems('', 3, 1_050)).toBeNull();
  });

  it('FR-115 09 7.2.3-5: 분할 결과를 이어 붙인 ⑤는 구조 검사 경고 0개', () => {
    const merged = mergeOutlineParts([items(range(1, 4)), `${items(range(5, 10))}\n\n`]);
    expect(merged).toBe(episodeOutline(range(1, 10)).replace(/\n+$/, ''));
    expect(
      validateDocumentStructure('episode_outline', merged, { ...project, totalEpisodes: 10 }),
    ).toEqual([]);
  });

  it('FR-115 10 3.6: 범위 떡밥 행은 심는·회수 회차가 범위 안인 행만, 없으면 "없음"', () => {
    const plan = outlineArcPlanOf(ARC_STRUCTURE);
    expect(plan.arcs).toEqual([
      { from: 1, to: 5 },
      { from: 6, to: 10 },
    ]);
    const rows = foreshadowingRowsFor(plan.foreshadowing, { from: 6, to: 10 });
    expect(rows).toContain('| F-001 | 잉크 얼룩 | 1 | 6 |');
    expect(rows).toContain('| F-002 | 사라진 쪽 | 2 | 8 |');
    expect(rows).not.toContain('F-003');
    expect(foreshadowingRowsFor(plan.foreshadowing, { from: 9, to: 10 })).toBe('없음');
  });

  it('FR-122 D-728: ⑤ revise는 현재 버전 중 범위 항목만 싣는다', () => {
    const picked = outlineItemsInRange(episodeOutline(range(1, 10)), { from: 4, to: 5 });
    expect(picked).toMatch(/^### 4화:/);
    expect(picked).toContain('### 5화:');
    expect(picked).not.toContain('### 6화:');
    expect(outlineItemsInRange(episodeOutline(range(1, 3)), { from: 41, to: 80 })).toBe(
      '(이 범위 항목 없음)',
    );
  });
});
