// 회차·비트 버전·본문 버전·청크·일관성 검사 결과 테이블(07 5.9~5.13, 형식 12.2, 파일 위치 12.1·D-437).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, emptyJsonbArray, sha256Check, ts, updatedAt } from './columns';
import {
  beatsVersionSourceEnum,
  consistencyStatusEnum,
  createdByEnum,
  episodeStatusEnum,
  episodeVersionSourceEnum,
} from './enums';
import type {
  Beat,
  BeatsBasisSnapshot,
  BeatWarning,
  ConsistencyFinding,
  ContextManifest,
  EpisodeBasisSnapshot,
  EpisodeResetReason,
  InputFilterResult,
  LengthAdjustments,
  LengthResult,
} from './json-types';
import { jobs } from './jobs';
import { planRevisions } from './plan-revisions';
import { projects } from './projects';

// 07 5.9. 상태 행(pending만 DELETE 가능, 트리거 episodes_delete_guard는 T-105).
// 순환 FK(episodes ↔ 버전 테이블)는 episodes(버전 null) → 버전 → UPDATE 순서로 넣어
// DEFERRABLE이 필요 없다.
export const episodes = pgTable(
  'episodes',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    number: integer().notNull(),
    status: episodeStatusEnum().notNull().default('pending'),
    preJobStatus: episodeStatusEnum(),
    currentBeatsVersionId: uuid(),
    currentVersionId: uuid(),
    lockedVersionId: uuid(),
    lockedAt: ts(),
    resetReason: jsonb().$type<EpisodeResetReason>(),
    discardedAt: ts(),
    // FK plan_revisions(id) RESTRICT: T-104(D-435)
    discardedByPlanRevisionId: uuid().references(() => planRevisions.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // 02 TE-19, 05 AC-362-2: 같은 번호의 discarded 행과 활성 행 공존 허용
    uniqueIndex('episodes_project_number_active_uq')
      .on(t.projectId, t.number)
      .where(sql`${t.status} <> 'discarded'`),
    // 02 5.1: 진행 중 회차는 프로젝트에 최대 1개
    uniqueIndex('episodes_one_in_progress_uq')
      .on(t.projectId)
      .where(sql`${t.status} NOT IN ('pending','locked','discarded')`),
    index('episodes_project_status_idx').on(t.projectId, t.status),
    index('episodes_project_number_idx').on(t.projectId, t.number),
    foreignKey({
      name: 'episodes_current_beats_version_fk',
      columns: [t.currentBeatsVersionId, t.id],
      foreignColumns: [episodeBeatsVersions.id, episodeBeatsVersions.episodeId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'episodes_current_version_fk',
      columns: [t.currentVersionId, t.id],
      foreignColumns: [episodeVersions.id, episodeVersions.episodeId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'episodes_locked_version_fk',
      columns: [t.lockedVersionId, t.id],
      foreignColumns: [episodeVersions.id, episodeVersions.episodeId],
    }).onDelete('restrict'),
    check('episodes_number_ck', sql`${t.number} >= 1`),
    check(
      'episodes_locked_ck',
      sql`(${t.status} = 'locked') = (${t.lockedAt} IS NOT NULL AND ${t.lockedVersionId} IS NOT NULL)`,
    ),
    check(
      'episodes_locked_current_ck',
      sql`${t.status} <> 'locked' OR ${t.lockedVersionId} = ${t.currentVersionId}`,
    ),
    check(
      'episodes_generating_ck',
      sql`(${t.status} = 'generating') = (${t.preJobStatus} IS NOT NULL)`,
    ),
    check(
      'episodes_pre_job_status_ck',
      sql`${t.preJobStatus} IS NULL OR ${t.preJobStatus} IN ('beats_approved','in_review','editing','blocked')`,
    ),
    check(
      'episodes_discarded_ck',
      sql`(${t.status} = 'discarded') = (${t.discardedAt} IS NOT NULL)`,
    ),
    check(
      'episodes_pending_versions_ck',
      sql`${t.status} <> 'pending' OR (${t.currentBeatsVersionId} IS NULL AND ${t.currentVersionId} IS NULL)`,
    ),
    check(
      'episodes_beats_required_ck',
      sql`${t.status} = 'pending' OR ${t.currentBeatsVersionId} IS NOT NULL`,
    ),
    check(
      'episodes_current_version_required_ck',
      sql`${t.status} NOT IN ('checking','in_review','editing','blocked','locked') OR ${t.currentVersionId} IS NOT NULL`,
    ),
  ],
);

// 07 5.10. append-only라 updated_at이 없다(트리거 forbid_update_delete는 T-105).
// 비트 3~6개 조건은 저장 제약이 아니다(G-BEATS가 승인·생성에서 검사, 04 FR-210).
export const episodeBeatsVersions = pgTable(
  'episode_beats_versions',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    episodeId: uuid()
      .notNull()
      .references((): AnyPgColumn => episodes.id, { onDelete: 'restrict' }),
    versionNo: integer().notNull(),
    beats: jsonb().$type<Beat[]>().notNull(),
    beatCount: smallint().notNull(),
    contentHash: text().notNull(),
    createdBy: createdByEnum().notNull(),
    source: beatsVersionSourceEnum().notNull(),
    instruction: text(),
    warnings: jsonb().$type<BeatWarning[]>().notNull().default(emptyJsonbArray),
    basisSnapshot: jsonb().$type<BeatsBasisSnapshot>(),
    // FK jobs(id) RESTRICT: T-104(D-435)
    jobId: uuid().references(() => jobs.id, { onDelete: 'restrict' }),
    model: text(),
    inputFilterResult: jsonb().$type<InputFilterResult>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('episode_beats_versions_ep_no_uq').on(t.episodeId, t.versionNo),
    // 복합 FK 대상. FK보다 먼저 있어야 하므로 CREATE TABLE 안의 UNIQUE 제약으로 둔다(D-420·D-438)
    unique('episode_beats_versions_id_ep_uq').on(t.id, t.episodeId),
    check('episode_beats_versions_beat_count_ck', sql`${t.beatCount} BETWEEN 1 AND 10`),
    check(
      'episode_beats_versions_beats_ck',
      sql`jsonb_typeof(${t.beats}) = 'array' AND jsonb_array_length(${t.beats}) = ${t.beatCount}`,
    ),
    check(
      'episode_beats_versions_ai_created_by_ck',
      sql`${t.source} <> 'ai_generate' OR ${t.createdBy} = 'ai'`,
    ),
    check(
      'episode_beats_versions_job_id_ck',
      sql`${t.source} <> 'ai_generate' OR ${t.jobId} IS NOT NULL`,
    ),
    check(
      'episode_beats_versions_human_created_by_ck',
      sql`${t.source} <> 'human_edit' OR ${t.createdBy} = 'human'`,
    ),
    check('episode_beats_versions_hash_ck', sha256Check(t.contentHash)),
    check('episode_beats_versions_instruction_len_ck', sql`char_length(${t.instruction}) <= 4000`),
    check('episode_beats_versions_version_no_ck', sql`${t.versionNo} >= 1`),
  ],
);

// 07 5.11. append-only라 updated_at이 없다(트리거 forbid_update_delete는 T-105).
// 구간 수 = 비트 수는 다른 테이블 값이라 CHECK가 아닌 insertEpisodeVersion()이 검사한다.
export const episodeVersions = pgTable(
  'episode_versions',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    episodeId: uuid()
      .notNull()
      .references((): AnyPgColumn => episodes.id, { onDelete: 'restrict' }),
    versionNo: integer().notNull(),
    beatsVersionId: uuid().notNull(),
    segments: text().array().notNull(),
    // segments.join("\n\n")는 joinSegments() 한 곳에서만 만든다(D-97)
    body: text().notNull(),
    contentHash: text().notNull(),
    charCount: integer().notNull(),
    segmentCharCounts: integer().array().notNull(),
    lengthResult: jsonb().$type<LengthResult>().notNull(),
    createdBy: createdByEnum().notNull(),
    source: episodeVersionSourceEnum().notNull(),
    beatIndex: smallint(),
    instruction: text(),
    beatTargets: integer().array(),
    basisSnapshot: jsonb().$type<EpisodeBasisSnapshot>(),
    contextManifest: jsonb().$type<ContextManifest>(),
    lengthAdjustments: jsonb().$type<LengthAdjustments>(),
    revertedFromVersionId: uuid().references((): AnyPgColumn => episodeVersions.id, {
      onDelete: 'restrict',
    }),
    // FK jobs(id) RESTRICT: T-104(D-435)
    jobId: uuid().references(() => jobs.id, { onDelete: 'restrict' }),
    model: text(),
    inputFilterResult: jsonb().$type<InputFilterResult>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('episode_versions_ep_no_uq').on(t.episodeId, t.versionNo),
    // 복합 FK 대상(D-420·D-438)
    unique('episode_versions_id_ep_uq').on(t.id, t.episodeId),
    index('episode_versions_hash_idx').on(t.episodeId, t.contentHash),
    foreignKey({
      name: 'episode_versions_beats_version_fk',
      columns: [t.beatsVersionId, t.episodeId],
      foreignColumns: [episodeBeatsVersions.id, episodeBeatsVersions.episodeId],
    }).onDelete('restrict'),
    check('episode_versions_body_len_ck', sql`char_length(${t.body}) <= 30000`),
    check('episode_versions_version_no_ck', sql`${t.versionNo} >= 1`),
    check('episode_versions_segments_ck', sql`cardinality(${t.segments}) BETWEEN 1 AND 10`),
    check(
      'episode_versions_segment_char_counts_ck',
      sql`cardinality(${t.segments}) = cardinality(${t.segmentCharCounts})`,
    ),
    check(
      'episode_versions_beat_index_ck',
      sql`(${t.source} = 'ai_regenerate_beat') = (${t.beatIndex} IS NOT NULL)`,
    ),
    check(
      'episode_versions_beat_index_range_ck',
      sql`${t.beatIndex} IS NULL OR ${t.beatIndex} BETWEEN 1 AND cardinality(${t.segments})`,
    ),
    check(
      'episode_versions_revert_ck',
      sql`(${t.source} = 'revert') = (${t.revertedFromVersionId} IS NOT NULL)`,
    ),
    check(
      'episode_versions_ai_created_by_ck',
      sql`${t.source} NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR ${t.createdBy} = 'ai'`,
    ),
    check(
      'episode_versions_job_id_ck',
      sql`${t.source} NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR ${t.jobId} IS NOT NULL`,
    ),
    check(
      'episode_versions_human_created_by_ck',
      sql`${t.source} <> 'human_edit' OR ${t.createdBy} = 'human'`,
    ),
    check('episode_versions_hash_ck', sha256Check(t.contentHash)),
    check('episode_versions_char_count_ck', sql`${t.charCount} >= 0`),
    check('episode_versions_instruction_len_ck', sql`char_length(${t.instruction}) <= 4000`),
  ],
);

// 07 5.12. 확정본 임베딩 청크(파생 색인). TE-17 커밋 후 embedding_index 작업이 1회 INSERT한다.
export const episodeChunks = pgTable(
  'episode_chunks',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    episodeId: uuid()
      .notNull()
      .references(() => episodes.id, { onDelete: 'restrict' }),
    // 항상 확정본(locked_version_id)
    episodeVersionId: uuid()
      .notNull()
      .references(() => episodeVersions.id, { onDelete: 'restrict' }),
    // 비정규화(근거 표시용)
    episodeNumber: integer().notNull(),
    chunkIndex: integer().notNull(),
    // 0부터
    segmentIndex: smallint().notNull(),
    // body 기준 코드포인트 오프셋 [start, end)
    startOffset: integer().notNull(),
    endOffset: integer().notNull(),
    content: text().notNull(),
    embedding: vector({ dimensions: 384 }).notNull(),
    embeddingModel: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('episode_chunks_version_idx').on(t.episodeVersionId, t.chunkIndex),
    index('episode_chunks_owner_idx').on(t.ownerId, t.projectId),
    index('episode_chunks_embedding_hnsw')
      .using('hnsw', t.embedding.op('vector_cosine_ops'))
      .with({ m: 16, ef_construction: 64 }),
    check('episode_chunks_content_len_ck', sql`char_length(${t.content}) BETWEEN 1 AND 600`),
    check(
      'episode_chunks_offset_ck',
      sql`${t.startOffset} >= 0 AND ${t.endOffset} > ${t.startOffset}`,
    ),
  ],
);

// 07 5.13. 검사 1회 = 1행, append-only(트리거 forbid_update_delete는 T-105).
// 지적은 최대 30건이라 별도 테이블 없이 findings에 둔다(D-98).
export const consistencyCheckResults = pgTable(
  'consistency_check_results',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    episodeId: uuid()
      .notNull()
      .references(() => episodes.id, { onDelete: 'restrict' }),
    episodeVersionId: uuid()
      .notNull()
      .references(() => episodeVersions.id, { onDelete: 'restrict' }),
    // FK jobs(id) RESTRICT: T-104(D-435)
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'restrict' }),
    status: consistencyStatusEnum().notNull(),
    // 심각도별 지적 수(저장된 지적 기준)
    countHigh: integer().notNull().default(0),
    countMedium: integer().notNull().default(0),
    countLow: integer().notNull().default(0),
    // 30건 초과로 잘렸는지
    truncated: boolean().notNull().default(false),
    model: text().notNull(),
    // 검사에 쓴 상태 기록 시점(0 = 파생값)
    storyStateAsOf: integer().notNull(),
    findings: jsonb().$type<ConsistencyFinding[]>().notNull().default(emptyJsonbArray),
    checkedAt: ts().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('consistency_results_version_idx').on(
      t.episodeVersionId,
      t.createdAt.desc().nullsFirst(),
    ),
    index('consistency_results_project_idx').on(t.projectId, t.createdAt),
    check(
      'consistency_check_results_findings_ck',
      sql`jsonb_typeof(${t.findings}) = 'array' AND jsonb_array_length(${t.findings}) <= 30`,
    ),
    check(
      'consistency_check_results_clean_ck',
      sql`(${t.status} = 'clean') = (jsonb_array_length(${t.findings}) = 0)`,
    ),
    check(
      'consistency_check_results_counts_ck',
      sql`${t.countHigh} + ${t.countMedium} + ${t.countLow} = jsonb_array_length(${t.findings})`,
    ),
    check('consistency_check_results_story_state_as_of_ck', sql`${t.storyStateAsOf} >= 0`),
  ],
);
