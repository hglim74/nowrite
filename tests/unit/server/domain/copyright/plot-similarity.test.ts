// 설정·플롯 유사도 판정 규칙(06 FR-430 R-PL-1~4, D-91, 10 5.2.4·5.2.6, 14 8.4 CF-PL, T-304). LLM 일치 요소는 fake 값으로 넣는다.
// 후보 탐색·LLM 심사·작업 실패(CF-PL-06·07)는 tests/integration/copyright/plot-similarity.test.ts가 맡는다.
import { describe, expect, it } from 'vitest';

import {
  buildPlotSimilarityOutcome,
  h2SectionAt,
  judgeWork,
  mergePlotMatches,
  type PlotCategory,
  type PlotMatch,
  type PlotSourceWork,
  plotSimilaritySummary,
  splitForLlm,
} from '@/server/domain/copyright';

const TEXT = [
  '## 인물',
  '몰락 가문 장남 카이엔과 그를 배신한 약혼녀.',
  '## 세계',
  '탑 100층을 오르면 소원 하나를 얻는다.',
  '## 줄거리',
  '처형 뒤 7년 전으로 회귀해 약혼을 깨고 북부 대공과 계약한다.',
].join('\n');

const workX: PlotSourceWork = {
  title: '탑의 서기',
  creator: '김작가',
  platform: '문피아',
  year: 2019,
};
const workY: PlotSourceWork = { title: '검은 정원', creator: null, platform: null, year: null };

const QUOTES: Record<PlotCategory, string> = {
  cast_setup: '몰락 가문 장남 카이엔과 그를 배신한 약혼녀',
  world_rule: '탑 100층을 오르면 소원 하나를 얻는다',
  plot_sequence: '처형 뒤 7년 전으로 회귀해 약혼을 깨고',
  unique_device: '북부 대공과 계약한다',
};

const match = (
  category: PlotCategory,
  work: PlotSourceWork | null = workX,
  overrides: Partial<PlotMatch> = {},
): PlotMatch => ({
  category,
  isConventional: false,
  targetQuote: QUOTES[category],
  sourceType: 'llm_knowledge',
  sourceWork: work,
  sourceRef: null,
  sourceElement: `${work?.title ?? '어떤 작품'}의 ${category}`,
  reason: '구체 조합이 같다',
  ...overrides,
});

const outcomeOf = (matches: PlotMatch[]) =>
  buildPlotSimilarityOutcome(matches, { text: TEXT, sectionAt: h2SectionAt });

describe('06 FR-430 작품 판정 규칙표 judgeWork', () => {
  it('R-PL-1~4: 비관용 범주 목록 → 작품 판정', () => {
    expect(judgeWork(['cast_setup', 'world_rule', 'plot_sequence'])).toEqual({
      verdict: 'block',
      rule: 'R-PL-1',
    });
    expect(judgeWork(['cast_setup', 'world_rule', 'unique_device'])).toEqual({
      verdict: 'block',
      rule: 'R-PL-1',
    });
    expect(judgeWork(['cast_setup', 'world_rule', 'world_rule'])).toEqual({
      verdict: 'warn',
      rule: 'R-PL-2',
    });
    expect(judgeWork(['plot_sequence', 'unique_device'])).toEqual({
      verdict: 'warn',
      rule: 'R-PL-3',
    });
    expect(judgeWork(['plot_sequence'])).toEqual({ verdict: 'pass', rule: 'R-PL-4' });
    expect(judgeWork([])).toEqual({ verdict: 'pass', rule: 'R-PL-4' });
  });
});

describe('14 8.4 CF-PL 항목 판정 buildPlotSimilarityOutcome', () => {
  it('CF-PL-01 AC-430-1 작품 X와 비관용 cast_setup·world_rule·plot_sequence → block R-PL-1', () => {
    const out = outcomeOf([match('cast_setup'), match('world_rule'), match('plot_sequence')]);
    expect(out.verdict).toBe('block');
    expect(out.works).toEqual([
      {
        workKey: '탑의서기',
        title: '탑의 서기',
        creator: '김작가',
        platform: '문피아',
        year: 2019,
        matchedNonConventional: 3,
        categories: ['world_rule', 'cast_setup', 'plot_sequence'],
        verdict: 'block',
        rule: 'R-PL-1',
      },
    ]);
    expect(out.findings).toHaveLength(3);
    expect(out.findings.map((f) => f.verdict)).toEqual(['block', 'block', 'block']);
    const [first] = out.findings;
    expect(first?.evidence).toMatch(
      /^R-PL-1: ‘탑의 서기’\(김작가\/문피아, 2019\)과 비관용 요소 3개 일치 — 차단 — \[인물 구성\]/,
    );
    expect(first?.section).toBe('인물');
    expect(first?.excerpt).toBe(QUOTES.cast_setup);
    expect(first?.comparison).toMatchObject({
      sourceType: 'llm_knowledge',
      title: '탑의 서기',
      creator: '김작가',
      medium: '문피아',
      year: 2019,
    });
    expect(first?.details).toMatchObject({
      category: 'cast_setup',
      isConventional: false,
      sourceType: 'llm_knowledge',
      workKey: '탑의서기',
      rule: 'R-PL-1',
    });
  });

  it('CF-PL-02 AC-430-2 작품 X 3개 중 1개 isConventional → 비관용 2개 → warn R-PL-3, 관용 요소 finding에도 작품 판정', () => {
    const out = outcomeOf([
      match('cast_setup'),
      match('world_rule', workX, { isConventional: true }),
      match('plot_sequence'),
    ]);
    expect(out.verdict).toBe('warn');
    expect(out.works[0]).toMatchObject({
      matchedNonConventional: 2,
      categories: ['cast_setup', 'plot_sequence'],
      rule: 'R-PL-3',
    });
    expect(out.findings.map((f) => [f.verdict, f.details?.rule])).toEqual([
      ['warn', 'R-PL-3'],
      ['warn', 'R-PL-3'],
      ['warn', 'R-PL-3'],
    ]);
    expect(out.findings[1]?.evidence).toContain('(이 요소는 장르 관용)');
  });

  it('CF-PL-03 AC-430-3 작품 X 1개 + 작품 Y 2개 → warn(작품 단위, 합산 안 함)', () => {
    const out = outcomeOf([
      match('plot_sequence'),
      match('cast_setup', workY),
      match('world_rule', workY),
    ]);
    expect(out.verdict).toBe('warn');
    expect(out.works.map((w) => [w.title, w.matchedNonConventional, w.verdict, w.rule])).toEqual([
      ['탑의 서기', 1, 'pass', 'R-PL-4'],
      ['검은 정원', 2, 'warn', 'R-PL-3'],
    ]);
    expect(out.findings[1]?.evidence).toContain('‘검은 정원’과 비관용 요소 2개 일치 — 경고');
  });

  it('CF-PL-04 R-PL-2 world_rule·cast_setup만 3개 → warn', () => {
    const out = outcomeOf([
      match('world_rule'),
      match('cast_setup'),
      match('world_rule', workX, { targetQuote: '소원 하나를 얻는다' }),
    ]);
    expect(out.verdict).toBe('warn');
    expect(out.works[0]).toMatchObject({ matchedNonConventional: 3, rule: 'R-PL-2' });
  });

  it('CF-PL-05 R-PL-4 일치 1개 → pass(note)', () => {
    const out = outcomeOf([match('unique_device')]);
    expect(out.verdict).toBe('pass');
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({ verdict: 'pass', details: { rule: 'R-PL-4' } });
  });

  it('AC-430-4 D-91 자체 생성물 일치 4개 → pass, note finding 4건(comparison self_corpus)', () => {
    const ref = {
      projectId: 'p-other',
      versionId: 'v-other',
      chunkStart: 0,
      chunkEnd: 120,
      label: '다른 작품 「검은 탑」 ② v3',
    };
    const categories: PlotCategory[] = [
      'cast_setup',
      'world_rule',
      'plot_sequence',
      'unique_device',
    ];
    const out = outcomeOf(
      categories.map((c) =>
        match(c, null, { sourceType: 'self_corpus', sourceRef: ref, sourceElement: '겹치는 설정' }),
      ),
    );
    expect(out.verdict).toBe('pass');
    expect(out.works).toEqual([]);
    expect(out.notes).toEqual({ unknownWork: 0, selfCorpus: 4 });
    expect(out.findings.map((f) => f.verdict)).toEqual(['pass', 'pass', 'pass', 'pass']);
    expect(out.findings[0]?.comparison).toEqual({
      sourceType: 'self_corpus',
      title: '다른 작품 「검은 탑」 ② v3',
      snippet: '겹치는 설정',
      sourceRef: { projectId: 'p-other', versionId: 'v-other', span: { start: 0, end: 120 } },
    });
    expect(plotSimilaritySummary(out)).toBe(
      '기존 작품 0편과 비교 — 차단 0·경고 0 · 자체 생성물 note 4건',
    );
  });

  it('06 FR-430 sourceWork = null 요소는 작품으로 묶지 않고 note, 위치를 못 찾으면 span null', () => {
    const out = outcomeOf([
      match('cast_setup', null),
      match('world_rule', null),
      match('plot_sequence', null, { targetQuote: '본문에 없는 문장' }),
    ]);
    expect(out.verdict).toBe('pass');
    expect(out.works).toEqual([]);
    expect(out.notes.unknownWork).toBe(3);
    expect(out.findings[2]).toMatchObject({ span: null, excerpt: null, section: null });
    expect(out.findings[0]?.comparison).toBeNull();
  });

  it('06 FR-430 일치 요소 0개 → pass, finding 없음', () => {
    const out = outcomeOf([]);
    expect(out).toMatchObject({ verdict: 'pass', findings: [], works: [] });
    expect(plotSimilaritySummary(out)).toBe('설정·플롯 일치 요소 없음');
  });

  it('06 FR-430 workKey는 제목의 normalizedName이라 띄어쓰기·대소문자가 달라도 한 작품이다', () => {
    const out = outcomeOf([
      match('cast_setup', { ...workX, title: '탑의 서기' }),
      match('world_rule', { ...workX, title: '탑의서기' }),
      match('plot_sequence', { ...workX, title: ' 탑의  서기 ' }),
    ]);
    expect(out.works).toHaveLength(1);
    expect(out.works[0]?.rule).toBe('R-PL-1');
  });
});

describe('10 5.2.6 분할 묶음 결과 합치기 mergePlotMatches', () => {
  it('10 5.2.6: 같은 workKey + category + targetQuote는 1건, 묶음 순서 유지', () => {
    const a = match('cast_setup');
    const b = match('world_rule');
    const merged = mergePlotMatches([
      [a, b],
      [
        { ...a, sourceWork: { ...workX, title: '탑의서기' }, reason: '다른 이유' },
        match('plot_sequence'),
      ],
    ]);
    expect(merged.map((m) => m.category)).toEqual(['cast_setup', 'world_rule', 'plot_sequence']);
    expect(merged[0]?.reason).toBe('구체 조합이 같다');
  });

  it('10 5.2.6: 범주·작품이 다르면 합치지 않는다. 자체 생성물은 출처 버전으로 구분한다', () => {
    const self = (versionId: string): PlotMatch =>
      match('cast_setup', null, {
        sourceType: 'self_corpus',
        sourceRef: { projectId: 'p', versionId, chunkStart: 0, chunkEnd: 1, label: 'x' },
      });
    const merged = mergePlotMatches([
      [match('cast_setup'), match('cast_setup', workY), self('v1')],
      [self('v1'), self('v2')],
    ]);
    expect(merged).toHaveLength(4);
  });
});

describe('06 FR-402 splitForLlm H2 경계 분할(D-741)', () => {
  it('06 FR-402: maxChars 이하면 한 묶음', () => {
    expect(splitForLlm(TEXT, 10_000)).toEqual([TEXT]);
  });

  it('06 FR-402: H2 섹션을 maxChars 이하 묶음으로 담고, 이어 붙이면 원문과 같다', () => {
    const section = (title: string, n: number) => `## ${title}\n${'가'.repeat(n)}\n`;
    const text = section('하나', 40) + section('둘', 40) + section('셋', 40);
    const chunks = splitForLlm(text, 100);
    expect(chunks).toEqual([section('하나', 40) + section('둘', 40), section('셋', 40)]);
    expect(chunks.join('')).toBe(text);
  });

  it('06 FR-402: H2 하나가 넘치면 H3 경계, 그래도 넘치면 줄 경계로 자른다', () => {
    const body = `## 큰 섹션\n### 가\n${'가'.repeat(30)}\n### 나\n${'나'.repeat(30)}\n`;
    const chunks = splitForLlm(`머리말\n${body}`, 50);
    expect(chunks.every((c) => Array.from(c).length <= 50)).toBe(true);
    expect(chunks.some((c) => c.startsWith('### 나'))).toBe(true);
  });

  it('06 FR-402: 한 줄이 maxChars보다 길면 글자 단위로 자른다', () => {
    const chunks = splitForLlm('가'.repeat(25), 10);
    expect(chunks.map((c) => Array.from(c).length)).toEqual([10, 10, 5]);
  });
});
