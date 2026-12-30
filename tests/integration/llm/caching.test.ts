// 프롬프트 캐시 무효화 조건(14 6장, 09 9.3). 캐시 적중은 fake로 잴 수 없으므로 요청 형태(블록 바이트·cache 표지·effort)를 비교한다.
import { describe, expect, it, vi } from 'vitest';

import { buildDocBundle, buildSystemA, type GenreConventions } from '@/server/llm/caching';
import type { LlmContentBlock, LlmResult } from '@/server/llm/client';
import type { FakeLlmCall } from '@/server/llm/fake-client';
import type * as SystemBlockSourcesModule from '@/server/llm/system-block-sources';
import { UsageAccumulator } from '@/server/llm/usage';

import { createFakeLlmStack, llmRequest } from '../../helpers/fake-llm';
import { createMemoryLogger } from '../../helpers/memory-logger';

const BRIEF_V1 = {
  docType: 'project_brief',
  versionNo: 1,
  content: '은빛 항구 견습 항해사의 성장기',
} as const;
const WORLD_V1 = { docType: 'worldbuilding', versionNo: 1, content: '섬이 사라지는 바다' } as const;
const WORLD_V2 = {
  docType: 'worldbuilding',
  versionNo: 2,
  content: '섬이 사라지고 돌아오는 바다',
} as const;

const ROMANCE: GenreConventions = {
  template: 'romance_fantasy',
  version: 'g1',
  conventions: [{ code: 'contract_marriage', label: '계약 결혼' }],
};
const WUXIA: GenreConventions = {
  template: 'wuxia',
  version: 'g1',
  conventions: [{ code: 'secret_manual', label: '비급' }],
};

// 요청 형태 비교용 직렬화: 블록 텍스트와 cache 표지
const shape = (call: FakeLlmCall) =>
  JSON.stringify(call.system.map((b) => [b.text, b.cache ?? false]));

// fake 스크립트로 응답 원문을 정하고 생성 호출을 보낸다
async function sendGeneration(
  stack: ReturnType<typeof createFakeLlmStack>,
  system: LlmContentBlock[],
  options: { jobId: string; task?: 'document_generation' | 'length_adjustment' },
) {
  const task = options.task ?? 'document_generation';
  stack.fake.script(task, [{ text: '생성 결과' }]);
  return stack.client.generate(
    llmRequest({
      task,
      system,
      meta: { jobId: options.jobId, attempt: 1, purpose: 'initial', promptVersion: 't201-test' },
    }),
  );
}

describe('캐시 무효화 조건(14 6장, 09 9.3)', () => {
  it('NFR-205: 같은 프로젝트 두 문서 생성이면 블록 A 텍스트·cache 표지 바이트가 같다', async () => {
    const stack = createFakeLlmStack();
    const bundle = buildDocBundle([BRIEF_V1]);
    await sendGeneration(stack, [buildSystemA('generation'), bundle], { jobId: 'job-world' });
    await sendGeneration(stack, [buildSystemA('generation'), bundle], { jobId: 'job-chars' });

    const [a, b] = stack.fake.calls;
    expect(a?.system[0]).toEqual(b?.system[0]);
    expect(Buffer.from(JSON.stringify(a?.system[0]))).toEqual(
      Buffer.from(JSON.stringify(b?.system[0])),
    );
    expect(a?.cacheBlocks).toEqual(['1h', '1h']);
    expect(b?.cacheBlocks).toEqual(a?.cacheBlocks);
  });

  it('NFR-205: 의존 문서를 재승인하면 블록 B가 바뀌고 블록 A는 같다', async () => {
    const stack = createFakeLlmStack();
    await sendGeneration(
      stack,
      [buildSystemA('generation'), buildDocBundle([BRIEF_V1, WORLD_V1])],
      {
        jobId: 'job-1',
      },
    );
    // 입력 순서가 바뀌어도 의존 순서로 정렬되므로 버전만 차이가 난다
    await sendGeneration(
      stack,
      [buildSystemA('generation'), buildDocBundle([WORLD_V2, BRIEF_V1])],
      {
        jobId: 'job-2',
      },
    );

    const [before, after] = stack.fake.calls;
    expect(after?.system[0]).toEqual(before?.system[0]);
    expect(after?.system[1]?.text).not.toBe(before?.system[1]?.text);
    expect(after?.system[1]?.text).toContain('worldbuilding@v2');
    expect(after?.cacheBlocks).toEqual(before?.cacheBlocks);
  });

  it('NFR-205: 같은 작업 안 재조정 호출이면 블록 A·B와 effort high가 같다', async () => {
    const stack = createFakeLlmStack();
    const build = () => [buildSystemA('generation'), buildDocBundle([BRIEF_V1, WORLD_V1])];
    await sendGeneration(stack, build(), { jobId: 'job-ep-3', task: 'document_generation' });
    await sendGeneration(stack, build(), { jobId: 'job-ep-3', task: 'length_adjustment' });

    const [generate, adjust] = stack.fake.calls;
    expect(generate && shape(generate)).toBe(adjust && shape(adjust));
    expect(generate?.effort).toBe('high');
    expect(adjust?.effort).toBe('high');
    // 같은 작업 2번째 호출이라 fake가 블록 A·B를 캐시 읽기로 집계한다(14 3.1)
    expect(stack.lines('llm.call')[1]?.cacheReadTokens).toBeGreaterThan(0);
  });

  it('NFR-205: 장르가 다른 두 프로젝트 심사면 A_review가 장르별로 다르고 같은 장르끼리는 같다', async () => {
    const stack = createFakeLlmStack();
    for (const [jobId, genre] of [
      ['job-romance-1', ROMANCE],
      ['job-wuxia-1', WUXIA],
      ['job-romance-2', ROMANCE],
    ] as const) {
      stack.fake.script('copyright_review', [{ text: '{"items":[]}' }]);
      await stack.client.generate(
        llmRequest({
          task: 'copyright_review',
          system: [buildSystemA('review', genre)],
          meta: { jobId, attempt: 1, purpose: 'initial', promptVersion: 't201-test' },
        }),
      );
    }

    const [romance1, wuxia, romance2] = stack.fake.calls.map((call) => call.system[0]);
    expect(romance1?.text).not.toBe(wuxia?.text);
    expect(romance1).toEqual(romance2);
    expect(romance1?.cache).toBe('5m');
  });

  it('NFR-205: PROMPT_VERSION 변경(블록 출처 상수 모킹)이면 블록 A가 바뀐다', async () => {
    const before = buildSystemA('generation');

    vi.resetModules();
    vi.doMock('@/server/llm/system-block-sources', async (importOriginal) => {
      const original = await importOriginal<typeof SystemBlockSourcesModule>();
      return {
        ...original,
        DEFAULT_SYSTEM_BLOCK_SOURCES: Object.freeze({
          ...original.DEFAULT_SYSTEM_BLOCK_SOURCES,
          generationRules: `${original.DEFAULT_SYSTEM_BLOCK_SOURCES.generationRules} 고유 명칭 대조 규칙을 추가한다.`,
        }),
      };
    });
    try {
      const mocked = await import('@/server/llm/caching');
      const after = mocked.buildSystemA('generation');
      expect(after.text).not.toBe(before.text);
      expect(after.cache).toBe(before.cache);
      // 블록 원문이 바뀌지 않은 다른 kind는 그대로다
      expect(mocked.buildSystemA('light')).toEqual(buildSystemA('light'));
    } finally {
      vi.doUnmock('@/server/llm/system-block-sources');
      vi.resetModules();
    }
  });

  it('NFR-205: 2번째 생성 호출 cacheReadTokens = 0이면 llm.cache_miss_unexpected warn 1줄', async () => {
    const stack = createFakeLlmStack();
    const usageLog = createMemoryLogger();
    const usage = new UsageAccumulator({ logger: usageLog.logger });
    const system = [buildSystemA('generation'), buildDocBundle([BRIEF_V1])];

    const first = await sendGeneration(stack, system, { jobId: 'job-miss' });
    usage.record('document_generation', first, { promptVersion: 't201-test' });
    // fake가 캐시 읽기를 0으로 강제한 응답(14 6장 "fake 강제")
    const forced: LlmResult = {
      text: '생성 결과',
      content: [],
      model: 'claude-opus-5-5',
      stopReason: 'end_turn',
      usage: {
        inputTokens: 500,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWrite5mTokens: 0,
        cacheWrite1hTokens: 0,
        webSearchRequests: 0,
      },
      durationMs: 0,
    };
    stack.fake.script('document_generation', [{ ok: forced }]);
    const second = await stack.client.generate(
      llmRequest({
        task: 'document_generation',
        system,
        meta: { jobId: 'job-miss', attempt: 1, purpose: 'initial', promptVersion: 't201-test' },
      }),
    );
    usage.record('document_generation', second, { promptVersion: 't201-test' });

    const warns = usageLog.lines('llm.cache_miss_unexpected');
    expect(warns).toHaveLength(1);
    expect(warns[0]).toMatchObject({
      level: 40,
      task: 'document_generation',
      model: 'claude-opus-5-5',
      promptVersion: 't201-test',
    });
  });

  it('NFR-205: 2번째 생성 호출이 캐시를 읽으면 llm.cache_miss_unexpected를 남기지 않는다', async () => {
    const stack = createFakeLlmStack();
    const usageLog = createMemoryLogger();
    const usage = new UsageAccumulator({ logger: usageLog.logger });
    const system = [buildSystemA('generation'), buildDocBundle([BRIEF_V1])];

    for (let i = 0; i < 2; i++) {
      const result = await sendGeneration(stack, system, { jobId: 'job-hit' });
      usage.record('document_generation', result, { promptVersion: 't201-test' });
    }

    expect(usageLog.lines('llm.cache_miss_unexpected')).toHaveLength(0);
    expect(usage.toJobUsage().cacheReadTokens).toBeGreaterThan(0);
  });
});
