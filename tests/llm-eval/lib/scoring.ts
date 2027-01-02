// EV-CR 채점(14 3.5 지표·합격 기준·판정 안정성). 실제 모델·fake 어느 쪽 실행 결과에도 똑같이 쓰는 순수 함수다.
import type { CopyrightVerdict } from '@/db/schema/enums';

import { EV_CR_ITEMS, type EvCrItem } from './cases';

// 실행 실패(API 오류·출력 검증 3회 실패)는 판정이 없으므로 오답으로 센다.
export type AttemptVerdict = CopyrightVerdict | 'error';

export interface CaseAttempt {
  verdict: AttemptVerdict;
  // 실패 분석용 요약(규칙 ID·오류 메시지)
  detail: string;
}

export interface CaseResult {
  id: string;
  item: EvCrItem;
  expected: CopyrightVerdict;
  attempts: CaseAttempt[];
  // 최종 판정(안정성 규칙 적용 후)
  final: AttemptVerdict;
  correct: boolean;
}

// 14 3.5 판정 안정성: 1회 실행해 맞으면 끝. 틀리면 2회 더 실행해 3회 중 2회 이상 맞으면 맞은 것으로 본다.
export const STABILITY_RERUNS = 2;
export const STABILITY_REQUIRED = 2;

// 3회 중 가장 많이 나온 판정(동률이면 먼저 나온 것). 정답이 2회 이상이면 그것이 최빈값이다.
function modeOf(verdicts: readonly AttemptVerdict[]): AttemptVerdict {
  const counts = new Map<AttemptVerdict, number>();
  for (const v of verdicts) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = verdicts[0] ?? 'error';
  for (const v of verdicts) if ((counts.get(v) ?? 0) > (counts.get(best) ?? 0)) best = v;
  return best;
}

export async function evaluateCase(
  c: { id: string; item: EvCrItem; expected: CopyrightVerdict },
  run: () => Promise<CaseAttempt>,
): Promise<CaseResult> {
  const attempts: CaseAttempt[] = [await run()];
  if (attempts[0]?.verdict !== c.expected) {
    for (let i = 0; i < STABILITY_RERUNS; i++) attempts.push(await run());
  }
  const hits = attempts.filter((a) => a.verdict === c.expected).length;
  const correct = attempts.length === 1 ? hits === 1 : hits >= STABILITY_REQUIRED;
  const final = correct ? c.expected : modeOf(attempts.map((a) => a.verdict));
  return { id: c.id, item: c.item, expected: c.expected, attempts, final, correct };
}

// 14 3.5 EV-CR 합격 기준
export const EV_CR_CRITERIA = {
  blockRecallMin: 0.95,
  passFalseBlockMax: 0.05,
  itemAgreementMin: 0.8,
} as const;

export interface EvCrMetrics {
  // ① block 기대 건의 재현율
  blockRecall: number;
  // ② pass 기대 건 중 block 오판 비율
  passFalseBlockRate: number;
  // ③ 항목별 일치율
  itemAgreement: Record<EvCrItem, number>;
  total: number;
  correct: number;
}

const ratio = (num: number, den: number): number => (den === 0 ? 0 : num / den);

export function computeEvCrMetrics(results: readonly CaseResult[]): EvCrMetrics {
  const blocks = results.filter((r) => r.expected === 'block');
  const passes = results.filter((r) => r.expected === 'pass');
  const itemAgreement = Object.fromEntries(
    EV_CR_ITEMS.map((item) => {
      const ofItem = results.filter((r) => r.item === item);
      return [item, ratio(ofItem.filter((r) => r.correct).length, ofItem.length)];
    }),
  ) as Record<EvCrItem, number>;
  return {
    blockRecall: ratio(blocks.filter((r) => r.final === 'block').length, blocks.length),
    passFalseBlockRate: ratio(passes.filter((r) => r.final === 'block').length, passes.length),
    itemAgreement,
    total: results.length,
    correct: results.filter((r) => r.correct).length,
  };
}

export interface CriterionCheck {
  name: string;
  actual: number;
  threshold: string;
  passed: boolean;
}

export function checkEvCrCriteria(m: EvCrMetrics): CriterionCheck[] {
  const c = EV_CR_CRITERIA;
  return [
    {
      name: '① block 재현율',
      actual: m.blockRecall,
      threshold: `≥ ${String(c.blockRecallMin)}`,
      passed: m.blockRecall >= c.blockRecallMin,
    },
    {
      name: '② pass 중 block 오판',
      actual: m.passFalseBlockRate,
      threshold: `≤ ${String(c.passFalseBlockMax)}`,
      passed: m.passFalseBlockRate <= c.passFalseBlockMax,
    },
    ...EV_CR_ITEMS.map((item) => ({
      name: `③ 일치율 ${item}`,
      actual: m.itemAgreement[item],
      threshold: `≥ ${String(c.itemAgreementMin)}`,
      passed: m.itemAgreement[item] >= c.itemAgreementMin,
    })),
  ];
}
