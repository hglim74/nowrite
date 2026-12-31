// 기획 문서·문서 버전·문서 청크 테이블(07 5.5~5.7, 형식 12.2, 파일 위치 12.1).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, emptyJsonbArray, sha256Check, updatedAt } from './columns';
import {
  createdByEnum,
  documentStatusEnum,
  documentTypeEnum,
  documentVersionSourceEnum,
  staleReasonEnum,
} from './enums';
import { jobs } from './jobs';
import type { DocumentBasis, InputFilterResult, StructureWarning } from './json-types';
import { projects } from './projects';

// 07 5.5. 프로젝트당 6행인 상태 행.
// 순환 FK(documents ↔ document_versions)는 documents(버전 null) → document_versions → UPDATE 순서로 넣어
// DEFERRABLE이 필요 없다.
export const documents = pgTable(
  'documents',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    type: documentTypeEnum().notNull(),
    status: documentStatusEnum().notNull().default('draft'),
    currentVersionId: uuid(),
    approvedVersionId: uuid(),
    approvedContentHash: text(),
    basis: jsonb().$type<DocumentBasis>(),
    checkEntry: documentStatusEnum(),
    staleReason: staleReasonEnum(),
    staleSourceDocumentType: documentTypeEnum(),
    // FK plan_revisions(id) RESTRICT는 0004 custom 마이그레이션이 붙인다(D-543, 파일 순환 회피)
    staleSourcePlanRevisionId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('documents_project_type_uq').on(t.projectId, t.type),
    index('documents_project_status_idx').on(t.projectId, t.status),
    foreignKey({
      name: 'documents_current_version_fk',
      columns: [t.currentVersionId, t.id],
      foreignColumns: [documentVersions.id, documentVersions.documentId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'documents_approved_version_fk',
      columns: [t.approvedVersionId, t.id],
      foreignColumns: [documentVersions.id, documentVersions.documentId],
    }).onDelete('restrict'),
    check(
      'documents_check_entry_ck',
      sql`${t.checkEntry} IS NULL OR ${t.checkEntry} IN ('draft','stale')`,
    ),
    check(
      'documents_check_entry_required_ck',
      sql`${t.status} <> 'copyright_check' OR ${t.checkEntry} IS NOT NULL`,
    ),
    // 02 2.1: approved·stale의 현재 버전 = 승인 버전
    check(
      'documents_approved_current_ck',
      sql`${t.status} NOT IN ('approved','stale') OR (${t.approvedVersionId} IS NOT NULL AND ${t.currentVersionId} = ${t.approvedVersionId})`,
    ),
    check(
      'documents_approved_pair_ck',
      sql`(${t.approvedVersionId} IS NULL) = (${t.approvedContentHash} IS NULL)`,
    ),
    check('documents_approved_content_hash_ck', sha256Check(t.approvedContentHash)),
    check('documents_stale_reason_ck', sql`${t.status} <> 'stale' OR ${t.staleReason} IS NOT NULL`),
    check(
      'documents_stale_source_document_ck',
      sql`COALESCE(${t.staleReason} = 'upstream_changed', false) = (${t.staleSourceDocumentType} IS NOT NULL)`,
    ),
    check(
      'documents_stale_source_plan_revision_ck',
      sql`COALESCE(${t.staleReason} = 'plan_revision', false) = (${t.staleSourcePlanRevisionId} IS NOT NULL)`,
    ),
    check(
      'documents_current_version_required_ck',
      sql`${t.status} NOT IN ('copyright_check','in_review','approved','blocked','stale') OR ${t.currentVersionId} IS NOT NULL`,
    ),
  ],
);

// 07 5.6. append-only라 updated_at이 없다(트리거 forbid_update_delete는 T-105).
export const documentVersions = pgTable(
  'document_versions',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    documentId: uuid()
      .notNull()
      .references((): AnyPgColumn => documents.id, { onDelete: 'restrict' }),
    // documents.type 비정규화(코퍼스·청크 질의용)
    documentType: documentTypeEnum().notNull(),
    versionNo: integer().notNull(),
    content: text().notNull(),
    contentHash: text().notNull(),
    charCount: integer().notNull(),
    createdBy: createdByEnum().notNull(),
    source: documentVersionSourceEnum().notNull(),
    instruction: text(),
    revertedFromVersionId: uuid().references((): AnyPgColumn => documentVersions.id, {
      onDelete: 'restrict',
    }),
    basisSnapshot: jsonb().$type<DocumentBasis>(),
    // FK jobs(id) RESTRICT: T-104(D-409)
    jobId: uuid().references(() => jobs.id, { onDelete: 'restrict' }),
    model: text(),
    structureWarnings: jsonb().$type<StructureWarning[]>().notNull().default(emptyJsonbArray),
    inputFilterResult: jsonb().$type<InputFilterResult>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('document_versions_doc_no_uq').on(t.documentId, t.versionNo),
    // documents 복합 FK 대상. FK보다 먼저 있어야 하므로 CREATE TABLE 안의 UNIQUE 제약으로 둔다(D-420)
    unique('document_versions_id_doc_uq').on(t.id, t.documentId),
    index('document_versions_hash_idx').on(t.documentId, t.contentHash),
    check('document_versions_content_len_ck', sql`char_length(${t.content}) <= 200000`),
    check('document_versions_instruction_len_ck', sql`char_length(${t.instruction}) <= 4000`),
    check('document_versions_version_no_ck', sql`${t.versionNo} >= 1`),
    check('document_versions_char_count_ck', sql`${t.charCount} >= 0`),
    check('document_versions_hash_ck', sha256Check(t.contentHash)),
    check(
      'document_versions_revert_ck',
      sql`(${t.source} = 'revert') = (${t.revertedFromVersionId} IS NOT NULL)`,
    ),
    check(
      'document_versions_ai_created_by_ck',
      sql`${t.source} NOT IN ('ai_generate','ai_revise') OR ${t.createdBy} = 'ai'`,
    ),
    check(
      'document_versions_human_created_by_ck',
      sql`${t.source} <> 'human_edit' OR ${t.createdBy} = 'human'`,
    ),
    check(
      'document_versions_job_id_ck',
      sql`${t.source} NOT IN ('ai_generate','ai_revise') OR ${t.jobId} IS NOT NULL`,
    ),
  ],
);

// 07 5.7. 승인본 임베딩 청크(파생 색인). 승인 후 embedding_index 작업이 갈아 끼운다.
export const documentChunks = pgTable(
  'document_chunks',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: 'restrict' }),
    documentVersionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'restrict' }),
    documentType: documentTypeEnum().notNull(),
    chunkIndex: integer().notNull(),
    section: text().notNull(),
    // 원문 코드포인트 오프셋 [start, end)
    startOffset: integer().notNull(),
    endOffset: integer().notNull(),
    content: text().notNull(),
    embedding: vector({ dimensions: 384 }).notNull(),
    embeddingModel: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('document_chunks_version_idx').on(t.documentVersionId, t.chunkIndex),
    index('document_chunks_project_idx').on(t.projectId, t.documentType),
    index('document_chunks_owner_idx').on(t.ownerId),
    index('document_chunks_embedding_hnsw')
      .using('hnsw', t.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 }),
    check('document_chunks_content_len_ck', sql`char_length(${t.content}) BETWEEN 1 AND 600`),
    check(
      'document_chunks_offset_ck',
      sql`${t.startOffset} >= 0 AND ${t.endOffset} > ${t.startOffset}`,
    ),
  ],
);
