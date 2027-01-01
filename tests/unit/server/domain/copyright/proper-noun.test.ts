// 고유명사 후보 정리·판정 규칙(06 FR-420·FR-421, 14 8.3 CF-PN, T-303 A). LLM 분류 결과는 fake 값으로 넣는다.
// 웹 검색·캐시·작업 실패(CF-PN-09·10·11)는 T-303 B의 검사 항목 테스트가 맡는다.
import { describe, expect, it } from 'vitest';

import type { WebSearchHit } from '@/db/schema/json-types';
import {
  buildProperNounOutcome,
  extractedCandidates,
  judgeCandidate,
  normalizeProperNoun,
  planProperNounSearch,
  properNounQuery,
  SNIPPET_MAX,
  sortCandidates,
  toCandidates,
  verifySources,
  type JudgedProperNoun,
  type ProperNounCandidate,
  type ProperNounClassification,
} from '@/server/domain/copyright';

const candidate = (
  name: string,
  kind: ProperNounCandidate['kind'] = 'person',
  start: number | null = 0,
): ProperNounCandidate => ({
  name,
  normalizedName: normalizeProperNoun(name),
  kind,
  firstSpan: start === null ? null : { start, end: start + Array.from(name).length },
  source: 'parsed',
});

const hit = (url: string, title = '기존 작품'): WebSearchHit => ({
  url,
  title,
  snippet: `${title} 소개`,
});

const classification = (
  overrides: Partial<ProperNounClassification> = {},
): ProperNounClassification => ({
  matchType: 'exact',
  sourceKind: 'character',
  distinctiveness: 'high',
  sources: [],
  ...overrides,
});

const judged = (
  c: ProperNounCandidate,
  cls: ProperNounClassification,
  hits: readonly WebSearchHit[],
  cached = false,
): JudgedProperNoun => ({
  candidate: c,
  classification: cls,
  sources: verifySources(cls.sources, hits),
  cached,
});

const source = (url: string) => ({
  url,
  work: '기존 작품',
  medium: '웹소설',
  description: '주인공',
});

describe('FR-420 후보 정리', () => {
  it('normalizedName은 NFC·소문자·공백 제거, 1자 이름과 중복은 뺀다', () => {
    const text = '강 도윤은 Sky Tower에서 강도윤을 불렀다. 휘';
    const out = toCandidates(
      text,
      [
        { name: '강 도윤', kind: 'person' },
        { name: '강도윤', kind: 'person' },
        { name: 'Sky Tower', kind: 'place' },
        { name: '휘', kind: 'person' },
      ],
      'parsed',
    );
    expect(out.map((c) => c.normalizedName)).toEqual(['강도윤', 'skytower']);
    expect(out[0]?.firstSpan).toEqual({ start: 0, end: 4 });
    expect(out[1]?.firstSpan).toEqual({ start: 6, end: 15 });
  });

  it('AC-420-2 CF-PN-12 설정 사전에 있는 이름은 신규 후보에서 뺀다', () => {
    const text = '이서준과 강도윤이 만났다.';
    const out = extractedCandidates(
      text,
      [
        { name: '이서준', kind: 'person' },
        { name: '강도윤', kind: 'person' },
      ],
      new Set(['이서준']),
    );
    expect(out.map((c) => c.name)).toEqual(['강도윤']);
    expect(out[0]?.source).toBe('llm_extracted');
  });

  it('LLM 추출 후보는 최대 30개만 남긴다', () => {
    const names = Array.from({ length: 35 }, (_, i) => ({
      name: `인물${String(i)}호`,
      kind: 'person' as const,
    }));
    expect(extractedCandidates('', names, new Set())).toHaveLength(30);
  });

  it('정렬은 제목 > 인물 > 능력 > 지명 > 조직, 같은 종류는 첫 등장 순서(위치 모름은 뒤)', () => {
    const sorted = sortCandidates([
      candidate('흑룡단', 'organization', 1),
      candidate('아스란', 'place', 2),
      candidate('무명인', 'person', null),
      candidate('강도윤', 'person', 30),
      candidate('천공검', 'ability', 0),
      candidate('이서준', 'person', 5),
      candidate('검의 노래', 'title', 100),
    ]);
    expect(sorted.map((c) => c.name)).toEqual([
      '검의 노래',
      '이서준',
      '강도윤',
      '무명인',
      '천공검',
      '아스란',
      '흑룡단',
    ]);
  });

  it('NFR-802 웹 검색 질의에는 후보 이름 외 원문 문장이 없다', () => {
    expect(properNounQuery({ name: '나 혼자만 레벨업', kind: 'title' })).toBe(
      '"나 혼자만 레벨업" 소설 OR 웹툰 OR 드라마 OR 영화 OR 게임',
    );
    expect(properNounQuery({ name: '천마"신교', kind: 'person' })).toBe(
      '"천마신교" 웹소설 OR 웹툰 OR 등장인물 OR 세계관',
    );
  });
});

describe('D-86 후보 상한', () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      candidate(`인물${String(i).padStart(3, '0')}`, 'person', i),
    );

  it('CF-PN-08 AC-421-4 GWT-421-2 신규 후보 75개 → 60개 검색, notSearched 15개', () => {
    const plan = planProperNounSearch(many(75), 60, () => false);
    expect(plan.toSearch).toHaveLength(60);
    expect(plan.notSearched).toHaveLength(15);
    expect(plan.notSearched[0]?.name).toBe('인물060');
  });

  it('캐시에 있는 이름은 상한에 세지 않는다', () => {
    const plan = planProperNounSearch(many(70), 60, (c) => Number(c.name.slice(2)) < 10);
    expect(plan.cached).toHaveLength(10);
    expect(plan.toSearch).toHaveLength(60);
    expect(plan.notSearched).toHaveLength(0);
  });

  it('R-PN-7 61번째 후보는 미검사 기록 + 항목 최소 warn', () => {
    const plan = planProperNounSearch(many(61), 60, () => false);
    expect(plan.notSearched.map((c) => c.name)).toEqual(['인물060']);
    const passing = plan.toSearch.map((c) =>
      judged(c, classification({ matchType: 'none', distinctiveness: 'low' }), []),
    );
    const outcome = buildProperNounOutcome(passing, plan.notSearched);
    expect(outcome.verdict).toBe('warn');
    expect(outcome.notSearched).toEqual([
      { name: '인물060', normalizedName: '인물060', kind: 'person' },
    ]);
    expect(outcome.findings).toHaveLength(1);
    expect(outcome.findings[0]).toMatchObject({ verdict: 'warn', span: null });
    expect(outcome.findings[0]?.evidence).toContain('검사하지 못한 고유명사 1개');
  });
});

describe('FR-421 판정 규칙표', () => {
  it('CF-PN-01 AC-421-1 GWT-421-1 제목 완전 일치 + 출처 1 → block R-PN-2', () => {
    const c = candidate('나 혼자만 레벨업', 'title');
    const url = 'https://example.com/solo';
    const outcome = buildProperNounOutcome(
      [
        judged(
          c,
          classification({
            sourceKind: 'work_title',
            distinctiveness: 'medium',
            sources: [source(url)],
          }),
          [hit(url, '나 혼자만 레벨업')],
        ),
      ],
      [],
    );
    expect(outcome.verdict).toBe('block');
    expect(outcome.checkedNames[0]).toMatchObject({ verdict: 'block', rule: 'R-PN-2' });
    expect(outcome.findings[0]?.details).toMatchObject({
      rule: 'R-PN-2',
      kind: 'title',
      cached: false,
    });
    expect(outcome.findings[0]?.comparison).toMatchObject({ sourceType: 'web', url });
  });

  it('CF-PN-02 제목 부분 일치 → warn R-PN-3', () => {
    expect(
      judgeCandidate(
        'title',
        { matchType: 'partial', sourceKind: 'work_title', distinctiveness: 'medium' },
        0,
      ),
    ).toEqual({ verdict: 'warn', rule: 'R-PN-3' });
  });

  it('CF-PN-03 exact·high·출처 2 → block R-PN-4', () => {
    expect(
      judgeCandidate(
        'person',
        { matchType: 'exact', sourceKind: 'organization', distinctiveness: 'high' },
        2,
      ),
    ).toEqual({ verdict: 'block', rule: 'R-PN-4' });
  });

  it('CF-PN-04 AC-421-2 흔한 이름(low) → pass R-PN-1, finding 없음', () => {
    const outcome = buildProperNounOutcome(
      [judged(candidate('김민준'), classification({ distinctiveness: 'low' }), [])],
      [],
    );
    expect(outcome.verdict).toBe('pass');
    expect(outcome.findings).toEqual([]);
    expect(outcome.checkedNames[0]).toMatchObject({ name: '김민준', rule: 'R-PN-1' });
  });

  it('CF-PN-05 GWT-421-3 exact·medium → warn R-PN-5', () => {
    expect(
      judgeCandidate(
        'person',
        { matchType: 'exact', sourceKind: 'character', distinctiveness: 'medium' },
        1,
      ),
    ).toEqual({ verdict: 'warn', rule: 'R-PN-5' });
  });

  it('CF-PN-06 AC-421-3 EC-CR-08 R-EX-CR-6 검색 결과에 없는 URL은 버려 출처 0 → 최대 warn', () => {
    const cls = classification({ sources: [source('https://hallucinated.example/x')] });
    const one = judged(candidate('천마신교'), cls, [hit('https://example.com/real')]);
    expect(one.sources).toEqual([]);
    const outcome = buildProperNounOutcome([one], []);
    expect(outcome.verdict).toBe('warn');
    expect(outcome.checkedNames[0]?.rule).toBe('R-PN-5');
    const titleOutcome = buildProperNounOutcome(
      [
        judged(
          candidate('검의 노래', 'title'),
          classification({ sourceKind: 'work_title', sources: cls.sources }),
          [],
        ),
      ],
      [],
    );
    expect(titleOutcome.verdict).toBe('warn');
  });

  it('CF-PN-07 EC-CR-03 R-EX-CR-8 검색 정상 0건(none) → pass', () => {
    const outcome = buildProperNounOutcome(
      [judged(candidate('아스란'), classification({ matchType: 'none' }), [])],
      [],
    );
    expect(outcome.verdict).toBe('pass');
    expect(outcome.findings).toEqual([]);
  });

  it('R-PN-6 partial·high → warn, R-PN-6b 그 밖의 partial → pass note 1건', () => {
    expect(
      judgeCandidate(
        'ability',
        { matchType: 'partial', sourceKind: 'ability', distinctiveness: 'high' },
        1,
      ),
    ).toEqual({ verdict: 'warn', rule: 'R-PN-6' });
    const outcome = buildProperNounOutcome(
      [
        judged(
          candidate('천공검'),
          classification({ matchType: 'partial', distinctiveness: 'medium' }),
          [],
        ),
      ],
      [],
    );
    expect(outcome.verdict).toBe('pass');
    expect(outcome.findings).toHaveLength(1);
    expect(outcome.findings[0]).toMatchObject({ verdict: 'pass', details: { rule: 'R-PN-6b' } });
  });

  it('brand 일치는 warn으로 기록한다', () => {
    expect(
      judgeCandidate(
        'organization',
        { matchType: 'exact', sourceKind: 'brand', distinctiveness: 'high' },
        1,
      ),
    ).toEqual({ verdict: 'warn', rule: 'R-PN-4' });
  });

  it('후보 0개면 pass', () => {
    expect(buildProperNounOutcome([], [])).toMatchObject({ verdict: 'pass', findings: [] });
  });

  it('L-9 출처 발췌는 300자까지만 저장한다', () => {
    const url = 'https://example.com/long';
    const [verified] = verifySources(
      [source(url)],
      [{ url, title: 't', snippet: '가'.repeat(500) }],
    );
    expect(Array.from(verified?.snippet ?? '')).toHaveLength(SNIPPET_MAX);
  });
});
