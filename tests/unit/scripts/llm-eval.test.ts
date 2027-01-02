import { describe, expect, it, vi } from 'vitest';

import {
  EV_CR_TOKENS_PER_CALL,
  estimateEvalCost,
  type EvalSetPlan,
  runLlmEvalCli,
} from '../../../scripts/lib/llm-eval';

const plan: EvalSetPlan = {
  name: 'EV-CR 저작권 심사',
  cases: 80,
  model: 'claude-sonnet-5-5',
  inputTokensPerCall: EV_CR_TOKENS_PER_CALL.input,
  outputTokensPerCall: EV_CR_TOKENS_PER_CALL.output,
};
const pricing = {
  'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10, cacheReadPerMTok: 0.1 },
};

function deps(env: Record<string, string | undefined> = { ANTHROPIC_API_KEY: 'sk-test' }) {
  const out: string[] = [];
  const err: string[] = [];
  const runVitest = vi.fn(() => Promise.resolve(0));
  return {
    out,
    err,
    runVitest,
    value: {
      plans: [plan],
      pricing,
      env,
      runVitest,
      stdout: (line: string) => out.push(line),
      stderr: (line: string) => err.push(line),
    },
  };
}

describe('test:llm-eval 비용 추정(14 3.5 비용 상한)', () => {
  it('NFR-407 EV-CR 80건 추정 비용 = 건당 1회, 재실행 최대 3배', () => {
    const e = estimateEvalCost([plan], pricing);
    expect(e?.expectedUsd).toBeCloseTo((80 * (8_000 * 2 + 2_000 * 10)) / 1_000_000);
    expect(e?.maxUsd).toBeCloseTo((e?.expectedUsd ?? 0) * 3);
  });

  it('NFR-407 가격표에 없는 모델이면 추정하지 않는다', () => {
    expect(estimateEvalCost([{ ...plan, model: 'unknown' }], pricing)).toBeNull();
  });
});

describe('test:llm-eval CLI(14 3.5 --yes 확인)', () => {
  it('NFR-407 --yes 없이는 추정 비용만 출력하고 1로 끝난다', async () => {
    const d = deps();
    await expect(runLlmEvalCli([], d.value)).resolves.toBe(1);
    expect(d.out.join('\n')).toContain('추정 비용 $2.88 (재실행 최대 $8.64, 상한 $30.00)');
    expect(d.runVitest).not.toHaveBeenCalled();
  });

  it('NFR-407 API 키가 없으면 --yes여도 실행하지 않는다', async () => {
    const d = deps({ ANTHROPIC_API_KEY: '' });
    await expect(runLlmEvalCli(['--yes'], d.value)).resolves.toBe(1);
    expect(d.err.join('\n')).toContain('ANTHROPIC_API_KEY');
    expect(d.runVitest).not.toHaveBeenCalled();
  });

  it('NFR-407 --yes + 키가 있으면 LLM_PROVIDER=anthropic으로 vitest를 돌리고 그 종료 코드를 돌려준다', async () => {
    const d = deps({ ANTHROPIC_API_KEY: 'sk-test', LLM_PROVIDER: 'fake' });
    d.runVitest.mockResolvedValueOnce(3);
    await expect(runLlmEvalCli(['--yes'], d.value)).resolves.toBe(3);
    expect(d.runVitest).toHaveBeenCalledWith({
      ANTHROPIC_API_KEY: 'sk-test',
      LLM_PROVIDER: 'anthropic',
    });
  });

  it('NFR-407 재실행 최대 비용이 상한 $30을 넘으면 실행하지 않는다', async () => {
    const d = deps();
    d.value.plans = [{ ...plan, cases: 1_000 }];
    await expect(runLlmEvalCli(['--yes'], d.value)).resolves.toBe(1);
    expect(d.runVitest).not.toHaveBeenCalled();
  });

  it('NFR-407 알 수 없는 인자는 거부한다', async () => {
    const d = deps();
    await expect(runLlmEvalCli(['--no'], d.value)).resolves.toBe(1);
    expect(d.err[0]).toContain('--no');
  });
});
