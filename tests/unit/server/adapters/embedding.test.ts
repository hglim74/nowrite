// 임베딩 어댑터(01 6.2·6.3, 09 12.3, D-22, NFR-802). 모델 파일·외부 API 없이 가짜 런타임·fetch로 확인한다.
import { describe, expect, it } from 'vitest';

import {
  assertEmbeddingDimensions,
  createEmbeddingProvider,
  EmbeddingDimensionError,
  type EmbeddingEnv,
  FakeEmbeddingProvider,
  type FeatureExtractor,
  type LocalE5Runtime,
} from '@/server/adapters/embedding';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';

const E5_SMALL = 'Xenova/multilingual-e5-small';

const env = (overrides: Partial<EmbeddingEnv> = {}): EmbeddingEnv => ({
  EMBEDDING_PROVIDER: 'local',
  EMBEDDING_MODEL: E5_SMALL,
  VOYAGE_API_KEY: undefined,
  MODEL_CACHE_DIR: './.model-cache',
  ...overrides,
});

// 입력 문자열과 옵션을 기록하고 행마다 [길이, 0, …] 벡터를 돌려주는 가짜 런타임
const fakeRuntime = (dimensions = 384) => {
  const calls: { texts: string[]; options: unknown }[] = [];
  let loads = 0;
  let failNextLoad = false;
  const extractor: FeatureExtractor = (texts, options) => {
    calls.push({ texts, options });
    return Promise.resolve({
      tolist: () => texts.map((t) => [t.length, ...new Array<number>(dimensions - 1).fill(0)]),
    });
  };
  const runtime: LocalE5Runtime = {
    loadExtractor: () => {
      loads += 1;
      if (failNextLoad) {
        failNextLoad = false;
        return Promise.reject(new Error('load failed'));
      }
      return Promise.resolve(extractor);
    },
    loadDimensions: () => Promise.resolve(dimensions),
  };
  return {
    runtime,
    calls,
    loads: () => loads,
    failNextLoad: () => {
      failNextLoad = true;
    },
  };
};

describe('FakeEmbeddingProvider(14 1.1-1)', () => {
  it('T-209 09 12.3 같은 입력은 같은 384차원 단위 벡터, query·passage는 다른 벡터', async () => {
    const provider = new FakeEmbeddingProvider({ model: E5_SMALL });
    const [a, b] = await provider.embed(['낙양', '낙양'], 'passage');
    const [q] = await provider.embed(['낙양'], 'query');
    expect(a).toHaveLength(384);
    expect(a).toEqual(b);
    expect(q).not.toEqual(a);
    expect(Math.hypot(...(a ?? []))).toBeCloseTo(1, 6);
    expect(provider.calls).toEqual([
      { texts: ['낙양', '낙양'], kind: 'passage' },
      { texts: ['낙양'], kind: 'query' },
    ]);
  });

  it('T-209 09 12.3 모델 ID로 차원을 흉내 낸다(e5-base 768)', () => {
    expect(new FakeEmbeddingProvider({ model: 'Xenova/multilingual-e5-base' }).dimensions).toBe(
      768,
    );
    expect(new FakeEmbeddingProvider({ model: 'unknown/model' }).dimensions).toBe(384);
  });
});

describe('assertEmbeddingDimensions(09 12.3)', () => {
  it('T-209 09 12.3 차원 384면 통과, 아니면 EmbeddingDimensionError(모델·차원 포함)', () => {
    expect(() => {
      assertEmbeddingDimensions(new FakeEmbeddingProvider({ model: E5_SMALL }));
    }).not.toThrow();
    const wrong = new FakeEmbeddingProvider({ model: 'Xenova/multilingual-e5-large' });
    expect(() => {
      assertEmbeddingDimensions(wrong);
    }).toThrow(EmbeddingDimensionError);
    expect(() => {
      assertEmbeddingDimensions(wrong);
    }).toThrow(/multilingual-e5-large의 차원 1024/);
  });
});

describe('LocalE5EmbeddingProvider(D-22, NFR-802)', () => {
  it('T-209 09 12.3 e5 접두(`passage: `·`query: `)와 mean pooling·정규화로 추출하고, 모델은 첫 embed에서 한 번만 불러온다', async () => {
    const fake = fakeRuntime();
    const provider = await createEmbeddingProvider({ env: env(), localRuntime: fake.runtime });
    expect(provider).toMatchObject({ name: 'local', model: E5_SMALL, dimensions: 384 });
    expect(fake.loads()).toBe(0);

    const vectors = await provider.embed(['낙양'], 'passage');
    await provider.embed(['검객'], 'query');
    expect(vectors[0]?.[0]).toBe('passage: 낙양'.length);
    expect(fake.calls).toEqual([
      { texts: ['passage: 낙양'], options: { pooling: 'mean', normalize: true } },
      { texts: ['query: 검객'], options: { pooling: 'mean', normalize: true } },
    ]);
    expect(fake.loads()).toBe(1);
  });

  it('T-209 09 12.3 표에 없는 모델은 런타임에서 차원을 읽는다(768 → 시작 검사 실패)', async () => {
    const fake = fakeRuntime(768);
    const provider = await createEmbeddingProvider({
      env: env({ EMBEDDING_MODEL: 'someone/e5-custom' }),
      localRuntime: fake.runtime,
    });
    expect(provider.dimensions).toBe(768);
    expect(() => {
      assertEmbeddingDimensions(provider);
    }).toThrow(EmbeddingDimensionError);
  });

  it('T-209 09 12.3 모델 로딩 실패는 다음 호출에서 다시 시도한다', async () => {
    const fake = fakeRuntime();
    fake.failNextLoad();
    const provider = await createEmbeddingProvider({ env: env(), localRuntime: fake.runtime });
    await expect(provider.embed(['a'], 'passage')).rejects.toThrow('load failed');
    await expect(provider.embed(['a'], 'passage')).resolves.toHaveLength(1);
    expect(fake.loads()).toBe(2);
  });

  it('T-209 09 5.3 중단 신호가 오면 결과를 기다리지 않고 끝낸다', async () => {
    const fake = fakeRuntime();
    const provider = await createEmbeddingProvider({ env: env(), localRuntime: fake.runtime });
    const controller = new AbortController();
    controller.abort('timeout');
    await expect(provider.embed(['a'], 'passage', controller.signal)).rejects.toBeDefined();
    expect(fake.calls).toEqual([]);
  });
});

describe('VoyageEmbeddingProvider(D-22 선택 구현)', () => {
  const voyageEnv = env({
    EMBEDDING_PROVIDER: 'voyage',
    EMBEDDING_MODEL: 'voyage-3.5-lite',
    VOYAGE_API_KEY: 'test-key',
  });

  it('T-209 01 6.3 입력 순서대로 벡터를 맞추고 input_type을 보낸다', async () => {
    const requests: { url: string; body: unknown; auth: string | null }[] = [];
    const provider = await createEmbeddingProvider({
      env: voyageEnv,
      fetch: (url, init) => {
        requests.push({
          url,
          body: JSON.parse(init.body as string),
          auth: new Headers(init.headers).get('authorization'),
        });
        return Promise.resolve(
          Response.json({
            data: [
              { index: 1, embedding: [2] },
              { index: 0, embedding: [1] },
            ],
          }),
        );
      },
    });
    expect(provider).toMatchObject({ name: 'voyage', dimensions: 1024 });
    await expect(provider.embed(['a', 'b'], 'query')).resolves.toEqual([[1], [2]]);
    expect(requests).toEqual([
      {
        url: 'https://api.voyageai.com/v1/embeddings',
        body: { model: 'voyage-3.5-lite', input: ['a', 'b'], input_type: 'query' },
        auth: 'Bearer test-key',
      },
    ]);
  });

  it('T-209 09 5.1 HTTP 429·503은 일시 오류, 400은 비재시도 오류', async () => {
    const withStatus = (status: number) =>
      createEmbeddingProvider({
        env: voyageEnv,
        fetch: () => Promise.resolve(new Response('{}', { status })),
      });
    await expect((await withStatus(429)).embed(['a'], 'passage')).rejects.toBeInstanceOf(
      RetryableExternalError,
    );
    await expect((await withStatus(503)).embed(['a'], 'passage')).rejects.toBeInstanceOf(
      RetryableExternalError,
    );
    await expect((await withStatus(400)).embed(['a'], 'passage')).rejects.toBeInstanceOf(
      NonRetryableExternalError,
    );
  });

  it('T-209 01 9장 EMBEDDING_PROVIDER=voyage인데 키가 없으면 만들지 않는다', async () => {
    await expect(
      createEmbeddingProvider({ env: { ...voyageEnv, VOYAGE_API_KEY: undefined } }),
    ).rejects.toThrow('VOYAGE_API_KEY');
  });
});
