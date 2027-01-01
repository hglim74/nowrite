// 인용·상표·실존 인물 판정 규칙(06 FR-450 R-QT-1~6, FR-451 R-TP-1~8, D-90, 10 5.2.5·5.2.6, 14 8.5·8.6, T-306).
// LLM 분류 결과는 fake 값으로 넣는다. 공동 심사 호출·작업 실패는 tests/integration/copyright/quotation-trademark.test.ts가 맡는다.
import { describe, expect, it } from 'vitest';

import {
  buildEntityOutcome,
  buildQuotationOutcome,
  type Entity,
  entitySummary,
  h2SectionAt,
  isHistoricalPerson,
  judgeEntity,
  judgeQuotation,
  kstYearOf,
  mergeEntities,
  mergeQuotations,
  normalizedQuoteLength,
  type Quotation,
  quotationSummary,
} from '@/server/domain/copyright';

const THRESHOLDS = { warnChars: 20, blockChars: 50 };
const YEAR = 2026;

const quotation = (overrides: Partial<Quotation> = {}): Quotation => ({
  kind: 'dialogue',
  quote: '가'.repeat(10),
  sourceWork: '어떤 영화',
  creator: null,
  verbatim: true,
  lineCount: 0,
  creatorDeathYear: null,
  reason: '유명 대사를 그대로 옮겼다',
  ...overrides,
});

const entity = (overrides: Partial<Entity> = {}): Entity => ({
  entityType: 'real_person',
  name: '실존 배우',
  quote: '실존 배우',
  usage: 'mention',
  livingStatus: 'living',
  deathYear: null,
  reason: '실존 인물이다',
  ...overrides,
});

const judgeQ = (overrides: Partial<Quotation>, length: number) =>
  judgeQuotation(quotation(overrides), length, YEAR, THRESHOLDS);

describe('14 8.5 CF-QT 인용 판정 judgeQuotation(06 FR-450)', () => {
  it('CF-QT-01 GWT-450-1 AC-450-1 lyrics·verbatim·lineCount 1, L 8 → block R-QT-3', () => {
    expect(judgeQ({ kind: 'lyrics', lineCount: 1 }, 8)).toEqual({
      verdict: 'block',
      rule: 'R-QT-3',
      note: null,
    });
  });

  it('CF-QT-02 poem·lineCount 0: L 10 → block R-QT-3, L 9 → R-QT-3 불충족(다음 규칙 없음 → note)', () => {
    expect(judgeQ({ kind: 'poem', lineCount: 0 }, 10)).toMatchObject({
      verdict: 'block',
      rule: 'R-QT-3',
    });
    expect(judgeQ({ kind: 'poem', lineCount: 0 }, 9)).toEqual({
      verdict: 'pass',
      rule: null,
      note: null,
    });
  });

  it('CF-QT-03 AC-450-3 dialogue·verbatim: L 50 block R-QT-4 / 49·25·20 warn R-QT-5 / 19 pass R-QT-6', () => {
    expect(judgeQ({}, 50)).toMatchObject({ verdict: 'block', rule: 'R-QT-4' });
    expect(judgeQ({}, 49)).toMatchObject({ verdict: 'warn', rule: 'R-QT-5' });
    expect(judgeQ({}, 25)).toMatchObject({ verdict: 'warn', rule: 'R-QT-5' });
    expect(judgeQ({}, 20)).toMatchObject({ verdict: 'warn', rule: 'R-QT-5' });
    expect(judgeQ({}, 19)).toMatchObject({ verdict: 'pass', rule: 'R-QT-6' });
    // 작품 미상의 짧은 대사·산문은 어떤 규칙에도 맞지 않아 note다(D-742)
    expect(judgeQ({ kind: 'prose', sourceWork: null }, 19)).toEqual({
      verdict: 'pass',
      rule: null,
      note: null,
    });
  });

  it('CF-QT-04 AC-450-4 verbatim = false(제목만 언급) → pass R-QT-1, 가사라도 같다', () => {
    expect(judgeQ({ kind: 'lyrics', verbatim: false, lineCount: 3 }, 80)).toEqual({
      verdict: 'pass',
      rule: 'R-QT-1',
      note: null,
    });
  });

  it('CF-QT-05 AC-450-2 creatorDeathYear + 70 < 검사 연도 → pass R-QT-2 note public_domain_candidate', () => {
    expect(judgeQ({ kind: 'poem', lineCount: 4, creatorDeathYear: 1934 }, 80)).toEqual({
      verdict: 'pass',
      rule: 'R-QT-2',
      note: 'public_domain_candidate',
    });
    // 경계: 1956 + 70 = 2026은 만료가 아니다
    expect(judgeQ({ kind: 'poem', lineCount: 4, creatorDeathYear: 1956 }, 80)).toMatchObject({
      verdict: 'block',
      rule: 'R-QT-3',
    });
  });

  it('06 FR-450 L = quote의 FR-440 정규화 길이(공백 제거, 문장부호는 센다)', () => {
    expect(normalizedQuoteLength('너를 사랑해, 오늘도!')).toBe(10);
  });
});

describe('14 8.6 CF-TP 상표·실존 인물 판정 judgeEntity(06 FR-451)', () => {
  it('CF-TP-01 GWT-451-1 AC-451-1 생존 인물 negative → block R-TP-3', () => {
    expect(judgeEntity(entity({ usage: 'negative' }), YEAR)).toEqual({
      verdict: 'block',
      rule: 'R-TP-3',
    });
  });

  it('CF-TP-02 AC-451-4 근현대 인물(생사 불명) character → warn R-TP-4, mention·background → pass R-TP-5', () => {
    const unknown = { livingStatus: 'unknown' as const };
    expect(judgeEntity(entity({ ...unknown, usage: 'character' }), YEAR)).toEqual({
      verdict: 'warn',
      rule: 'R-TP-4',
    });
    expect(judgeEntity(entity({ usage: 'mention' }), YEAR)).toEqual({
      verdict: 'pass',
      rule: 'R-TP-5',
    });
    expect(judgeEntity(entity({ usage: 'background' }), YEAR).rule).toBe('R-TP-5');
    // 사망 후 100년 미만도 근현대 인물이다
    expect(
      judgeEntity(entity({ livingStatus: 'deceased', deathYear: 1950, usage: 'negative' }), YEAR),
    ).toMatchObject({ verdict: 'block', rule: 'R-TP-3' });
    // 표에 없는 근현대 인물 usage는 가까운 규칙으로 본다(D-742)
    expect(judgeEntity(entity({ usage: 'product_defect' }), YEAR).rule).toBe('R-TP-3');
    expect(judgeEntity(entity({ usage: 'in_world_name' }), YEAR).rule).toBe('R-TP-4');
  });

  it('CF-TP-03 AC-451-2·3 역사 인물(deathYear 1450) negative → warn R-TP-1 / character → pass R-TP-2', () => {
    const historical = { livingStatus: 'deceased' as const, deathYear: 1450 };
    expect(judgeEntity(entity({ ...historical, usage: 'negative' }), YEAR)).toEqual({
      verdict: 'warn',
      rule: 'R-TP-1',
    });
    expect(judgeEntity(entity({ ...historical, usage: 'character' }), YEAR)).toEqual({
      verdict: 'pass',
      rule: 'R-TP-2',
    });
    // 경계: deathYear + 100 ≤ 검사 연도
    expect(isHistoricalPerson(1926, YEAR)).toBe(true);
    expect(isHistoricalPerson(1927, YEAR)).toBe(false);
    expect(isHistoricalPerson(null, YEAR)).toBe(false);
  });

  it('CF-TP-04 상표 product_defect·negative → block R-TP-6', () => {
    const trademark = { entityType: 'trademark' as const, livingStatus: null };
    expect(judgeEntity(entity({ ...trademark, usage: 'product_defect' }), YEAR)).toEqual({
      verdict: 'block',
      rule: 'R-TP-6',
    });
    expect(judgeEntity(entity({ ...trademark, usage: 'negative' }), YEAR).rule).toBe('R-TP-6');
  });

  it('CF-TP-05 AC-451-5 상표 in_world_name → warn R-TP-7 / background·mention·character → pass R-TP-8', () => {
    const trademark = { entityType: 'trademark' as const, livingStatus: null };
    expect(judgeEntity(entity({ ...trademark, usage: 'in_world_name' }), YEAR)).toEqual({
      verdict: 'warn',
      rule: 'R-TP-7',
    });
    for (const usage of ['background', 'mention', 'character'] as const) {
      expect(judgeEntity(entity({ ...trademark, usage }), YEAR)).toEqual({
        verdict: 'pass',
        rule: 'R-TP-8',
      });
    }
  });
});

const TEXT = [
  '## 3화',
  '라디오에서 너를 사랑해 오늘도 내일도 후렴이 흘러나왔다.',
  '## 4화',
  '실존 배우가 살인 용의자로 지목됐다. 편의점에서 콜라를 샀다.',
].join('\n');

describe('06 FR-450·451 항목 결과 buildQuotationOutcome·buildEntityOutcome(10 5.2.6)', () => {
  const options = { text: TEXT, checkYear: YEAR, sectionAt: h2SectionAt };

  it('CF-QT-01 인용 finding: 위치·H2 section·evidence "R-QT-3: …"·details·comparison', () => {
    const out = buildQuotationOutcome(
      [
        quotation({
          kind: 'lyrics',
          quote: '너를 사랑해 오늘도 내일도',
          sourceWork: '어떤 노래',
          creator: '작사가',
          lineCount: 1,
        }),
        quotation({ quote: '없는 문장', verbatim: false, sourceWork: null }),
      ],
      THRESHOLDS,
      options,
    );
    expect(out.verdict).toBe('block');
    const [first, second] = out.findings;
    expect(first).toMatchObject({
      verdict: 'block',
      section: '3화',
      excerpt: '너를 사랑해 오늘도 내일도',
      comparison: { sourceType: 'llm_knowledge', title: '어떤 노래', creator: '작사가' },
      details: {
        kind: 'lyrics',
        sourceWork: '어떤 노래',
        creator: '작사가',
        verbatim: true,
        lineCount: 1,
        normalizedLength: 11,
        creatorDeathYear: null,
        rule: 'R-QT-3',
      },
    });
    expect(first?.evidence).toMatch(/^R-QT-3: \[가사\] ‘어떤 노래’ 인용\(정규화 11자\) — /);
    expect(first?.span).not.toBeNull();
    // 위치를 못 찾으면 span null(06 FR-403), 작품 미상이면 comparison null
    expect(second).toMatchObject({ verdict: 'pass', span: null, section: null, comparison: null });
    expect(second?.evidence).toMatch(/^R-QT-1: /);
    expect(quotationSummary(out)).toBe('인용 2건 — 차단 1·경고 0·note 1');
  });

  it('CF-QT-05 R-QT-2 finding details.note = public_domain_candidate', () => {
    const out = buildQuotationOutcome(
      [quotation({ kind: 'poem', lineCount: 2, creatorDeathYear: 1934 })],
      THRESHOLDS,
      options,
    );
    expect(out.verdict).toBe('pass');
    expect(out.findings[0]?.details).toMatchObject({
      rule: 'R-QT-2',
      note: 'public_domain_candidate',
    });
  });

  it('CF-TP-01 실존 인물·상표 finding: 가장 심한 판정, evidence "R-TP-3: 근현대 인물 …"', () => {
    const out = buildEntityOutcome(
      [
        entity({ quote: '실존 배우가 살인 용의자로 지목됐다', usage: 'negative' }),
        entity({
          entityType: 'trademark',
          name: '콜라',
          quote: '콜라',
          usage: 'background',
          livingStatus: null,
        }),
      ],
      options,
    );
    expect(out.verdict).toBe('block');
    expect(out.findings[0]).toMatchObject({
      verdict: 'block',
      section: '4화',
      comparison: null,
      details: {
        entityType: 'real_person',
        name: '실존 배우',
        usage: 'negative',
        livingStatus: 'living',
        deathYear: null,
        rule: 'R-TP-3',
      },
    });
    expect(out.findings[0]?.evidence).toMatch(/^R-TP-3: 근현대 인물 ‘실존 배우’ 부정적 맥락 — /);
    expect(out.findings[1]).toMatchObject({ verdict: 'pass', details: { rule: 'R-TP-8' } });
    expect(entitySummary(out)).toBe('실존 인물·상표 2건 — 차단 1·경고 0·note 1');
  });

  it('06 FR-450·451 항목 판정: 0건이면 pass', () => {
    const q = buildQuotationOutcome([], THRESHOLDS, options);
    const e = buildEntityOutcome([], options);
    expect([q.verdict, e.verdict]).toEqual(['pass', 'pass']);
    expect(quotationSummary(q)).toBe('기존 저작물 인용 없음');
    expect(entitySummary(e)).toBe('실존 인물·상표 등장 없음');
  });
});

describe('10 5.2.6 분할 묶음 합치기', () => {
  it('10 5.2.6 같은 quote 위치의 인용은 1건, 인물·상표는 위치·종류·이름이 모두 같을 때만 1건', () => {
    const q = quotation({ quote: '너를 사랑해' });
    expect(
      mergeQuotations(TEXT, [[q], [{ ...q, reason: '다른 묶음' }, quotation({ quote: '후렴' })]]),
    ).toEqual([q, quotation({ quote: '후렴' })]);

    const actor = entity({ quote: '실존 배우가 살인 용의자로 지목됐다' });
    const other = { ...actor, name: '다른 배우' };
    expect(mergeEntities(TEXT, [[actor], [actor, other]])).toEqual([actor, other]);
  });
});

describe('10 5.2.5 검사 연도 = 서버 시각 KST 연도', () => {
  it('10 5.2.5 UTC 12-31 15:00 → KST 다음 해', () => {
    expect(kstYearOf(new Date(Date.UTC(2026, 11, 31, 14, 59)))).toBe(2026);
    expect(kstYearOf(new Date(Date.UTC(2026, 11, 31, 15, 0)))).toBe(2027);
  });
});
