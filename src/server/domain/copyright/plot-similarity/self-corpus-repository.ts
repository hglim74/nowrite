import 'server-only';

// 설정·플롯 자체 생성물 후보 탐색(06 FR-430 방법 1, 07 11.1 ②, D-08·D-29). 같은 소유자의 다른 프로젝트 승인 문서 청크·
// 확정 회차 청크에서 질의 벡터마다 코사인 거리 상위 5개를 HNSW로 뽑고, 유사도 기준 이상만 남겨 전체 상위 5개를 돌려준다.
// 임베딩 계산은 호출자(작업 계층)가 한다(01 3.3 domain-no-llm).
import { and, asc, eq, ne, sql } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { documentChunks, documentVersions, episodeChunks, episodes, projects } from '@/db/schema';
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';

// 06 FR-430 후보 최대 5개(S1~S5, 10 5.2.4)
export const SELF_CORPUS_MAX_CANDIDATES = 5;

export interface SelfCorpusCandidate {
  sourceType: 'document' | 'episode';
  projectId: string;
  projectTitle: string;
  versionId: string;
  versionNo: number | null;
  docType: DocumentType | null;
  episodeNumber: number | null;
  // 출처 원문 코드포인트 [start, end)
  chunkStart: number;
  chunkEnd: number;
  // ≤600자
  content: string;
  // 코사인 유사도 1 − 거리
  similarity: number;
}

export interface FindSelfCorpusInput {
  ownerId: string;
  // 이 프로젝트는 제외한다(06 FR-430 "같은 프로젝트는 제외")
  projectId: string;
  // 대상 텍스트 묶음의 질의 벡터(384차원)
  queries: readonly number[][];
  minSimilarity: number;
  limit?: number;
}

const DOC_MARKS = ['①', '②', '③', '④', '⑤', '⑥'] as const;

// 근거 카드·finding comparison.title에 쓰는 출처 라벨
export function selfCorpusLabel(c: SelfCorpusCandidate): string {
  const where =
    c.sourceType === 'document' && c.docType !== null
      ? `${DOC_MARKS[DOCUMENT_TYPES.indexOf(c.docType)] ?? ''} v${String(c.versionNo ?? 0)}`
      : `${String(c.episodeNumber ?? 0)}화`;
  return `다른 작품 「${c.projectTitle}」 ${where}`;
}

const vectorLiteral = (v: readonly number[]) => `[${v.join(',')}]`;

// 07 11.1: 필터가 있는 HNSW 검색은 pgvector 0.8 반복 스캔을 켠다. SET LOCAL이라 트랜잭션 안에서 실행한다.
export async function findSelfCorpusCandidates(
  db: DbOrTx,
  {
    ownerId,
    projectId,
    queries,
    minSimilarity,
    limit = SELF_CORPUS_MAX_CANDIDATES,
  }: FindSelfCorpusInput,
): Promise<SelfCorpusCandidate[]> {
  if (queries.length === 0) return [];
  const best = new Map<string, SelfCorpusCandidate>();
  const keep = (c: SelfCorpusCandidate) => {
    if (c.similarity < minSimilarity) return;
    const key = `${c.sourceType}:${c.versionId}:${String(c.chunkStart)}`;
    const prev = best.get(key);
    if (prev === undefined || prev.similarity < c.similarity) best.set(key, c);
  };

  await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    await tx.execute(sql`SET LOCAL hnsw.ef_search = 100`);
    for (const query of queries) {
      const q = sql`${vectorLiteral(query)}::vector`;
      const docDistance = sql<number>`${documentChunks.embedding} <=> ${q}`.mapWith(Number);
      const docs = await scoped(tx, ownerId)
        .select({
          projectId: documentChunks.projectId,
          projectTitle: projects.title,
          versionId: documentChunks.documentVersionId,
          versionNo: documentVersions.versionNo,
          docType: documentChunks.documentType,
          chunkStart: documentChunks.startOffset,
          chunkEnd: documentChunks.endOffset,
          content: documentChunks.content,
          distance: docDistance,
        })
        .from(documentChunks, ne(documentChunks.projectId, projectId))
        .innerJoin(projects, ownedBy(projects, ownerId, eq(projects.id, documentChunks.projectId)))
        .innerJoin(
          documentVersions,
          ownedBy(
            documentVersions,
            ownerId,
            eq(documentVersions.id, documentChunks.documentVersionId),
          ),
        )
        .orderBy(asc(docDistance))
        .limit(limit);
      for (const row of docs) {
        keep({
          sourceType: 'document',
          projectId: row.projectId,
          projectTitle: row.projectTitle,
          versionId: row.versionId,
          versionNo: row.versionNo,
          docType: row.docType,
          episodeNumber: null,
          chunkStart: row.chunkStart,
          chunkEnd: row.chunkEnd,
          content: row.content,
          similarity: 1 - row.distance,
        });
      }

      const epDistance = sql<number>`${episodeChunks.embedding} <=> ${q}`.mapWith(Number);
      const eps = await scoped(tx, ownerId)
        .select({
          projectId: episodeChunks.projectId,
          projectTitle: projects.title,
          versionId: episodeChunks.episodeVersionId,
          episodeNumber: episodeChunks.episodeNumber,
          chunkStart: episodeChunks.startOffset,
          chunkEnd: episodeChunks.endOffset,
          content: episodeChunks.content,
          distance: epDistance,
        })
        .from(episodeChunks, ne(episodeChunks.projectId, projectId))
        .innerJoin(projects, ownedBy(projects, ownerId, eq(projects.id, episodeChunks.projectId)))
        // 색인 정리가 늦어도 discarded 회차는 후보에 넣지 않는다(06 FR-440과 같은 규칙)
        .innerJoin(
          episodes,
          ownedBy(
            episodes,
            ownerId,
            and(eq(episodes.id, episodeChunks.episodeId), ne(episodes.status, 'discarded')),
          ),
        )
        .orderBy(asc(epDistance))
        .limit(limit);
      for (const row of eps) {
        keep({
          sourceType: 'episode',
          projectId: row.projectId,
          projectTitle: row.projectTitle,
          versionId: row.versionId,
          versionNo: null,
          docType: null,
          episodeNumber: row.episodeNumber,
          chunkStart: row.chunkStart,
          chunkEnd: row.chunkEnd,
          content: row.content,
          similarity: 1 - row.distance,
        });
      }
    }
  });

  return [...best.values()]
    .sort(
      (a, b) =>
        b.similarity - a.similarity ||
        a.versionId.localeCompare(b.versionId) ||
        a.chunkStart - b.chunkStart,
    )
    .slice(0, limit);
}
