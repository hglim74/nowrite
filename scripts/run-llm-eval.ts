// `pnpm test:llm-eval [--yes]`: L 수준 평가 세트 실행(14 3.5, D-182, T-310). CI·`pnpm test`에서는 돌지 않는다.
// vitest 안에서는 env.ts가 .env를 읽지 않으므로(D-248) 여기서 읽어 자식 프로세스에 넘긴다.
import { spawn } from 'node:child_process';

import { loadDotEnvFile } from '@/server/config/dotenv';
import { PRICING } from '@/server/llm/pricing';

import { loadEvCrCases } from '../tests/llm-eval/lib/cases';
import { EV_CR_TOKENS_PER_CALL, runLlmEvalCli } from './lib/llm-eval';

loadDotEnvFile();

// env.ts처럼 빈 값은 기본값으로 본다.
const reviewModel = process.env.LLM_MODEL_REVIEW;

const runVitest = (env: Record<string, string>): Promise<number> =>
  new Promise((resolve) => {
    const child = spawn(
      'pnpm',
      ['exec', 'vitest', 'run', '--config', 'vitest.llm.config.ts', 'tests/llm-eval'],
      { env: env as NodeJS.ProcessEnv, stdio: 'inherit' },
    );
    child.on('close', (code) => {
      resolve(code ?? 1);
    });
  });

void runLlmEvalCli(process.argv.slice(2), {
  plans: [
    {
      name: 'EV-CR 저작권 심사',
      cases: loadEvCrCases().length,
      model: reviewModel === undefined || reviewModel === '' ? 'claude-sonnet-5-5' : reviewModel,
      inputTokensPerCall: EV_CR_TOKENS_PER_CALL.input,
      outputTokensPerCall: EV_CR_TOKENS_PER_CALL.output,
    },
  ],
  pricing: PRICING,
  env: process.env,
  runVitest,
  stdout: (line) => {
    console.log(line);
  },
  stderr: (line) => {
    console.error(line);
  },
}).then((code) => {
  process.exitCode = code;
});
