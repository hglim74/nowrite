import 'server-only';

// 선택 구현: Voyage AI 임베딩 API(D-22, 01 6.3). 켜면 청크 원문이 외부로 나가므로 고지 대상이다(12 9.1).
// 모델 차원이 384가 아니면 워커 시작 검사에서 막힌다. 쓰려면 pgvector 컬럼 재색인 마이그레이션이 먼저다(01 6.3).
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { isTransientStatus } from '@/server/llm/retry';

import { type EmbeddingKind, type EmbeddingProvider, KNOWN_EMBEDDING_DIMENSIONS } from './types';

export const VOYAGE_EMBEDDINGS_URL = 'https://api.voyageai.com/v1/embeddings';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface VoyageResponse {
  data?: { embedding?: unknown; index?: unknown }[];
}

const retryAfterMsOf = (response: Response): number | undefined => {
  const value = Number(response.headers.get('retry-after'));
  return Number.isFinite(value) && value > 0 ? value * 1000 : undefined;
};

async function callVoyage(
  fetchImpl: FetchLike,
  apiKey: string,
  model: string,
  texts: string[],
  kind: EmbeddingKind,
  signal?: AbortSignal,
): Promise<number[][]> {
  let response: Response;
  try {
    response = await fetchImpl(VOYAGE_EMBEDDINGS_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        input: texts,
        input_type: kind === 'query' ? 'query' : 'document',
      }),
      ...(signal === undefined ? {} : { signal }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new RetryableExternalError('connection', { original: error });
  }
  if (!response.ok) {
    const options = { status: response.status, retryAfterMs: retryAfterMsOf(response) };
    const reason = `http_${String(response.status)}`;
    throw isTransientStatus(response.status)
      ? new RetryableExternalError(reason, options)
      : new NonRetryableExternalError(reason, options);
  }
  const body = (await response.json()) as VoyageResponse;
  const rows = [...(body.data ?? [])].sort((a, b) => Number(a.index) - Number(b.index));
  const vectors = rows.map((row) => row.embedding);
  if (
    vectors.length !== texts.length ||
    !vectors.every((v) => Array.isArray(v) && v.every((n) => typeof n === 'number'))
  ) {
    throw new NonRetryableExternalError('embedding_output_invalid');
  }
  return vectors;
}

export class VoyageEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'voyage';

  constructor(
    readonly model: string,
    readonly dimensions: number,
    private readonly apiKey: string,
    private readonly fetchImpl: FetchLike,
  ) {}

  embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return Promise.resolve([]);
    return callVoyage(this.fetchImpl, this.apiKey, this.model, texts, kind, signal);
  }
}

export interface VoyageOptions {
  model: string;
  apiKey: string;
  fetch?: FetchLike;
}

// 표에 없는 모델은 짧은 고정 문자열 1개로 차원을 잰다(원고 원문은 보내지 않는다).
export async function createVoyageProvider({
  model,
  apiKey,
  fetch: fetchImpl = fetch,
}: VoyageOptions): Promise<VoyageEmbeddingProvider> {
  const dimensions =
    KNOWN_EMBEDDING_DIMENSIONS[model] ??
    (await callVoyage(fetchImpl, apiKey, model, ['dimension probe'], 'query'))[0]?.length ??
    0;
  return new VoyageEmbeddingProvider(model, dimensions, apiKey, fetchImpl);
}
