// 운영 검사 항목 6종 + fake 어댑터(D-187, 14 1.1-1, T-307). 항목은 `createDefaultCopyrightItems` 그대로 쓰고
// LLM·웹 검색·임베딩만 fake로 바꾼다. LLM 심사(task copyright_review)는 출력 스키마 이름별로
// ① fail()로 넣은 FakeStep ② respond()로 넣은 응답 ③ "발견 없음" 응답 순으로 답한다.
// ③은 분류(P-CR-PN-C) 요청의 후보 ID를 읽어 후보마다 matchType none을 돌려준다.
import { FakeEmbeddingProvider } from '@/server/adapters/embedding';
import { FakeWebSearchProvider } from '@/server/adapters/web-search';
import {
  type CopyrightCheckItem,
  createCopyrightItemRegistry,
  type CopyrightItemRegistry,
} from '@/server/domain/copyright';
import { createDefaultCopyrightItems } from '@/server/jobs/handlers/copyright-check';
import { type FakeStep, FakeLlmClient } from '@/server/llm/fake-client';
import type { LlmClient, LlmCountTokensRequest, LlmRequest, LlmResult } from '@/server/llm/client';
import { getDb } from '@/db/client';

import type { FakeClock } from './fake-clock';
import { testLlmEnv } from './fake-llm';
import { createMemoryLogger } from './memory-logger';

export type CopyrightSchemaName =
  | 'ProperNounExtractOutput'
  | 'ProperNounClassifyOutput'
  | 'PlotSimilarityOutput'
  | 'QuotationTrademarkOutput';

const CANDIDATE_ID = /^### \[후보 (N\d{2}) · /gm;

const requestText = (req: LlmRequest): string =>
  req.messages
    .flatMap((m) => m.content as unknown[])
    .map((block) => {
      const text = (block as { text?: unknown }).text;
      return typeof text === 'string' ? text : '';
    })
    .join('\n');

// 발견 없음 응답(출력 스키마를 그대로 통과하는 최소 값)
function cleanOutput(schema: string, req: LlmRequest): unknown {
  switch (schema) {
    case 'ProperNounExtractOutput':
      return { candidates: [], notes: [] };
    case 'ProperNounClassifyOutput':
      return {
        results: [...requestText(req).matchAll(CANDIDATE_ID)].map((m) => ({
          candidateId: m[1],
          matchType: 'none',
          sourceKind: 'other',
          distinctiveness: 'low',
          sources: [],
        })),
        notes: [],
      };
    case 'PlotSimilarityOutput':
      return { matches: [], notes: [] };
    case 'QuotationTrademarkOutput':
      return { quotations: [], entities: [], notes: [] };
    default:
      throw new Error(`[copyright-llm] 모르는 출력 스키마: ${schema}`);
  }
}

export class CopyrightLlm implements LlmClient {
  readonly fake: FakeLlmClient;
  private readonly failures = new Map<string, FakeStep[]>();
  private readonly responses = new Map<string, unknown[]>();
  // 심사 호출 직전에 부른다(호출 중 취소 요청 같은 상황 재현용)
  beforeCall: ((schema: string) => Promise<void>) | null = null;

  constructor(clock: FakeClock) {
    this.fake = new FakeLlmClient({
      clock,
      env: testLlmEnv(),
      keyOf: (req) => req.outputSchema?.name ?? 'default',
    });
  }

  // 그 스키마 호출에 차례로 쓸 실패 step(재시도 소진 = 4개, 스키마 위반 3회 = 3개 등)
  fail(schema: CopyrightSchemaName, steps: FakeStep[]): this {
    this.failures.set(schema, [...(this.failures.get(schema) ?? []), ...steps]);
    return this;
  }

  // 그 스키마 호출 1회에 쓸 파싱 전 응답
  respond(schema: CopyrightSchemaName, parsed: unknown): this {
    this.responses.set(schema, [...(this.responses.get(schema) ?? []), parsed]);
    return this;
  }

  get calls() {
    return this.fake.calls;
  }

  // step을 넣는 일과 FakeLlmClient가 그 step을 꺼내는 일이 같은 동기 구간에서 일어나므로 병렬 항목끼리 섞이지 않는다.
  async generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>> {
    const schema = req.outputSchema?.name;
    if (req.task === 'copyright_review' && schema !== undefined) {
      await this.beforeCall?.(schema);
      const failure = this.failures.get(schema)?.shift();
      const response = this.responses.get(schema)?.shift();
      const step: FakeStep = failure ?? {
        text: JSON.stringify(response ?? cleanOutput(schema, req)),
      };
      this.fake.script('copyright_review', [step], schema);
    }
    return this.fake.generate(req);
  }

  countTokens(req: LlmCountTokensRequest, signal: AbortSignal): Promise<number> {
    return this.fake.countTokens(req, signal);
  }
}

export interface RealCopyrightAdapters {
  llm: CopyrightLlm;
  search: FakeWebSearchProvider;
  embedding: FakeEmbeddingProvider;
}

export const createRealCopyrightAdapters = (clock: FakeClock): RealCopyrightAdapters => ({
  llm: new CopyrightLlm(clock),
  search: new FakeWebSearchProvider({ clock }),
  embedding: new FakeEmbeddingProvider({ model: 'Xenova/multilingual-e5-small' }),
});

// 운영 항목 6종 레지스트리. 재시도 지터는 0(random 0.5)이라 대기가 2·8·30초로 고정된다(D-387).
// replace에 넣은 항목은 같은 코드의 운영 항목 대신 쓴다(외부 호출이 없는 항목의 실패 재현용).
export function realCopyrightRegistry(
  clock: FakeClock,
  { llm, search, embedding }: RealCopyrightAdapters,
  replace: readonly CopyrightCheckItem[] = [],
): CopyrightItemRegistry {
  const replaced = new Set(replace.map((item) => item.itemCode));
  return createCopyrightItemRegistry([
    ...createDefaultCopyrightItems({
      db: getDb(),
      clock,
      llm,
      embedding,
      logger: createMemoryLogger().logger,
      webSearch: () => search,
      routingEnv: testLlmEnv(),
      random: () => 0.5,
    }).filter((item) => !replaced.has(item.itemCode)),
    ...replace,
  ]);
}

// 재시도·타임아웃 대기를 FakeClock으로 흘려보내며 promise가 끝날 때까지 기다린다.
export async function driveClock<T>(clock: FakeClock, promise: Promise<T>): Promise<T> {
  const state = { done: false };
  const tracked = promise.finally(() => {
    state.done = true;
  });
  while (!state.done) {
    if (clock.pendingCount > 0) await clock.runAll();
    else await new Promise((resolve) => setTimeout(resolve, 2));
  }
  return tracked;
}
