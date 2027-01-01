// 메모리 shingle 색인(14 8.1 "U(메모리 색인)"). 운영 SQL 색인과 같은 정규화·shingle 함수로 만든
// TextCorpus 포트 구현이다. hash를 바꿔 해시 충돌을 강제할 수 있다(CF-TX-15).
import type { TextSourceType } from '@/db/schema/enums';
import type {
  CorpusSourceText,
  ShingleHit,
  TextCorpus,
} from '@/server/domain/copyright/text-similarity';
import { computeShingles, normalizeSource } from '@/server/domain/copyright/text-similarity';

export interface MemoryCorpusSource {
  sourceVersionId: string;
  projectId: string;
  sourceType: TextSourceType;
  text: string;
  // 표시용 메타(FR-441 details.source). 생략하면 아래 기본값
  projectTitle?: string;
  versionNo?: number;
  episodeNumber?: number | null;
}

export interface MemoryTextCorpus extends TextCorpus {
  // findHits 호출 인자(제외 목록 전달 확인용)
  readonly calls: { hashes: number; excludeSourceVersionIds: readonly string[] }[];
}

export function createMemoryTextCorpus(
  sources: readonly MemoryCorpusSource[],
  hash?: (text: string) => bigint,
): MemoryTextCorpus {
  const rows: ShingleHit[] = sources.flatMap((source) =>
    computeShingles(normalizeSource(source.text, source.sourceType).chars, hash).map(
      ({ offset, hash: value }) => ({
        sourceVersionId: source.sourceVersionId,
        projectId: source.projectId,
        sourceType: source.sourceType,
        normalizedOffset: offset,
        hash: value,
      }),
    ),
  );
  const calls: MemoryTextCorpus['calls'] = [];
  return {
    calls,
    findHits({ hashes, excludeSourceVersionIds }) {
      calls.push({ hashes: hashes.length, excludeSourceVersionIds });
      const wanted = new Set(hashes);
      const excluded = new Set(excludeSourceVersionIds);
      return Promise.resolve(
        rows.filter((row) => wanted.has(row.hash) && !excluded.has(row.sourceVersionId)),
      );
    },
    loadSources(ids) {
      const wanted = new Set(ids);
      return Promise.resolve(
        sources
          .filter((source) => wanted.has(source.sourceVersionId))
          .map((source): CorpusSourceText => ({
            sourceVersionId: source.sourceVersionId,
            projectId: source.projectId,
            sourceType: source.sourceType,
            text: source.text,
            projectTitle: source.projectTitle ?? `작품 ${source.projectId.slice(0, 8)}`,
            versionNo: source.versionNo ?? 1,
            docType: source.sourceType === 'document' ? 'worldbuilding' : null,
            episodeNumber: source.sourceType === 'episode' ? (source.episodeNumber ?? 1) : null,
          })),
      );
    },
  };
}
