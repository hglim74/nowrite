// 저작권 검토 패널 표시 규칙(06 FR-472·FR-491·FR-492, 11 7.3·7.5·8.2). 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  canHighlight,
  comparisonView,
  documentReportsQuery,
  EXTERNAL_NOT_CHECKED,
  externalPlagiarismLine,
  firstBlockFinding,
  highlightRanges,
  itemLabel,
  itemRows,
  type PanelFinding,
  type PanelReportDetail,
  reportHref,
  reportScopeLabel,
  ruleIdOf,
  sortFindings,
  warnSummaries,
} from '@/lib/ui/copyright-panel';

const finding = (patch: Partial<PanelFinding>): PanelFinding => ({
  id: 'f',
  itemCode: 'text_similarity',
  ordinal: 0,
  verdict: 'warn',
  spanStart: null,
  spanEnd: null,
  section: null,
  excerpt: null,
  unlocated: false,
  evidence: '근거',
  comparison: null,
  ...patch,
});

const detail = (findings: PanelFinding[]): PanelReportDetail => ({
  report: {
    id: 'r1',
    verdict: 'block',
    items: [
      { itemCode: 'input_filter', applicable: true, verdict: 'pass' },
      { itemCode: 'proper_noun', applicable: false, verdict: null },
      { itemCode: 'text_similarity', applicable: true, verdict: 'block' },
    ],
    versionNo: 3,
    documentVersionId: 'v3',
    episodeVersionId: null,
    checkCompletedAt: '2027-01-02T00:00:00.000Z',
    externalPlagiarism: { status: 'not_checked', provider: 'none' },
  },
  findings,
  disclaimer: { version: 'd1', text: '고지' },
});

describe('FR-472 항목 행·카드 순서', () => {
  it('FR-472 AC-472-1: 카드는 block → warn → note, 같은 판정은 시작 위치(위치 없음은 뒤) → ordinal', () => {
    const sorted = sortFindings([
      finding({ id: 'n', verdict: 'pass', spanStart: 0, spanEnd: 1 }),
      finding({ id: 'w-none', verdict: 'warn', ordinal: 0 }),
      finding({ id: 'w-10', verdict: 'warn', spanStart: 10, spanEnd: 20, ordinal: 2 }),
      finding({ id: 'w-5', verdict: 'warn', spanStart: 5, spanEnd: 8, ordinal: 3 }),
      finding({ id: 'b', verdict: 'block', spanStart: 50, spanEnd: 60 }),
    ]);
    expect(sorted.map((f) => f.id)).toEqual(['b', 'w-5', 'w-10', 'w-none', 'n']);
  });

  it('FR-472: 비적용 항목은 판정 없이(해당 없음), finding은 항목별로 묶는다', () => {
    const rows = itemRows(
      detail([
        finding({ id: 'a', itemCode: 'text_similarity', verdict: 'block' }),
        finding({ id: 'b', itemCode: 'quotation' }),
      ]),
    );
    expect(rows.map((r) => [r.label, r.applicable, r.verdict, r.findings.length])).toEqual([
      ['입력 필터', true, 'pass', 0],
      ['고유명사 충돌', false, null, 0],
      ['텍스트 유사도', true, 'block', 1],
    ]);
    expect(itemLabel('unknown')).toBe('기타');
  });

  it('FR-472: 근거의 규칙 ID를 뽑는다', () => {
    expect(ruleIdOf('연속 일치 60자(R-TX-2)')).toBe('R-TX-2');
    expect(ruleIdOf('규칙 없음')).toBeNull();
  });

  it('FR-472: 비교 대상 — 외부 URL은 http(s)만 링크, 자체 생성물은 프로젝트 링크', () => {
    expect(
      comparisonView({
        sourceType: 'web',
        title: '작품',
        creator: '작가',
        url: 'https://example.com/a',
      }),
    ).toEqual({ text: '작품 · 작가', href: 'https://example.com/a', external: true });
    expect(
      comparisonView({ sourceType: 'web', title: '작품', url: 'javascript:alert(1)' }),
    ).toEqual({ text: '작품', href: null, external: false });
    expect(
      comparisonView({
        sourceType: 'self_corpus',
        title: '예전 작품',
        sourceRef: { projectId: 'p2', versionId: 'v9' },
      }),
    ).toEqual({ text: '자체 프로젝트 ‘예전 작품’', href: '/projects/p2', external: false });
    expect(comparisonView(null)).toBeNull();
  });
});

describe('FR-472 이전 검사·강조 조건(11 8.2)', () => {
  it('FR-472 AC-472-2: 현재 버전이 아닌 보고서는 "이전 버전 v{n} 기준"', () => {
    expect(reportScopeLabel('v3', 3, 'v3')).toBeNull();
    expect(reportScopeLabel('v2', 2, 'v3')).toBe('이전 버전 v2 기준');
    expect(reportScopeLabel(null, 1, 'v3')).toBe('이전 버전 v1 기준');
  });

  it('FR-472 AC-472-2: 강조는 검사 버전 = 현재 버전이고 편집하지 않았을 때만', () => {
    expect(canHighlight('v3', 'v3', false)).toBe(true);
    expect(canHighlight('v3', 'v3', true)).toBe(false);
    expect(canHighlight('v2', 'v3', false)).toBe(false);
    expect(canHighlight(null, null, false)).toBe(false);
  });

  it('FR-472 GWT-472-1 AC-472-1: block 1건·warn 2건 → 빨강 1·노랑 2, note·위치 없음은 강조 없음', () => {
    const ranges = highlightRanges(
      [
        finding({ id: 'b', verdict: 'block', spanStart: 0, spanEnd: 2 }),
        finding({ id: 'w1', verdict: 'warn', spanStart: 3, spanEnd: 5 }),
        finding({ id: 'w2', verdict: 'warn', spanStart: 6, spanEnd: 8 }),
        finding({ id: 'n', verdict: 'pass', spanStart: 0, spanEnd: 8 }),
        finding({ id: 'u', verdict: 'warn', unlocated: true }),
      ],
      '가나 다라 마바',
    );
    expect(ranges.filter((r) => r.verdict === 'block')).toHaveLength(1);
    expect(ranges.filter((r) => r.verdict === 'warn')).toHaveLength(2);
  });

  it('FR-472: 코드포인트 오프셋을 UTF-16 위치로 바꾸고 본문 밖은 자른다', () => {
    const ranges = highlightRanges(
      [
        finding({ id: 'a', spanStart: 1, spanEnd: 3 }),
        finding({ id: 'b', spanStart: 10, spanEnd: 12 }),
      ],
      '😀가나',
    );
    expect(ranges).toEqual([{ findingId: 'a', verdict: 'warn', from: 2, to: 4 }]);
  });

  it('11 7.5 [걸린 부분 보기]: 카드 순서로 첫 block', () => {
    expect(
      firstBlockFinding([
        finding({ id: 'w', verdict: 'warn', spanStart: 0, spanEnd: 1 }),
        finding({ id: 'b2', verdict: 'block', spanStart: 9, spanEnd: 10 }),
        finding({ id: 'b1', verdict: 'block', spanStart: 4, spanEnd: 5 }),
      ])?.id,
    ).toBe('b1');
    expect(firstBlockFinding([finding({})])).toBeNull();
  });
});

describe('FR-492·11 7.3 보조 표시', () => {
  it('FR-492 GWT-492-1: 외부 표절 미실시 안내', () => {
    expect(externalPlagiarismLine({ status: 'not_checked' })).toBe(EXTERNAL_NOT_CHECKED);
    expect(externalPlagiarismLine({ status: 'checked' })).toBeNull();
  });

  it('11 7.3: 경고 승인 모달 — 항목 순서대로 warn 수와 첫 3건 요약, 발췌는 40자에서 자른다', () => {
    const summaries = warnSummaries([
      finding({ id: 'q', itemCode: 'quotation', evidence: '인용 근거' }),
      ...[0, 1, 2, 3].map((k) =>
        finding({
          id: `t${String(k)}`,
          itemCode: 'text_similarity',
          spanStart: k,
          spanEnd: k + 1,
          excerpt: k === 0 ? '가'.repeat(45) : '짧은 발췌',
          evidence: `근거${String(k)}`,
        }),
      ),
      finding({ id: 'b', itemCode: 'text_similarity', verdict: 'block' }),
    ]);
    expect(summaries.map((s) => [s.label, s.count, s.lines.length])).toEqual([
      ['텍스트 유사도', 4, 3],
      ['인용', 1, 1],
    ]);
    expect(summaries[0]?.lines[0]).toBe(`텍스트 유사도: ‘${'가'.repeat(40)}…’ — 근거0`);
    expect(summaries[1]?.lines[0]).toBe('인용: 인용 근거');
  });

  it('FR-472: 보고서 링크·이전 보고서 필터', () => {
    expect(reportHref('p1', 'r1')).toBe('/projects/p1/reviews/r1');
    expect(documentReportsQuery('worldbuilding')).toBe(
      'targetType=document&docTypes=worldbuilding',
    );
  });
});
