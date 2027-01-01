import 'server-only';

// J11 `embedding_index` 문서 소스(09 1.11, 07 5.7). 승인본 읽기와 청크 교체만 맡는다. 임베딩 계산은 핸들러가 한다.
// 교체는 소스별 advisory lock 안에서 승인 버전을 다시 확인하고, 대체됐으면 저장하지 않는다(09 4장 C9).
import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { documentChunks, documents, documentVersions } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { type SectionChunk, splitMarkdownChunks } from '@/lib/text-chunks';

// 09 1.11 다중 INSERT는 5,000행 단위지만, 청크 행은 14열 + 384차원 벡터라 pg 파라미터 한도(65,535)와
// 쿼리 크기를 생각해 1,000행 단위로 넣는다(D-730).
const INSERT_BATCH_ROWS = 1000;

export interface DocumentIndexRef {
  sourceId: string;
  versionId: string;
}

export interface DocumentIndexSource {
  projectId: string;
  documentId: string;
  docType: DocumentType;
  versionId: string;
  chunks: SectionChunk[];
  // versionId가 문서의 현재 approved_version_id가 아니다(09 1.11 대체된 버전)
  superseded: boolean;
}

export interface DocumentTextSource {
  projectId: string;
  documentId: string;
  docType: DocumentType;
  versionId: string;
  // 승인본 원문(J10 정규화 입력)
  content: string;
  // versionId가 문서의 현재 approved_version_id가 아니다(09 1.11 대체된 버전)
  superseded: boolean;
}

// 버전이 그 문서의 것이 아니거나 없으면 null이다. J10 `text_index`는 원문을 그대로 쓴다.
export async function loadDocumentTextSource(
  db: DbOrTx,
  ownerId: string,
  { sourceId, versionId }: DocumentIndexRef,
): Promise<DocumentTextSource | null> {
  const [row] = await scoped(db, ownerId)
    .select({
      projectId: documents.projectId,
      docType: documents.type,
      approvedVersionId: documents.approvedVersionId,
      content: documentVersions.content,
    })
    .from(documents, eq(documents.id, sourceId))
    .innerJoin(
      documentVersions,
      ownedBy(
        documentVersions,
        ownerId,
        eq(documentVersions.id, versionId),
        eq(documentVersions.documentId, documents.id),
      ),
    );
  if (row === undefined) return null;
  return {
    projectId: row.projectId,
    documentId: sourceId,
    docType: row.docType,
    versionId,
    content: row.content,
    superseded: row.approvedVersionId !== versionId,
  };
}

// J11은 승인본을 600자 청크로 나눠 쓴다.
export async function loadDocumentIndexSource(
  db: DbOrTx,
  ownerId: string,
  ref: DocumentIndexRef,
): Promise<DocumentIndexSource | null> {
  const source = await loadDocumentTextSource(db, ownerId, ref);
  if (source === null) return null;
  const { content, ...rest } = source;
  return { ...rest, chunks: splitMarkdownChunks(content) };
}

export interface EmbeddedChunk extends SectionChunk {
  embedding: number[];
}

export interface ReplaceDocumentChunksInput {
  ownerId: string;
  source: DocumentIndexSource;
  chunks: EmbeddedChunk[];
  embeddingModel: string;
  now: Date;
}

export type ReplaceDocumentChunksResult =
  { kind: 'saved'; chunks: number } | { kind: 'superseded' };

// 같은 소스의 색인 작업끼리 직렬화한다(09 4장 C9). J10과 같은 키를 쓴다.
export async function lockIndexSource(tx: Tx, sourceId: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`index:${sourceId}`}, 0))`);
}

// 소스 잠금 뒤 저장 직전 대체 여부를 다시 본다(09 1.11 "저장 트랜잭션에서").
export async function isApprovedDocumentVersion(
  tx: Tx,
  ownerId: string,
  documentId: string,
  versionId: string,
): Promise<boolean> {
  const [current] = await scoped(tx, ownerId)
    .select({ approvedVersionId: documents.approvedVersionId })
    .from(documents, eq(documents.id, documentId));
  return current?.approvedVersionId === versionId;
}

// 코퍼스 = 현재 승인본(07 5.7 갱신 규칙): 그 문서의 청크를 모두 지우고 새 승인본 청크를 넣는다.
export async function replaceDocumentChunks(
  tx: Tx,
  { ownerId, source, chunks, embeddingModel, now }: ReplaceDocumentChunksInput,
): Promise<ReplaceDocumentChunksResult> {
  await lockIndexSource(tx, source.documentId);
  if (!(await isApprovedDocumentVersion(tx, ownerId, source.documentId, source.versionId))) {
    return { kind: 'superseded' };
  }

  await tx
    .delete(documentChunks)
    .where(ownedBy(documentChunks, ownerId, eq(documentChunks.documentId, source.documentId)));
  const rows = chunks.map((chunk, chunkIndex) => ({
    id: uuidv7(),
    ownerId,
    projectId: source.projectId,
    documentId: source.documentId,
    documentVersionId: source.versionId,
    documentType: source.docType,
    chunkIndex,
    section: chunk.section,
    startOffset: chunk.start,
    endOffset: chunk.end,
    content: chunk.content,
    embedding: chunk.embedding,
    embeddingModel,
    createdAt: now,
  }));
  for (let i = 0; i < rows.length; i += INSERT_BATCH_ROWS) {
    await tx.insert(documentChunks).values(rows.slice(i, i + INSERT_BATCH_ROWS));
  }
  return { kind: 'saved', chunks: rows.length };
}
