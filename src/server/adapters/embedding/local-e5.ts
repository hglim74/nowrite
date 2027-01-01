import 'server-only';

// 기본 임베딩 구현: 워커 안에서 도는 로컬 e5 모델(D-22, ADR-07). 입력 원문은 프로세스 밖으로 나가지 않는다(NFR-802).
// 모델 파일은 처음 쓸 때 한 번 내려받아 MODEL_CACHE_DIR에 캐시한다(01 2장). 그 뒤로는 캐시만 읽는다.
import { abortReason } from '@/server/lib/clock';

import {
  e5Prefixed,
  type EmbeddingKind,
  type EmbeddingProvider,
  KNOWN_EMBEDDING_DIMENSIONS,
} from './types';

export type FeatureExtractor = (
  texts: string[],
  options: { pooling: 'mean'; normalize: true },
) => Promise<{ tolist(): unknown }>;

// 모델 로딩 포트. 테스트는 모델 파일 없이 가짜 추출기를 넣는다.
export interface LocalE5Runtime {
  loadExtractor(model: string, cacheDir: string): Promise<FeatureExtractor>;
  // KNOWN_EMBEDDING_DIMENSIONS에 없는 모델의 차원(config.json hidden_size)
  loadDimensions(model: string, cacheDir: string): Promise<number>;
}

// transformers.js는 무거워 실제로 쓸 때만 불러온다(Next 빌드·테스트가 읽지 않게).
export const transformersRuntime: LocalE5Runtime = {
  async loadExtractor(model, cacheDir) {
    const { pipeline } = await import('@huggingface/transformers');
    // 8비트 양자화본(약 120MB, ADR-07)
    const extractor = await pipeline('feature-extraction', model, {
      cache_dir: cacheDir,
      dtype: 'q8',
    });
    return (texts, options) => extractor(texts, options);
  },
  async loadDimensions(model, cacheDir) {
    const { AutoConfig } = await import('@huggingface/transformers');
    const config = (await AutoConfig.from_pretrained(model, { cache_dir: cacheDir })) as {
      hidden_size?: unknown;
    };
    if (typeof config.hidden_size !== 'number') {
      throw new Error(`임베딩 모델 ${model}의 config.json에 hidden_size가 없습니다`);
    }
    return config.hidden_size;
  },
};

// 동기 계산은 끊을 수 없으므로 신호가 오면 결과를 기다리지 않고 끝낸다.
function abortable<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(abortReason(signal));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

const isMatrix = (value: unknown): value is number[][] =>
  Array.isArray(value) &&
  value.every((row) => Array.isArray(row) && row.every((v) => typeof v === 'number'));

export class LocalE5EmbeddingProvider implements EmbeddingProvider {
  readonly name = 'local';
  private extractor: Promise<FeatureExtractor> | undefined;

  constructor(
    readonly model: string,
    readonly dimensions: number,
    private readonly cacheDir: string,
    private readonly runtime: LocalE5Runtime,
  ) {}

  async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<number[][]> {
    if (texts.length === 0) return [];
    // 모델 로딩이 실패하면 다음 호출에서 다시 시도한다.
    this.extractor ??= this.runtime
      .loadExtractor(this.model, this.cacheDir)
      .catch((error: unknown) => {
        this.extractor = undefined;
        throw error;
      });
    const extract = await abortable(this.extractor, signal);
    const output = await abortable(
      extract(e5Prefixed(texts, kind), { pooling: 'mean', normalize: true }),
      signal,
    );
    const vectors = output.tolist();
    if (!isMatrix(vectors) || vectors.length !== texts.length) {
      throw new Error(`임베딩 출력 형식이 올바르지 않습니다: ${this.model}`);
    }
    return vectors;
  }
}

export interface LocalE5Options {
  model: string;
  cacheDir: string;
  runtime?: LocalE5Runtime;
}

// 차원만 먼저 정한다(시작 시 검사, 09 12.3). 모델 본체는 첫 embed 때 불러온다.
export async function createLocalE5Provider({
  model,
  cacheDir,
  runtime = transformersRuntime,
}: LocalE5Options): Promise<LocalE5EmbeddingProvider> {
  const dimensions =
    KNOWN_EMBEDDING_DIMENSIONS[model] ?? (await runtime.loadDimensions(model, cacheDir));
  return new LocalE5EmbeddingProvider(model, dimensions, cacheDir, runtime);
}
