// `pnpm test:llm-eval` 흐름(14 3.5 비용 상한, D-182, T-310). 진입 스크립트는 의존만 넘기고 종료 코드를 받는다.
// 시작 전에 추정 비용을 출력하고 `--yes`가 없으면 실행하지 않는다. 실제 API 키가 없으면 실행하지 않는다.
import type { ModelPricing, PricingTable } from '@/server/llm/pricing';

// 평가 세트 1개의 비용 추정 입력. 토큰 값은 호출 1회 평균 추정치다(A_review system + 지시문 + 출력 JSON).
export interface EvalSetPlan {
  name: string;
  cases: number;
  model: string;
  inputTokensPerCall: number;
  outputTokensPerCall: number;
}

// 14 3.5 판정 안정성: 틀린 건은 2회 더 실행하므로 최악은 건당 3회다.
export const MAX_ATTEMPTS_PER_CASE = 3;
// 14 3.5: 1회 전체 실행 추정 비용 상한
export const EVAL_COST_CAP_USD = 30;

// EV-CR 건당 호출 1회(고유명사 분류·플롯·인용/상표 공동 심사 중 하나). 묶음 분할이 없는 짧은 입력이다.
export const EV_CR_TOKENS_PER_CALL = { input: 8_000, output: 2_000 } as const;

export interface CostEstimate {
  // 모든 건이 한 번에 맞을 때
  expectedUsd: number;
  // 모든 건이 틀려 3회씩 돌 때
  maxUsd: number;
}

const callCost = (plan: EvalSetPlan, pricing: ModelPricing): number =>
  (plan.inputTokensPerCall * pricing.inputPerMTok +
    plan.outputTokensPerCall * pricing.outputPerMTok) /
  1_000_000;

// 가격표에 없는 모델이면 null(추정 불가 → 실행하지 않는다)
export function estimateEvalCost(
  plans: readonly EvalSetPlan[],
  pricing: PricingTable,
): CostEstimate | null {
  let expectedUsd = 0;
  for (const plan of plans) {
    const rates = pricing[plan.model];
    if (rates === undefined) return null;
    expectedUsd += plan.cases * callCost(plan, rates);
  }
  return { expectedUsd, maxUsd: expectedUsd * MAX_ATTEMPTS_PER_CASE };
}

export interface LlmEvalCliDeps {
  plans: readonly EvalSetPlan[];
  pricing: PricingTable;
  // .env를 읽은 뒤의 환경 변수
  env: Readonly<Record<string, string | undefined>>;
  // vitest를 실제 공급자로 실행하고 종료 코드를 돌려준다
  runVitest: (env: Record<string, string>) => Promise<number>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
}

const usd = (n: number): string => `$${n.toFixed(2)}`;

export async function runLlmEvalCli(
  argv: readonly string[],
  deps: LlmEvalCliDeps,
): Promise<number> {
  const unknown = argv.filter((a) => a !== '--yes');
  if (unknown.length > 0) {
    deps.stderr(`알 수 없는 인자: ${unknown.join(' ')} (사용법: pnpm test:llm-eval [--yes])`);
    return 1;
  }
  const estimate = estimateEvalCost(deps.plans, deps.pricing);
  if (estimate === null) {
    const models = deps.plans.map((p) => p.model).join(', ');
    deps.stderr(`가격표에 없는 모델이 있어 비용을 추정할 수 없습니다: ${models}`);
    return 1;
  }
  for (const plan of deps.plans) {
    deps.stdout(`- ${plan.name}: ${String(plan.cases)}건 · ${plan.model}`);
  }
  deps.stdout(
    `추정 비용 ${usd(estimate.expectedUsd)} (재실행 최대 ${usd(estimate.maxUsd)}, 상한 ${usd(EVAL_COST_CAP_USD)})`,
  );
  if (estimate.maxUsd > EVAL_COST_CAP_USD) {
    deps.stderr(`재실행 최대 비용이 상한 ${usd(EVAL_COST_CAP_USD)}을 넘어 실행하지 않습니다.`);
    return 1;
  }
  if (!argv.includes('--yes')) {
    deps.stderr('실제 API를 호출합니다. 진행하려면 `pnpm test:llm-eval --yes`로 다시 실행하세요.');
    return 1;
  }
  const apiKey = deps.env.ANTHROPIC_API_KEY;
  if (apiKey === undefined || apiKey === '') {
    deps.stderr('ANTHROPIC_API_KEY가 비어 있어 실행할 수 없습니다(.env 또는 셸 환경 변수).');
    return 1;
  }
  const childEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(deps.env)) {
    if (value !== undefined) childEnv[key] = value;
  }
  // 평가 세트는 실제 모델을 재는 것이 목적이다. 셸·.env의 fake 값보다 우선한다.
  childEnv.LLM_PROVIDER = 'anthropic';
  return deps.runVitest(childEnv);
}
