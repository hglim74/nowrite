// EV-CR 저작권 심사 평가 세트(L 수준, 14 3.5, NFR-407 참조, D-182, T-310). 실제 Claude API를 부른다.
// `pnpm test:llm-eval --yes`로만 실행한다(추정 비용 출력·확인, .env 로드). CI·`pnpm test`에서는 돌지 않는다.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { env } from '@/server/config/env';
import { logger } from '@/server/infra/logger';
import { systemClock } from '@/server/lib/clock';
import { createLlmClient, PROMPT_VERSION, UsageAccumulator } from '@/server/llm';

import { loadEvCrCases } from './lib/cases';
import {
  type EvalResultsFile,
  type EvCrSetResult,
  kstDate,
  mergeResults,
  renderEvCrReport,
  REPORTS_DIR,
  RESULTS_DIR,
} from './lib/report';
import { runEvCrCase } from './lib/run-ev-cr';
import {
  type CaseAttempt,
  type CaseResult,
  checkEvCrCriteria,
  computeEvCrMetrics,
  evaluateCase,
} from './lib/scoring';

if (env.LLM_PROVIDER !== 'anthropic' || env.ANTHROPIC_API_KEY === undefined) {
  throw new Error(
    '[llm-eval] LLM_PROVIDER=anthropic과 ANTHROPIC_API_KEY가 필요합니다. `pnpm test:llm-eval --yes`로 실행하세요.',
  );
}

const llm = createLlmClient({ env });
const usage = new UsageAccumulator({ logger });
const cases = loadEvCrCases();
const results: CaseResult[] = [];
let calls = 0;

const attemptOf = async (c: (typeof cases)[number]): Promise<CaseAttempt> => {
  try {
    const out = await runEvCrCase(c, {
      llm,
      clock: systemClock,
      logger,
      now: () => new Date(),
      onLlmResult: (result) => {
        calls++;
        usage.record('copyright_review', result);
      },
    });
    return { verdict: out.verdict, detail: out.rules.join(',') || out.summary };
  } catch (error) {
    return { verdict: 'error', detail: error instanceof Error ? error.message : String(error) };
  }
};

describe('EV-CR 저작권 심사 평가 세트(14 3.5)', () => {
  for (const c of cases) {
    // 한 건 판정이 틀려도 나머지를 계속 돌리고, 합격 여부는 마지막 기준 검사가 정한다.
    it(`EV-CR ${c.id} ${c.item} 기대 ${c.expected}`, async () => {
      const result = await evaluateCase(c, () => attemptOf(c));
      results.push(result);
      expect(result.attempts.length).toBeGreaterThan(0);
    });
  }

  afterAll(() => {
    if (results.length !== cases.length) return;
    const metrics = computeEvCrMetrics(results);
    const summary = usage.toJobUsage();
    const result: EvCrSetResult = {
      run: {
        date: kstDate(new Date()),
        promptVersion: PROMPT_VERSION,
        model: env.LLM_MODEL_REVIEW,
        costUsd: summary.costEstimateUsd,
        calls,
      },
      metrics,
      passed: checkEvCrCriteria(metrics).every((c) => c.passed),
      cases: results,
    };
    const resultsPath = join(RESULTS_DIR, `${PROMPT_VERSION}.json`);
    const existing = existsSync(resultsPath)
      ? (JSON.parse(readFileSync(resultsPath, 'utf8')) as EvalResultsFile)
      : null;
    mkdirSync(RESULTS_DIR, { recursive: true });
    writeFileSync(
      resultsPath,
      `${JSON.stringify(mergeResults(existing, 'EV-CR', result), null, 2)}\n`,
    );
    mkdirSync(REPORTS_DIR, { recursive: true });
    writeFileSync(join(REPORTS_DIR, `${result.run.date}.md`), renderEvCrReport(result));
  });

  // 기준 검사는 모든 케이스가 끝난 뒤 마지막으로 돈다(vitest는 파일 안 순서대로 실행).
  it('EV-CR 합격 기준 ①② ③(14 3.5)', () => {
    expect(results).toHaveLength(cases.length);
    const failed = checkEvCrCriteria(computeEvCrMetrics(results)).filter((c) => !c.passed);
    expect(failed).toEqual([]);
  });
});
