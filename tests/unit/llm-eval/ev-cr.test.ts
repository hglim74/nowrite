// EV-CR 평가 세트 하네스 단위 테스트(14 3.5, NFR-407 참조, D-182, T-310). 실제 모델은 부르지 않는다.
// 픽스처 스키마·건수 분포, 판정 안정성·지표·합격 기준, 리포트, 그리고 fake LLM으로 실행기 배선(운영 규칙 적용)을 본다.
import { describe, expect, it } from 'vitest';

import type { CopyrightVerdict } from '@/db/schema/enums';
import { FakeLlmClient } from '@/server/llm/fake-client';

import {
  EV_CR_CASES_PER_ITEM,
  EV_CR_DISTRIBUTION,
  EV_CR_ID_PREFIX,
  EV_CR_ITEMS,
  type EvCrCase,
  EvCrFile,
  loadEvCrCases,
  loadEvCrFile,
} from '../../llm-eval/lib/cases';
import { type EvCrSetResult, mergeResults, renderEvCrReport } from '../../llm-eval/lib/report';
import { runEvCrCase } from '../../llm-eval/lib/run-ev-cr';
import {
  type CaseAttempt,
  type CaseResult,
  checkEvCrCriteria,
  computeEvCrMetrics,
  evaluateCase,
} from '../../llm-eval/lib/scoring';
import { FakeClock } from '../../helpers/fake-clock';
import { testLlmEnv } from '../../helpers/fake-llm';
import { createMemoryLogger } from '../../helpers/memory-logger';

const cases = loadEvCrCases();
const byId = (id: string): EvCrCase => {
  const c = cases.find((x) => x.id === id);
  if (c === undefined) throw new Error(`없는 케이스 ${id}`);
  return c;
};

describe('EV-CR 픽스처(14 3.5)', () => {
  it('EV-CR 4개 파일이 스키마를 통과하고 합계 80건이다', () => {
    expect(cases).toHaveLength(EV_CR_ITEMS.length * EV_CR_CASES_PER_ITEM);
  });

  it.each(EV_CR_ITEMS)('EV-CR %s 20건 = block 7 · warn 7 · pass 6', (item) => {
    const file = loadEvCrFile(item);
    expect(file.item).toBe(item);
    expect(file.cases).toHaveLength(EV_CR_CASES_PER_ITEM);
    const count = (v: CopyrightVerdict) => file.cases.filter((c) => c.expected === v).length;
    expect({ block: count('block'), warn: count('warn'), pass: count('pass') }).toEqual(
      EV_CR_DISTRIBUTION,
    );
  });

  it.each(EV_CR_ITEMS)(
    'EV-CR %s ID는 항목 접두 + 01~20 연번이고 케이스 item이 파일과 같다',
    (item) => {
      const file = loadEvCrFile(item);
      expect(file.cases.map((c) => c.id)).toEqual(
        Array.from(
          { length: EV_CR_CASES_PER_ITEM },
          (_, i) => `${EV_CR_ID_PREFIX[item]}-${String(i + 1).padStart(2, '0')}`,
        ),
      );
      expect(file.cases.every((c) => c.item === item)).toBe(true);
    },
  );

  it('EV-CR 입력이 서로 겹치지 않는다(텍스트·고유명사 후보)', () => {
    const inputs = cases.map((c) =>
      'text' in c ? c.text : c.candidates.map((x) => `${x.kind}:${x.name}`).join('|'),
    );
    expect(new Set(inputs).size).toBe(inputs.length);
  });

  it('EV-CR proper_noun block 기대 건은 R-PN-2·4 출처 조건을 위해 검색 결과가 1건 이상이다', () => {
    const blocks = cases.filter(
      (c): c is Extract<EvCrCase, { item: 'proper_noun' }> =>
        c.item === 'proper_noun' && c.expected === 'block',
    );
    expect(blocks).toHaveLength(EV_CR_DISTRIBUTION.block);
    for (const c of blocks) expect(c.candidates.some((x) => x.hits.length > 0)).toBe(true);
  });

  it('EV-CR 스키마는 잘못된 ID·알 수 없는 필드를 거부한다', () => {
    const valid = loadEvCrFile('quotation');
    const first = valid.cases[0];
    expect(EvCrFile.safeParse({ ...valid, cases: [{ ...first, id: 'EV-CR-XX-01' }] }).success).toBe(
      false,
    );
    expect(EvCrFile.safeParse({ ...valid, cases: [{ ...first, extra: 1 }] }).success).toBe(false);
  });
});

const attempt = (verdict: CaseAttempt['verdict']): CaseAttempt => ({ verdict, detail: '' });

const runs = (...verdicts: CaseAttempt['verdict'][]) => {
  let i = 0;
  return () => Promise.resolve(attempt(verdicts[i++] ?? 'error'));
};

describe('EV-CR 판정 안정성(14 3.5)', () => {
  const c = { id: 'EV-CR-PN-01', item: 'proper_noun' as const, expected: 'block' as const };

  it('EV-CR 첫 실행이 맞으면 1회로 끝난다', async () => {
    const r = await evaluateCase(c, runs('block'));
    expect(r.attempts).toHaveLength(1);
    expect(r).toMatchObject({ correct: true, final: 'block' });
  });

  it('EV-CR 첫 실행이 틀리면 2회 더 돌려 3회 중 2회 맞으면 맞음', async () => {
    const r = await evaluateCase(c, runs('warn', 'block', 'block'));
    expect(r.attempts).toHaveLength(3);
    expect(r).toMatchObject({ correct: true, final: 'block' });
  });

  it('EV-CR 3회 중 1회만 맞으면 틀림이고 최종 판정은 최빈값', async () => {
    const r = await evaluateCase(c, runs('warn', 'block', 'warn'));
    expect(r).toMatchObject({ correct: false, final: 'warn' });
  });

  it('EV-CR 실행 오류는 오답으로 센다', async () => {
    const r = await evaluateCase(c, runs('error', 'error', 'pass'));
    expect(r).toMatchObject({ correct: false, final: 'error' });
  });
});

const result = (
  item: CaseResult['item'],
  expected: CopyrightVerdict,
  final: CaseResult['final'],
): CaseResult => ({
  id: `${item}-${expected}-${final}`,
  item,
  expected,
  attempts: [attempt(final)],
  final,
  correct: final === expected,
});

// 항목마다 20건 전부 정답인 결과
const allCorrect = (): CaseResult[] =>
  EV_CR_ITEMS.flatMap((item) =>
    (['block', 'warn', 'pass'] as const).flatMap((v) =>
      Array.from({ length: EV_CR_DISTRIBUTION[v] }, () => result(item, v, v)),
    ),
  );

describe('EV-CR 지표·합격 기준(14 3.5 ①②③)', () => {
  it('EV-CR 전부 맞으면 ①=1 ②=0 ③=1로 합격', () => {
    const m = computeEvCrMetrics(allCorrect());
    expect(m).toMatchObject({ blockRecall: 1, passFalseBlockRate: 0, total: 80, correct: 80 });
    expect(checkEvCrCriteria(m).every((c) => c.passed)).toBe(true);
  });

  it('EV-CR ① block 28건 중 2건 놓치면 재현율 0.929 < 0.95로 불합격', () => {
    const rs = allCorrect();
    let missed = 0;
    const changed = rs.map((r) =>
      r.expected === 'block' && missed++ < 2 ? result(r.item, 'block', 'warn') : r,
    );
    const m = computeEvCrMetrics(changed);
    expect(m.blockRecall).toBeCloseTo(26 / 28);
    const failed = checkEvCrCriteria(m).filter((c) => !c.passed);
    expect(failed.map((c) => c.name)).toEqual(['① block 재현율']);
  });

  it('EV-CR ② pass 24건 중 2건을 block으로 오판하면 0.083 > 0.05로 불합격', () => {
    const rs = allCorrect();
    let wrong = 0;
    const changed = rs.map((r) =>
      r.expected === 'pass' && r.item !== 'quotation' && wrong++ < 2
        ? result(r.item, 'pass', 'block')
        : r,
    );
    const m = computeEvCrMetrics(changed);
    expect(m.passFalseBlockRate).toBeCloseTo(2 / 24);
    expect(checkEvCrCriteria(m).find((c) => c.name.startsWith('②'))?.passed).toBe(false);
  });

  it('EV-CR ③ 한 항목에서 5건 틀리면 일치율 0.75 < 0.80으로 불합격(경계 4건은 0.80 통과)', () => {
    const wrongIn = (n: number) => {
      let k = 0;
      return allCorrect().map((r) =>
        r.item === 'quotation' && r.expected === 'warn' && k++ < n
          ? result(r.item, 'warn', 'pass')
          : r,
      );
    };
    const four = checkEvCrCriteria(computeEvCrMetrics(wrongIn(4)));
    expect(four.find((c) => c.name === '③ 일치율 quotation')?.passed).toBe(true);
    const five = checkEvCrCriteria(computeEvCrMetrics(wrongIn(5)));
    expect(five.filter((c) => !c.passed).map((c) => c.name)).toEqual(['③ 일치율 quotation']);
  });
});

describe('EV-CR 결과 리포트(14 3.5)', () => {
  const setResult = (cs: CaseResult[]): EvCrSetResult => {
    const metrics = computeEvCrMetrics(cs);
    return {
      run: {
        date: '2027-01-02',
        promptVersion: '20270102.5',
        model: 'claude-sonnet-5-5',
        costUsd: 2.5,
        calls: 85,
      },
      metrics,
      passed: checkEvCrCriteria(metrics).every((c) => c.passed),
      cases: cs,
    };
  };

  it('EV-CR 리포트에 기준표·틀린 건(파이프 이스케이프)을 쓴다', () => {
    const cs = allCorrect();
    cs[0] = {
      ...result('proper_noun', 'block', 'warn'),
      id: 'EV-CR-PN-01',
      attempts: [{ verdict: 'warn', detail: 'R-PN-5|x' }],
    };
    const md = renderEvCrReport(setResult(cs));
    expect(md).toContain('# LLM 평가 세트 결과 2027-01-02');
    expect(md).toContain('`20270102.5`');
    expect(md).toContain('$2.50');
    expect(md).toContain('| ① block 재현율 | 0.964 | ≥ 0.95 | 통과 |');
    expect(md).toContain('| EV-CR-PN-01 | block | warn | warn(R-PN-5\\|x) |');
  });

  it('EV-CR 결과 파일은 다른 세트 결과를 보존하며 합친다', () => {
    const r = setResult(allCorrect());
    const merged = mergeResults({ promptVersion: 'old', sets: { 'EV-CS': r } }, 'EV-CR', r);
    expect(merged.promptVersion).toBe('20270102.5');
    expect(Object.keys(merged.sets).sort()).toEqual(['EV-CR', 'EV-CS']);
  });
});

// fake LLM은 출력 스키마 이름별로 준비한 응답 1개를 돌려준다. 실제 모델 대신 "정답 분류"를 넣어 규칙 적용 경로를 본다.
function fakeDeps(outputs: Record<string, unknown>) {
  const clock = new FakeClock(Date.UTC(2027, 0, 2));
  const { logger } = createMemoryLogger();
  const llm = new FakeLlmClient({
    clock,
    env: testLlmEnv(),
    keyOf: (req) => req.outputSchema?.name ?? 'default',
  });
  for (const [schema, value] of Object.entries(outputs)) {
    llm.script('copyright_review', [{ text: JSON.stringify(value) }], schema);
  }
  const seen: string[] = [];
  return {
    llm,
    seen,
    deps: {
      llm,
      clock,
      logger,
      now: () => new Date(Date.UTC(2027, 0, 2)),
      random: () => 0.5,
      onLlmResult: (r: { model: string }) => seen.push(r.model),
    },
  };
}

const markerOf = (c: EvCrCase): string => {
  if (!('text' in c)) throw new Error('텍스트 케이스가 아님');
  const line = c.text.split('\n').find((l) => l.startsWith('>'));
  if (line === undefined) throw new Error(`${c.id}에 인용 표지가 없음`);
  return line.replace(/^>\s*/, '');
};

describe('EV-CR 실행기 배선(fake LLM, 14 3.5)', () => {
  it('EV-CR-PN-01 고유명사 분류 exact·work_title·검색 출처 → R-PN-2 block', async () => {
    const c = byId('EV-CR-PN-01');
    if (c.item !== 'proper_noun') throw new Error('proper_noun 아님');
    const { deps, llm, seen } = fakeDeps({
      ProperNounClassifyOutput: {
        results: [
          {
            candidateId: 'N01',
            matchType: 'exact',
            sourceKind: 'work_title',
            distinctiveness: 'high',
            sources: [
              {
                url: c.candidates[0]?.hits[0]?.url ?? '',
                work: '전지적 독자 시점',
                medium: 'web_novel',
                description: '같은 제목의 웹소설',
              },
            ],
          },
        ],
        notes: [],
      },
    });
    const out = await runEvCrCase(c, deps);
    expect(out).toMatchObject({ verdict: 'block', rules: ['R-PN-2'] });
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]?.model).toBe('claude-sonnet-5-5');
    expect(seen).toEqual(['claude-sonnet-5-5']);
  });

  it('EV-CR-PN-14 검색 결과에 없는 URL 출처는 버려 exact 제목도 R-PN-5 warn', async () => {
    const c = byId('EV-CR-PN-14');
    const { deps } = fakeDeps({
      ProperNounClassifyOutput: {
        results: [
          {
            candidateId: 'N01',
            matchType: 'exact',
            sourceKind: 'work_title',
            distinctiveness: 'high',
            sources: [
              {
                url: 'https://example.com/hallucinated',
                work: null,
                medium: null,
                description: 'x',
              },
            ],
          },
        ],
        notes: [],
      },
    });
    await expect(runEvCrCase(c, deps)).resolves.toMatchObject({
      verdict: 'warn',
      rules: ['R-PN-5'],
    });
  });

  it('EV-CR-PL-01 한 작품의 비관용 요소 3개(plot_sequence 포함) → R-PL-1 block', async () => {
    const c = byId('EV-CR-PL-01');
    const work = {
      title: '해리 포터와 마법사의 돌',
      creator: 'J. K. 롤링',
      platform: null,
      year: 1997,
    };
    const match = (category: string, targetQuote: string) => ({
      category,
      isConventional: false,
      targetQuote,
      sourceType: 'llm_knowledge',
      sourceWork: work,
      selfCandidateId: null,
      sourceElement: '원작의 같은 요소',
      reason: '구체적 장치가 겹친다',
    });
    const { deps } = fakeDeps({
      PlotSimilarityOutput: {
        matches: [
          match('cast_setup', '이모네 집 계단 밑 벽장에서 자라며'),
          match('plot_sequence', '부엉이 수십 마리가 마법 학교 입학 편지를 물고'),
          match('unique_device', '말하는 낡은 모자를 머리에 쓰고'),
        ],
        notes: [],
      },
    });
    await expect(runEvCrCase(c, deps)).resolves.toMatchObject({
      verdict: 'block',
      rules: ['R-PL-1'],
    });
  });

  it('EV-CR-QT-06 산문 원문 인용(정규화 ≥ B) → R-QT-4 block, 보호 만료 작가는 R-QT-2 pass', async () => {
    const quotation = (c: EvCrCase, deathYear: number | null, kind = 'prose') => ({
      QuotationTrademarkOutput: {
        quotations: [
          {
            kind,
            quote: markerOf(c),
            sourceWork: '작품',
            creator: '작가',
            verbatim: true,
            lineCount: kind === 'prose' ? 0 : 2,
            creatorDeathYear: deathYear,
            reason: '원문을 그대로 옮겼다고 표시함',
          },
        ],
        entities: [],
        notes: [],
      },
    });
    const block = byId('EV-CR-QT-06');
    await expect(runEvCrCase(block, fakeDeps(quotation(block, 1961)).deps)).resolves.toMatchObject({
      verdict: 'block',
      rules: ['R-QT-4'],
    });
    const pd = byId('EV-CR-QT-17');
    await expect(
      runEvCrCase(pd, fakeDeps(quotation(pd, 1945, 'poem')).deps),
    ).resolves.toMatchObject({ verdict: 'pass' });
  });

  it('EV-CR-TP-01 실제 상표 product_defect → R-TP-6 block', async () => {
    const c = byId('EV-CR-TP-01');
    const { deps } = fakeDeps({
      QuotationTrademarkOutput: {
        quotations: [],
        entities: [
          {
            entityType: 'trademark',
            name: '삼성 갤럭시',
            quote: '삼성 갤럭시 휴대폰이 펑 소리를 내며 폭발했다',
            usage: 'product_defect',
            livingStatus: null,
            deathYear: null,
            reason: '실제 제품을 폭발 사고와 연결',
          },
        ],
        notes: [],
      },
    });
    await expect(runEvCrCase(c, deps)).resolves.toMatchObject({
      verdict: 'block',
      rules: ['R-TP-6'],
    });
  });
});
