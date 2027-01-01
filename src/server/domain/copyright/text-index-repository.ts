import 'server-only';

// J10 `text_index` 저장(09 1.11, 07 5.21·5.22, D-99). 파생 색인이라 지우고 다시 만들 수 있다(06 FR-440).
// 같은 소스 직렬화(advisory lock)와 대체 버전 확인은 호출자(핸들러)가 같은 트랜잭션에서 먼저 한다.
import { and, eq, ne, or } from 'drizzle-orm';

import type { Tx } from '@/db/client';
import { ownedBy } from '@/db/owner-scope';
import { textIndexSources, textShingles } from '@/db/schema';
import type { TextSourceType } from '@/db/schema/enums';

import { NORMALIZER_VERSION } from './normalize';
import { computeShingles, normalizeSource, type Shingle } from './text-similarity';

// 09 1.11 다중 INSERT 단위. shingle 행은 6열이라 pg 파라미터 한도(65,535) 안이다.
const INSERT_BATCH_ROWS = 5000;

// 색인할 소스 원문을 shingle로 바꾼다(06 FR-440 색인). 회차는 Markdown 제거를 하지 않는다.
export const buildTextShingles = (text: string, sourceType: TextSourceType): Shingle[] =>
  computeShingles(normalizeSource(text, sourceType).chars);

export interface ReplaceTextIndexInput {
  ownerId: string;
  projectId: string;
  sourceType: TextSourceType;
  // documentId | episodeId
  sourceId: string;
  versionId: string;
  shingles: readonly Shingle[];
  now: Date;
}

// 그 소스의 이전 버전 색인과 같은 버전의 기존 색인(재시도)을 지우고(shingle CASCADE) 새 버전을 넣는다.
// 코퍼스 = 문서별 현재 승인본(07 5.21 갱신 규칙). 확정 회차는 1회 색인이지만 재시도에 대비해 같은 규칙을 쓴다.
export async function replaceTextIndex(
  tx: Tx,
  { ownerId, projectId, sourceType, sourceId, versionId, shingles, now }: ReplaceTextIndexInput,
): Promise<{ shingleCount: number }> {
  const sourceColumn =
    sourceType === 'document' ? textIndexSources.documentId : textIndexSources.episodeId;
  await tx
    .delete(textIndexSources)
    .where(
      ownedBy(
        textIndexSources,
        ownerId,
        or(
          and(eq(sourceColumn, sourceId), ne(textIndexSources.sourceVersionId, versionId)),
          eq(textIndexSources.sourceVersionId, versionId),
        ),
      ),
    );
  await tx.insert(textIndexSources).values({
    sourceVersionId: versionId,
    ownerId,
    projectId,
    sourceType,
    documentId: sourceType === 'document' ? sourceId : null,
    episodeId: sourceType === 'episode' ? sourceId : null,
    shingleCount: shingles.length,
    normalizerVersion: NORMALIZER_VERSION,
    indexedAt: now,
    createdAt: now,
  });
  const rows = shingles.map(({ offset, hash }) => ({
    sourceVersionId: versionId,
    normalizedOffset: offset,
    ownerId,
    projectId,
    sourceType,
    hash,
  }));
  for (let i = 0; i < rows.length; i += INSERT_BATCH_ROWS) {
    await tx.insert(textShingles).values(rows.slice(i, i + INSERT_BATCH_ROWS));
  }
  return { shingleCount: rows.length };
}
