import 'server-only';

// 텍스트 유사도 SQL 코퍼스(06 FR-440·FR-441, 07 5.21·5.22, 09 3.4). TextCorpus 포트의 운영 구현이다.
// 같은 소유자의 text_shingles만 본다(lookup 인덱스 owner_id, hash). 출처 원문은 버전 테이블에서 읽는다(FR-441 4단계).
import { and, eq, inArray, max, ne, notInArray, or, sql, sum } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import {
  documents,
  documentVersions,
  episodes,
  episodeVersions,
  jobs,
  projects,
  textIndexSources,
  textShingles,
} from '@/db/schema';
import type { CopyrightTargetType } from '@/db/schema/enums';
import type { CorpusSnapshot } from '@/db/schema/json-types';

import type { CorpusSourceText, ShingleHit, TextCorpus } from './text-similarity';

// 해시·제외 목록을 IN 파라미터로 넘기므로 pg 파라미터 한도(65,535) 안에서 나눠 조회한다.
const HASH_BATCH = 5000;

export function createSqlTextCorpus(db: DbOrTx, ownerId: string): TextCorpus {
  return {
    async findHits({ hashes, excludeSourceVersionIds }) {
      const hits: ShingleHit[] = [];
      const excluded =
        excludeSourceVersionIds.length === 0
          ? undefined
          : notInArray(textShingles.sourceVersionId, [...excludeSourceVersionIds]);
      for (let i = 0; i < hashes.length; i += HASH_BATCH) {
        const rows = await scoped(db, ownerId)
          .select({
            sourceVersionId: textShingles.sourceVersionId,
            projectId: textShingles.projectId,
            sourceType: textShingles.sourceType,
            normalizedOffset: textShingles.normalizedOffset,
            hash: textShingles.hash,
          })
          .from(
            textShingles,
            inArray(textShingles.hash, hashes.slice(i, i + HASH_BATCH)),
            excluded,
          );
        hits.push(...rows);
      }
      return hits;
    },

    async loadSources(sourceVersionIds) {
      if (sourceVersionIds.length === 0) return [];
      const ids = [...sourceVersionIds];
      const docs = await scoped(db, ownerId)
        .select({
          sourceVersionId: textIndexSources.sourceVersionId,
          projectId: textIndexSources.projectId,
          text: documentVersions.content,
          versionNo: documentVersions.versionNo,
          docType: documents.type,
          projectTitle: projects.title,
        })
        .from(
          textIndexSources,
          inArray(textIndexSources.sourceVersionId, ids),
          eq(textIndexSources.sourceType, 'document'),
        )
        .innerJoin(
          documentVersions,
          ownedBy(
            documentVersions,
            ownerId,
            eq(documentVersions.id, textIndexSources.sourceVersionId),
          ),
        )
        .innerJoin(
          documents,
          ownedBy(documents, ownerId, eq(documents.id, documentVersions.documentId)),
        )
        .innerJoin(
          projects,
          ownedBy(projects, ownerId, eq(projects.id, textIndexSources.projectId)),
        );
      // 06 FR-440: discarded 회차는 코퍼스에 넣지 않는다.
      const eps = await scoped(db, ownerId)
        .select({
          sourceVersionId: textIndexSources.sourceVersionId,
          projectId: textIndexSources.projectId,
          text: episodeVersions.body,
          versionNo: episodeVersions.versionNo,
          episodeNumber: episodes.number,
          projectTitle: projects.title,
        })
        .from(
          textIndexSources,
          inArray(textIndexSources.sourceVersionId, ids),
          eq(textIndexSources.sourceType, 'episode'),
        )
        .innerJoin(
          episodeVersions,
          ownedBy(
            episodeVersions,
            ownerId,
            eq(episodeVersions.id, textIndexSources.sourceVersionId),
          ),
        )
        .innerJoin(
          episodes,
          ownedBy(
            episodes,
            ownerId,
            eq(episodes.id, episodeVersions.episodeId),
            ne(episodes.status, 'discarded'),
          ),
        )
        .innerJoin(
          projects,
          ownedBy(projects, ownerId, eq(projects.id, textIndexSources.projectId)),
        );
      return [
        ...docs.map((row): CorpusSourceText => ({
          ...row,
          sourceType: 'document',
          episodeNumber: null,
        })),
        ...eps.map((row): CorpusSourceText => ({
          ...row,
          sourceType: 'episode',
          docType: null,
        })),
      ];
    },
  };
}

// 06 FR-441 항목 결과 corpus(검사 시점 색인 규모). 대상의 비교 범위(FR-440 표) 안의 색인만 센다.
export async function loadCorpusSnapshot(
  db: DbOrTx,
  ownerId: string,
  target: {
    projectId: string;
    targetType: CopyrightTargetType;
    excludeSourceVersionIds: readonly string[];
  },
): Promise<CorpusSnapshot> {
  const inScope = or(
    ne(textIndexSources.projectId, target.projectId),
    target.targetType === 'episode' ? eq(textIndexSources.sourceType, 'episode') : sql`false`,
  );
  const rows = await scoped(db, ownerId)
    .select({
      sourceType: textIndexSources.sourceType,
      sources: sql<number>`count(*)::int`,
      shingleRows: sum(textIndexSources.shingleCount).mapWith(Number),
      indexedUntil: max(textIndexSources.indexedAt),
    })
    .from(
      textIndexSources,
      inScope,
      target.excludeSourceVersionIds.length === 0
        ? undefined
        : notInArray(textIndexSources.sourceVersionId, [...target.excludeSourceVersionIds]),
    )
    .groupBy(textIndexSources.sourceType);
  const snapshot: CorpusSnapshot = {
    documents: 0,
    episodes: 0,
    shingleRows: 0,
    indexedUntil: null,
  };
  for (const row of rows) {
    if (row.sourceType === 'document') snapshot.documents = row.sources;
    else snapshot.episodes = row.sources;
    snapshot.shingleRows += row.shingleRows;
    const at = row.indexedUntil?.toISOString() ?? null;
    if (at !== null && (snapshot.indexedUntil === null || at > snapshot.indexedUntil)) {
      snapshot.indexedUntil = at;
    }
  }
  return snapshot;
}

// 09 3.4 색인 대기 대상: 같은 소유자의 활성 J10(queued/running). 값은 색인할 소스 버전 ID(jobs.target_id)다.
export async function findPendingTextIndexSourceIds(
  db: DbOrTx,
  ownerId: string,
): Promise<string[]> {
  const rows = await scoped(db, ownerId)
    .select({ targetId: jobs.targetId })
    .from(jobs, and(eq(jobs.type, 'text_index'), inArray(jobs.status, ['queued', 'running'])));
  return [...new Set(rows.map((row) => row.targetId))].sort();
}
