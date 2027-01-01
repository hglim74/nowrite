import 'server-only';

// 임베딩 어댑터 진입점(01 6.2·6.3, 09 12.3). EMBEDDING_PROVIDER로 구현을 고르고 차원을 정한 뒤 돌려준다.
// 차원 검사(384)는 워커 시작 때 assertEmbeddingDimensions로 한다.
import type { Env } from '@/server/config/env';

import { FakeEmbeddingProvider } from './fake';
import { createLocalE5Provider, type LocalE5Runtime } from './local-e5';
import type { EmbeddingProvider } from './types';
import { createVoyageProvider, type FetchLike } from './voyage';

export type EmbeddingEnv = Pick<
  Env,
  'EMBEDDING_PROVIDER' | 'EMBEDDING_MODEL' | 'VOYAGE_API_KEY' | 'MODEL_CACHE_DIR'
>;

export interface CreateEmbeddingProviderOptions {
  env: EmbeddingEnv;
  localRuntime?: LocalE5Runtime;
  fetch?: FetchLike;
}

export async function createEmbeddingProvider({
  env,
  localRuntime,
  fetch,
}: CreateEmbeddingProviderOptions): Promise<EmbeddingProvider> {
  switch (env.EMBEDDING_PROVIDER) {
    case 'fake':
      return new FakeEmbeddingProvider({ model: env.EMBEDDING_MODEL });
    case 'voyage':
      if (env.VOYAGE_API_KEY === undefined) {
        throw new Error('EMBEDDING_PROVIDER=voyage이면 VOYAGE_API_KEY가 필요합니다');
      }
      return createVoyageProvider({
        model: env.EMBEDDING_MODEL,
        apiKey: env.VOYAGE_API_KEY,
        ...(fetch === undefined ? {} : { fetch }),
      });
    case 'local':
      return createLocalE5Provider({
        model: env.EMBEDDING_MODEL,
        cacheDir: env.MODEL_CACHE_DIR,
        ...(localRuntime === undefined ? {} : { runtime: localRuntime }),
      });
  }
}

export {
  assertEmbeddingDimensions,
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_BATCH_TIMEOUT_MS,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MAX_RETRIES,
  EmbeddingDimensionError,
  type EmbeddingKind,
  type EmbeddingProvider,
} from './types';
export { FakeEmbeddingProvider, fakeEmbeddingVector } from './fake';
export { LocalE5EmbeddingProvider, type FeatureExtractor, type LocalE5Runtime } from './local-e5';
export { VoyageEmbeddingProvider } from './voyage';
