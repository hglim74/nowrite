import 'server-only';

// 임베딩 어댑터 인터페이스(01 6.2, 09 12.3, D-22). 구현은 EMBEDDING_PROVIDER로 고른다(index.ts).

export type EmbeddingKind = 'query' | 'passage';

export interface EmbeddingProvider {
  readonly name: string; // 'local' | 'voyage' | 'fake'
  readonly model: string; // 예: 'Xenova/multilingual-e5-small'
  readonly dimensions: number; // 384 (pgvector 컬럼 차원과 일치해야 함)
  // 입력 순서대로 벡터를 돌려준다. 호출 1회 = 배치 1개(32개 이하, 09 12.3). 재시도는 호출부가 한다(09 5.1).
  embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<number[][]>;
}

// pgvector 컬럼 차원(07 5.7·5.12). 시작 시 공급자 차원이 이 값이 아니면 워커를 끝낸다(09 12.3).
export const EMBEDDING_DIMENSIONS = 384;
// 09 12.3 배치 32개, 배치당 30초(09 5.3)
export const EMBEDDING_BATCH_SIZE = 32;
export const EMBEDDING_BATCH_TIMEOUT_MS = 30_000;
// 09 5.1 임베딩 배치 일시 오류 재시도 2회
export const EMBEDDING_MAX_RETRIES = 2;

// 모델 ID → 출력 차원. 모델 파일을 읽지 않고 알 수 있는 값만 둔다. 없는 모델은 구현이 직접 알아낸다.
export const KNOWN_EMBEDDING_DIMENSIONS: Readonly<Record<string, number>> = {
  'Xenova/multilingual-e5-small': 384,
  'Xenova/multilingual-e5-base': 768,
  'Xenova/multilingual-e5-large': 1024,
  'voyage-3.5': 1024,
  'voyage-3.5-lite': 1024,
  'voyage-3-large': 1024,
  'voyage-multilingual-2': 1024,
};

// e5 계열은 입력 앞에 `query: `/`passage: `를 붙여야 한다(09 12.3). 구현 내부에서만 쓴다.
export const e5Prefixed = (texts: readonly string[], kind: EmbeddingKind): string[] =>
  texts.map((text) => `${kind}: ${text}`);

export class EmbeddingDimensionError extends Error {
  constructor(
    readonly model: string,
    readonly dimensions: number,
  ) {
    super(
      `임베딩 모델 ${model}의 차원 ${String(dimensions)}이 pgvector 컬럼 차원 ${String(EMBEDDING_DIMENSIONS)}과 다릅니다(EMBEDDING_MODEL)`,
    );
    this.name = 'EmbeddingDimensionError';
  }
}

export function assertEmbeddingDimensions(provider: EmbeddingProvider): void {
  if (provider.dimensions !== EMBEDDING_DIMENSIONS) {
    throw new EmbeddingDimensionError(provider.model, provider.dimensions);
  }
}
