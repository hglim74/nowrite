// 저작권 보고서·발견 항목·기준값 이력(07 5.18~5.20)과 색인·검색 캐시·내보내기(07 5.21~5.23, 5.25) 테이블.
// 형식 12.2, 파일 위치 12.1. 보고서·발견 항목·기준값 이력은 append-only다. forbid_update_delete 트리거는 T-105가 만든다.
// auth·projects·documents·episodes·jobs만 import한다. projects.input_filter_dismissed_report_id FK는
// 파일 순환을 피하려고 0004 custom 마이그레이션이 붙인다(D-543). approvals가 이 파일을 참조한다.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ownerId, users } from './auth';
import { createdAt, emptyJsonbObject, sha256Check, ts, updatedAt } from './columns';
import { documents, documentVersions } from './documents';
import {
  copyrightItemCodeEnum,
  copyrightTargetTypeEnum,
  copyrightVerdictEnum,
  documentTypeEnum,
  exportFormatEnum,
  exportStatusEnum,
  textSourceTypeEnum,
} from './enums';
import { episodes, episodeVersions } from './episodes';
import { jobs } from './jobs';
import type {
  CopyrightAuthorship,
  CopyrightEngine,
  CopyrightReportItems,
  CopyrightSettingsSnapshot,
  CorpusSnapshot,
  ExternalPlagiarism,
  FindingComparison,
  FindingDetails,
  ReviewLogExportCounts,
  ReviewLogExportFilters,
  WebSearchHit,
} from './json-types';
import { projects, projectSettingsRevisions } from './projects';

// 07 5.18. `CopyrightReport`(06 FR-470). append-only + 해시 체인(9.5).
export const copyrightReports = pgTable(
  'copyright_reports',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    targetType: copyrightTargetTypeEnum().notNull(),
    documentId: uuid().references(() => documents.id, { onDelete: 'restrict' }),
    // 비정규화(subjectKind, 필터)
    documentType: documentTypeEnum(),
    documentVersionId: uuid().references(() => documentVersions.id, { onDelete: 'restrict' }),
    episodeId: uuid().references(() => episodes.id, { onDelete: 'restrict' }),
    // 비정규화(필터 episodeFrom~To)
    episodeNumber: integer(),
    episodeVersionId: uuid().references(() => episodeVersions.id, { onDelete: 'restrict' }),
    // project_input만
    projectSettingsRevisionId: uuid().references(() => projectSettingsRevisions.id, {
      onDelete: 'restrict',
    }),
    // 검사 버전 번호(프로젝트 입력은 rev)
    versionNo: integer().notNull(),
    // 검사 버전 내용 해시(프로젝트 입력은 input_hash). 차단 해시 판정 원천(6.5)
    contentHash: text().notNull(),
    // 프로젝트 입력은 null
    authorship: jsonb().$type<CopyrightAuthorship>(),
    verdict: copyrightVerdictEnum().notNull(),
    // 항목 결과 6개, itemCode 순서 고정
    items: jsonb().$type<CopyrightReportItems>().notNull(),
    findingCountBlock: integer().notNull().default(0),
    findingCountWarn: integer().notNull().default(0),
    findingCountNote: integer().notNull().default(0),
    checkStartedAt: ts().notNull(),
    checkCompletedAt: ts().notNull(),
    engine: jsonb().$type<CopyrightEngine>().notNull(),
    // 판정 기준(검사 등록 시 고정)
    settingsSnapshot: jsonb().$type<CopyrightSettingsSnapshot>().notNull(),
    corpusSnapshot: jsonb().$type<CorpusSnapshot>().notNull(),
    // 06 FR-492
    externalPlagiarism: jsonb()
      .$type<ExternalPlagiarism>()
      .notNull()
      .default(sql`'{"status":"not_checked","provider":"none"}'::jsonb`),
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'restrict' }),
    durationMs: integer().notNull(),
    // 예 "2026-12-28"
    disclaimerVersion: text().notNull(),
    // 9.5
    reportHash: text().notNull(),
    // 같은 프로젝트 직전 보고서 해시(첫 보고서 null)
    prevReportHash: text(),
    createdAt: createdAt(),
  },
  (t) => [
    // G-REPORT 최신 보고서(6.4)
    index('copyright_reports_doc_version_idx').on(
      t.documentVersionId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('copyright_reports_ep_version_idx').on(
      t.episodeVersionId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    // G-NOT-BLOCKED-HASH(6.5)
    index('copyright_reports_doc_block_idx')
      .on(t.documentId, t.contentHash)
      .where(sql`${t.verdict} = 'block'`),
    index('copyright_reports_ep_block_idx')
      .on(t.episodeId, t.contentHash)
      .where(sql`${t.verdict} = 'block'`),
    // 검토 기록 목록·커서
    index('copyright_reports_project_idx').on(
      t.projectId,
      t.createdAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    index('copyright_reports_filter_idx').on(
      t.projectId,
      t.targetType,
      t.verdict,
      t.createdAt.desc().nullsFirst(),
    ),
    index('copyright_reports_doc_type_idx')
      .on(t.projectId, t.documentType)
      .where(sql`${t.documentType} IS NOT NULL`),
    index('copyright_reports_ep_no_idx')
      .on(t.projectId, t.episodeNumber)
      .where(sql`${t.episodeNumber} IS NOT NULL`),
    index('copyright_reports_input_idx')
      .on(t.projectSettingsRevisionId, t.createdAt.desc().nullsFirst())
      .where(sql`${t.targetType} = 'project_input'`),
    // 해시 체인: 프로젝트당 첫 보고서 1개, 체인 분기 금지
    uniqueIndex('copyright_reports_report_hash_uq').on(t.reportHash),
    uniqueIndex('copyright_reports_chain_head_uq')
      .on(t.projectId)
      .where(sql`${t.prevReportHash} IS NULL`),
    uniqueIndex('copyright_reports_chain_prev_uq')
      .on(t.prevReportHash)
      .where(sql`${t.prevReportHash} IS NOT NULL`),
    check(
      'copyright_reports_document_ck',
      sql`${t.targetType} <> 'document' OR (${t.documentId} IS NOT NULL AND ${t.documentType} IS NOT NULL AND ${t.documentVersionId} IS NOT NULL AND ${t.episodeId} IS NULL AND ${t.projectSettingsRevisionId} IS NULL)`,
    ),
    check(
      'copyright_reports_episode_ck',
      sql`${t.targetType} <> 'episode' OR (${t.episodeId} IS NOT NULL AND ${t.episodeNumber} IS NOT NULL AND ${t.episodeVersionId} IS NOT NULL AND ${t.documentId} IS NULL AND ${t.projectSettingsRevisionId} IS NULL)`,
    ),
    check(
      'copyright_reports_project_input_ck',
      sql`${t.targetType} <> 'project_input' OR (${t.projectSettingsRevisionId} IS NOT NULL AND ${t.documentId} IS NULL AND ${t.episodeId} IS NULL)`,
    ),
    check(
      'copyright_reports_items_ck',
      sql`jsonb_typeof(${t.items}) = 'array' AND jsonb_array_length(${t.items}) = 6`,
    ),
    check('copyright_reports_check_time_ck', sql`${t.checkCompletedAt} >= ${t.checkStartedAt}`),
    check('copyright_reports_duration_ck', sql`${t.durationMs} >= 0`),
    check(
      'copyright_reports_block_count_ck',
      sql`${t.verdict} <> 'block' OR ${t.findingCountBlock} >= 1`,
    ),
    // D-546 해시 형식
    check('copyright_reports_content_hash_ck', sha256Check(t.contentHash)),
    check('copyright_reports_report_hash_ck', sha256Check(t.reportHash)),
    check('copyright_reports_prev_report_hash_ck', sha256Check(t.prevReportHash)),
  ],
);

// 07 5.19. `CopyrightFinding`(06 FR-470). append-only. 보고서와 같은 트랜잭션에서 INSERT.
export const copyrightFindings = pgTable(
  'copyright_findings',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    reportId: uuid()
      .notNull()
      .references(() => copyrightReports.id, { onDelete: 'restrict' }),
    itemCode: copyrightItemCodeEnum().notNull(),
    // 보고서 안 순서(0부터). 해시 직렬화 순서
    ordinal: integer().notNull(),
    // pass = note
    verdict: copyrightVerdictEnum().notNull(),
    // 대상 텍스트 코드포인트 [start, end). 위치 못 찾으면 null
    spanStart: integer(),
    spanEnd: integer(),
    // 회차만(06 FR-403)
    segmentIndex: integer(),
    segmentStart: integer(),
    segmentEnd: integer(),
    // 문서만, 속한 H2 제목
    section: text(),
    // 프로젝트 입력만(title·keywords·forbiddenElements·ideaMemo)
    field: text(),
    excerpt: text(),
    unlocated: boolean().notNull().default(false),
    occurrences: integer().notNull().default(1),
    // 규칙 ID 포함
    evidence: text().notNull(),
    comparison: jsonb().$type<FindingComparison>(),
    // 항목별 구조화 필드
    details: jsonb().$type<FindingDetails>().notNull().default(emptyJsonbObject),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('copyright_findings_report_uq').on(t.reportId, t.ordinal),
    index('copyright_findings_project_item_idx').on(t.projectId, t.itemCode, t.verdict),
    check(
      'copyright_findings_span_pair_ck',
      sql`(${t.spanStart} IS NULL) = (${t.spanEnd} IS NULL)`,
    ),
    check(
      'copyright_findings_span_order_ck',
      sql`${t.spanStart} IS NULL OR ${t.spanEnd} > ${t.spanStart}`,
    ),
    check('copyright_findings_unlocated_ck', sql`${t.unlocated} = (${t.spanStart} IS NULL)`),
    check('copyright_findings_excerpt_len_ck', sql`char_length(${t.excerpt}) <= 200`),
    check('copyright_findings_evidence_len_ck', sql`char_length(${t.evidence}) BETWEEN 1 AND 1000`),
    check('copyright_findings_occurrences_ck', sql`${t.occurrences} >= 1`),
  ],
);

// 07 5.20. 텍스트 유사도 기준값 변경 이력(06 FR-442, D-85). append-only.
export const copyrightSettingsHistory = pgTable(
  'copyright_settings_history',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    // 변경 전 값
    warnBefore: integer().notNull(),
    blockBefore: integer().notNull(),
    // 변경 후 값
    warnAfter: integer().notNull(),
    blockAfter: integer().notNull(),
    changedBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    changedAt: ts().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index('copyright_settings_history_project_idx').on(
      t.projectId,
      t.changedAt.desc().nullsFirst(),
    ),
    check(
      'copyright_settings_history_after_range_ck',
      sql`${t.warnAfter} BETWEEN 20 AND 200 AND ${t.blockAfter} BETWEEN 21 AND 1000 AND ${t.warnAfter} < ${t.blockAfter}`,
    ),
    check(
      'copyright_settings_history_changed_ck',
      sql`(${t.warnBefore}, ${t.blockBefore}) <> (${t.warnAfter}, ${t.blockAfter})`,
    ),
  ],
);

// 07 5.21. shingle 색인에 들어간 출처 버전 목록(06 FR-440). 파생 색인.
export const textIndexSources = pgTable(
  'text_index_sources',
  {
    // document_versions.id 또는 episode_versions.id(다형이라 FK 없음)
    sourceVersionId: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    sourceType: textSourceTypeEnum().notNull(),
    // 문서만
    documentId: uuid().references(() => documents.id, { onDelete: 'restrict' }),
    // 회차만
    episodeId: uuid().references(() => episodes.id, { onDelete: 'restrict' }),
    shingleCount: integer().notNull(),
    // normalize.ts의 버전 상수. 바뀌면 전체 재색인
    normalizerVersion: text().notNull(),
    indexedAt: ts().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index('text_index_sources_owner_idx').on(t.ownerId, t.projectId, t.sourceType),
    index('text_index_sources_document_idx').on(t.documentId),
    check(
      'text_index_sources_document_ck',
      sql`(${t.sourceType} = 'document') = (${t.documentId} IS NOT NULL)`,
    ),
    check(
      'text_index_sources_episode_ck',
      sql`(${t.sourceType} = 'episode') = (${t.episodeId} IS NOT NULL)`,
    ),
  ],
);

// 07 5.22. 20자 shingle 해시 색인(06 FR-440, D-29). 파생 대량 행이라 복합 PK, created_at 없음(D-99).
// text_shingles_lookup_idx(owner_id, hash) INCLUDE (…)는 drizzle 빌더에 INCLUDE가 없어
// 0004 custom 마이그레이션이 만든다(D-544).
export const textShingles = pgTable(
  'text_shingles',
  {
    sourceVersionId: uuid()
      .notNull()
      .references(() => textIndexSources.sourceVersionId, { onDelete: 'cascade' }),
    // 정규화 텍스트 안 shingle 시작 위치
    normalizedOffset: integer().notNull(),
    // 코퍼스 범위 필터(같은 소유자)
    ownerId: ownerId(),
    // 같은/다른 프로젝트 구분. 07 5.22 표대로 FK 없음(D-547)
    projectId: uuid().notNull(),
    sourceType: textSourceTypeEnum().notNull(),
    // xxHash64를 signed 64비트로 재해석(D-99)
    hash: bigint({ mode: 'bigint' }).notNull(),
  },
  (t) => [
    primaryKey({ name: 'text_shingles_pkey', columns: [t.sourceVersionId, t.normalizedOffset] }),
  ],
);

// 07 5.23. 고유명사 웹 검색 결과 캐시(06 FR-421). 파생 캐시. 이름은 07 표기 그대로(D-548).
export const properNounSearchCache = pgTable(
  'proper_noun_search_cache',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    // WebSearchProvider.name(예 claude)
    provider: text().notNull(),
    normalizedName: text().notNull(),
    // 실제 질의 문자열
    query: text().notNull(),
    results: jsonb().$type<WebSearchHit[]>().notNull(),
    fetchedAt: ts().notNull(),
    // fetched_at + COPYRIGHT_SEARCH_CACHE_DAYS
    expiresAt: ts().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('proper_noun_cache_uq').on(t.ownerId, t.provider, t.normalizedName, t.query),
    index('proper_noun_cache_expires_idx').on(t.expiresAt),
  ],
);

// 07 5.25. 검토 기록 내보내기 파일(06 FR-481, D-88). 운영 행.
export const reviewLogExports = pgTable(
  'review_log_exports',
  {
    // exportId
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'restrict' }),
    format: exportFormatEnum().notNull(),
    // 06 FR-480 필터
    filters: jsonb().$type<ReviewLogExportFilters>().notNull().default(emptyJsonbObject),
    includeContent: boolean().notNull().default(false),
    status: exportStatusEnum().notNull().default('pending'),
    // nowrite-review-log-{projectId}-{YYYYMMDDHHmmss}.json 또는 .zip
    fileName: text(),
    // 서버 파일 경로
    filePath: text(),
    sha256: text(),
    // ≤ 200MB라 number로 충분(D-547)
    bytes: bigint({ mode: 'number' }),
    // 매니페스트 counts
    counts: jsonb().$type<ReviewLogExportCounts>(),
    completedAt: ts(),
    // completed_at + 24시간
    expiresAt: ts(),
    // 정리 작업이 파일을 지운 시각
    fileDeletedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('review_log_exports_project_idx').on(t.projectId, t.createdAt.desc().nullsFirst()),
    index('review_log_exports_expiry_idx')
      .on(t.expiresAt)
      .where(sql`${t.fileDeletedAt} IS NULL`),
    check(
      'review_log_exports_ready_ck',
      sql`(${t.status} = 'ready') = (${t.filePath} IS NOT NULL AND ${t.sha256} IS NOT NULL AND ${t.completedAt} IS NOT NULL AND ${t.expiresAt} IS NOT NULL)`,
    ),
    check('review_log_exports_bytes_ck', sql`${t.bytes} IS NULL OR ${t.bytes} <= 209715200`),
    // D-546 해시 형식
    check('review_log_exports_sha256_ck', sha256Check(t.sha256)),
  ],
);
