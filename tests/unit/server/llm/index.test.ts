import { describe, expect, it, vi } from 'vitest';

import { env as appEnv } from '@/server/config/env';
import { AnthropicLlmClient, type AnthropicSdk } from '@/server/llm/anthropic-client';
import { FakeLlmClient } from '@/server/llm/fake-client';
import { createLlmClient, LLM_TASKS, type LlmClientEnv, type LlmRequest } from '@/server/llm';

import { FakeClock } from '../../../helpers/fake-clock';

const testEnv = (overrides: Partial<LlmClientEnv> = {}): LlmClientEnv => ({
  LLM_PROVIDER: 'fake',
  LLM_MODEL_GENERATION: 'claude-opus-5-5',
  LLM_MODEL_REVIEW: 'claude-sonnet-5-5',
  LLM_MODEL_LIGHT: 'claude-haiku-5-5',
  LLM_EFFORT_OVERRIDES: {},
  LLM_GENERATION_CACHE_TTL: '1h',
  LLM_REFUSAL_FALLBACK: 'default',
  ANTHROPIC_API_KEY: undefined,
  ...overrides,
});

const silentLogger = () => ({ info: vi.fn() });

describe('createLlmClient(09 12.1)', () => {
  it('D-181: LLM_PROVIDER=fake면 FakeLlmClient를 돌려준다', () => {
    const client = createLlmClient({ env: testEnv(), logger: silentLogger() });
    expect(client).toBeInstanceOf(FakeLlmClient);
  });

  it('D-393: LLM_PROVIDER=anthropic이면 주입한 SDK로 AnthropicLlmClient를 만든다', () => {
    const sdk = {} as AnthropicSdk;
    const client = createLlmClient({
      env: testEnv({ LLM_PROVIDER: 'anthropic' }),
      sdk,
      logger: silentLogger(),
    });
    expect(client).toBeInstanceOf(AnthropicLlmClient);
  });

  it('D-393: anthropic인데 SDK 주입도 API 키도 없으면 생성이 실패한다', () => {
    expect(() =>
      createLlmClient({ env: testEnv({ LLM_PROVIDER: 'anthropic' }), logger: silentLogger() }),
    ).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('D-16: LLM_EFFORT_OVERRIDES에 모르는 LlmTask 키가 있으면 생성이 실패한다', () => {
    const logger = silentLogger();
    expect(() =>
      createLlmClient({
        env: testEnv({ LLM_EFFORT_OVERRIDES: { not_a_task: 'high' } }),
        logger,
      }),
    ).toThrow(/not_a_task/);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it('NFR-204: 생성 시 llm.routing_table info 1줄에 task → model, effort 표를 남긴다', () => {
    const logger = silentLogger();
    createLlmClient({
      env: testEnv({ LLM_EFFORT_OVERRIDES: { episode_generation: 'max' } }),
      logger,
    });
    expect(logger.info).toHaveBeenCalledTimes(1);
    const [fields] = logger.info.mock.calls[0] as [
      {
        event: string;
        provider: string;
        routes: { task: string; model: string; effort: string }[];
      },
    ];
    expect(fields.event).toBe('llm.routing_table');
    expect(fields.provider).toBe('fake');
    expect(fields.routes.map((r) => r.task)).toEqual([...LLM_TASKS]);
    expect(fields.routes.find((r) => r.task === 'episode_generation')?.effort).toBe('max');
  });

  it('D-181: 단위 테스트 env(fake 공급자)의 기본값만으로 호출이 동작한다', async () => {
    expect(appEnv.LLM_PROVIDER).toBe('fake');
    const client = createLlmClient({
      env: appEnv,
      clock: new FakeClock(),
      logger: silentLogger(),
      fake: { fixturesRoot: 'tests/fixtures/llm/t201' },
    });
    const req: LlmRequest = {
      task: 'input_filter',
      system: [{ text: '고정 규칙 블록', cache: '5m' }],
      messages: [{ role: 'user', content: [{ text: '입력 원문' }] }],
      signal: new AbortController().signal,
      meta: { jobId: 'job-1', attempt: 1, purpose: 'initial', promptVersion: 'p1' },
    };
    const result = await client.generate(req);
    expect(result.model).toBe(appEnv.LLM_MODEL_LIGHT);
    expect(result.text.length).toBeGreaterThan(0);
  });
});
