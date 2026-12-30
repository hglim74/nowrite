// LLM 계층 통합 테스트 공용 준비물(14 3.1). 실제 API는 부르지 않고 FakeLlmClient + FakeClock + 메모리 로거만 쓴다.
import type { LlmRequest } from '@/server/llm/client';
import { FakeLlmClient, type FakeEnv } from '@/server/llm/fake-client';
import { withRetry } from '@/server/llm/retry';

import { FakeClock } from './fake-clock';
import { createMemoryLogger } from './memory-logger';

export const T201_FIXTURES_ROOT = 'tests/fixtures/llm/t201';

// 09 8.2 기본 모델(D-16). 앱 env 대신 고정값을 넘겨 셸 환경에 영향받지 않게 한다
export const testLlmEnv = (overrides: Partial<FakeEnv> = {}): FakeEnv => ({
  LLM_MODEL_GENERATION: 'claude-opus-5-5',
  LLM_MODEL_REVIEW: 'claude-sonnet-5-5',
  LLM_MODEL_LIGHT: 'claude-haiku-5-5',
  LLM_EFFORT_OVERRIDES: {},
  LLM_GENERATION_CACHE_TTL: '1h',
  LLM_REFUSAL_FALLBACK: 'default',
  ...overrides,
});

// fake → withRetry 조립. random 0.5는 지터 0이라 대기가 정확히 2·8·30초다(D-387)
export function createFakeLlmStack(options: { env?: FakeEnv; deadlineAt?: number } = {}) {
  const env = options.env ?? testLlmEnv();
  const clock = new FakeClock();
  const memory = createMemoryLogger();
  const fake = new FakeLlmClient({ fixturesRoot: T201_FIXTURES_ROOT, clock, env });
  const client = withRetry(fake, {
    clock,
    logger: memory.logger,
    random: () => 0.5,
    env,
    ...(options.deadlineAt === undefined ? {} : { deadlineAt: options.deadlineAt }),
  });
  return { env, clock, fake, client, ...memory };
}

export const llmRequest = (overrides: Partial<LlmRequest> = {}): LlmRequest => ({
  task: 'input_filter',
  system: [{ text: '경량 공통 규칙', cache: '5m' }],
  messages: [{ role: 'user', content: [{ text: '입력 원문' }] }],
  signal: new AbortController().signal,
  meta: { jobId: 'job-it-1', attempt: 1, purpose: 'initial', promptVersion: 't201-test' },
  ...overrides,
});
