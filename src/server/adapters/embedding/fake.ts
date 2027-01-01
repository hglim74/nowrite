import 'server-only';

// 테스트용 결정적 임베딩(01 6.2-2, 14 1.1-1). 외부 호출 없이 입력 문자열 해시로 단위 벡터를 만든다.
// 차원은 모델 ID를 흉내 낸다(KNOWN_EMBEDDING_DIMENSIONS, 없으면 384). 차원 불일치 시작 실패 검사에 쓴다.
import { createHash } from 'node:crypto';

import {
  EMBEDDING_DIMENSIONS,
  type EmbeddingKind,
  type EmbeddingProvider,
  KNOWN_EMBEDDING_DIMENSIONS,
} from './types';

export interface FakeEmbeddingOptions {
  model: string;
  dimensions?: number;
}

export function fakeEmbeddingVector(text: string, kind: EmbeddingKind, dimensions: number) {
  const values: number[] = [];
  for (let block = 0; values.length < dimensions; block += 1) {
    const digest = createHash('sha256')
      .update(`${kind}\u0000${String(block)}\u0000${text}`)
      .digest();
    for (let i = 0; i + 1 < digest.length && values.length < dimensions; i += 2) {
      values.push(digest.readInt16BE(i) / 32_768);
    }
  }
  const norm = Math.hypot(...values) || 1;
  return values.map((value) => value / norm);
}

export class FakeEmbeddingProvider implements EmbeddingProvider {
  readonly name = 'fake';
  readonly model: string;
  readonly dimensions: number;
  // 호출 기록(테스트 확인용). 입력 원문을 그대로 남긴다.
  readonly calls: { texts: string[]; kind: EmbeddingKind }[] = [];

  constructor({ model, dimensions }: FakeEmbeddingOptions) {
    this.model = model;
    this.dimensions = dimensions ?? KNOWN_EMBEDDING_DIMENSIONS[model] ?? EMBEDDING_DIMENSIONS;
  }

  embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<number[][]> {
    signal?.throwIfAborted();
    this.calls.push({ texts: [...texts], kind });
    return Promise.resolve(texts.map((text) => fakeEmbeddingVector(text, kind, this.dimensions)));
  }
}
