// enum 코드값과 pgEnum(07 4.3 그대로). 상태 enum 7개의 원본은 02 9.1이다.
// 상태 코드 타입은 배열에서 파생한다(02 9.3, D-370).
import { pgEnum } from 'drizzle-orm/pg-core';

// 02-state-machines 9.1 (값·순서 변경 금지. 바꾸려면 02를 먼저 고친다)
export const DOCUMENT_STATUSES = [
  'draft',
  'copyright_check',
  'in_review',
  'approved',
  'blocked',
  'stale',
] as const;
export const STALE_REASONS = [
  'upstream_changed',
  'project_settings_changed',
  'plan_revision',
] as const;
export const EPISODE_STATUSES = [
  'pending',
  'beats_draft',
  'beats_approved',
  'generating',
  'checking',
  'in_review',
  'editing',
  'blocked',
  'locked',
  'discarded',
] as const;
export const PLAN_REVISION_STATUSES = [
  'generating',
  'proposed',
  'approved',
  'rejected',
  'failed',
] as const;
export const COPYRIGHT_VERDICTS = ['pass', 'warn', 'block'] as const;
export const APPROVAL_TARGETS = ['document', 'episode_beats', 'episode', 'plan_revision'] as const;
export const APPROVAL_DECISIONS = ['approve', 'request_changes', 'reject'] as const;

// FR 문서 정의 코드값
export const DOCUMENT_TYPES = [
  'project_brief',
  'worldbuilding',
  'characters',
  'arc_structure',
  'episode_outline',
  'style_guide',
] as const;
export const GENRE_TEMPLATES = ['romance_fantasy', 'modern_fantasy', 'wuxia', 'fantasy'] as const;
export const CREATED_BY = ['ai', 'human'] as const;
export const DOCUMENT_VERSION_SOURCES = [
  'ai_generate',
  'ai_revise',
  'human_edit',
  'revert',
] as const;
export const BEATS_VERSION_SOURCES = ['ai_generate', 'human_edit'] as const;
export const EPISODE_VERSION_SOURCES = [
  'ai_generate',
  'ai_regenerate_full',
  'ai_regenerate_beat',
  'human_edit',
  'revert',
] as const;
export const PLAN_REVISION_KINDS = ['extend', 'shrink'] as const;
export const DICTIONARY_ENTRY_KINDS = [
  'person',
  'place',
  'organization',
  'ability',
  'item',
  'event',
  'other',
] as const;
export const CHARACTER_ROLES = ['main', 'supporting'] as const;
export const COPYRIGHT_TARGET_TYPES = ['document', 'episode', 'project_input'] as const;
export const COPYRIGHT_ITEM_CODES = [
  'input_filter',
  'proper_noun',
  'plot_similarity',
  'text_similarity',
  'quotation',
  'trademark_person',
] as const;
export const CONSISTENCY_STATUSES = ['clean', 'issues_found'] as const;
export const JOB_TYPES = [
  'document_generation',
  'beat_generation',
  'episode_generation',
  'plan_revision',
  'copyright_check',
  'consistency_check',
  'input_filter',
  'episode_summary',
  'state_extraction',
  'text_index',
  'embedding_index',
  'review_log_export',
] as const;
export const JOB_QUEUES = ['generation', 'check', 'maintenance'] as const;
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'canceled'] as const;
export const JOB_TARGET_TYPES = [
  'project',
  'document',
  'document_version',
  'episode',
  'episode_version',
  'plan_revision',
] as const;
export const TEXT_SOURCE_TYPES = ['document', 'episode'] as const;
export const EXPORT_FORMATS = ['json', 'csv'] as const;
export const EXPORT_STATUSES = ['pending', 'ready', 'failed'] as const;

// 02 9.3 상태 코드 타입
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];
export type StaleReason = (typeof STALE_REASONS)[number];
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];
export type PlanRevisionStatus = (typeof PLAN_REVISION_STATUSES)[number];
export type CopyrightVerdict = (typeof COPYRIGHT_VERDICTS)[number];
export type ApprovalTarget = (typeof APPROVAL_TARGETS)[number];
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

// FR 코드값 타입
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export type GenreTemplate = (typeof GENRE_TEMPLATES)[number];
export type CreatedBy = (typeof CREATED_BY)[number];
export type DocumentVersionSource = (typeof DOCUMENT_VERSION_SOURCES)[number];
export type BeatsVersionSource = (typeof BEATS_VERSION_SOURCES)[number];
export type EpisodeVersionSource = (typeof EPISODE_VERSION_SOURCES)[number];
export type PlanRevisionKind = (typeof PLAN_REVISION_KINDS)[number];
export type DictionaryEntryKind = (typeof DICTIONARY_ENTRY_KINDS)[number];
export type CharacterRole = (typeof CHARACTER_ROLES)[number];
export type CopyrightTargetType = (typeof COPYRIGHT_TARGET_TYPES)[number];
export type CopyrightItemCode = (typeof COPYRIGHT_ITEM_CODES)[number];
export type ConsistencyStatus = (typeof CONSISTENCY_STATUSES)[number];
export type JobType = (typeof JOB_TYPES)[number];
export type JobQueue = (typeof JOB_QUEUES)[number];
export type JobStatus = (typeof JOB_STATUSES)[number];
export type JobTargetType = (typeof JOB_TARGET_TYPES)[number];
export type TextSourceType = (typeof TEXT_SOURCE_TYPES)[number];
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type ExportStatus = (typeof EXPORT_STATUSES)[number];

// pgEnum(이름 = 07 4.1·4.2 표의 "pgEnum 이름")
export const documentStatusEnum = pgEnum('document_status', DOCUMENT_STATUSES);
export const staleReasonEnum = pgEnum('stale_reason', STALE_REASONS);
export const episodeStatusEnum = pgEnum('episode_status', EPISODE_STATUSES);
export const planRevisionStatusEnum = pgEnum('plan_revision_status', PLAN_REVISION_STATUSES);
export const copyrightVerdictEnum = pgEnum('copyright_verdict', COPYRIGHT_VERDICTS);
export const approvalTargetEnum = pgEnum('approval_target', APPROVAL_TARGETS);
export const approvalDecisionEnum = pgEnum('approval_decision', APPROVAL_DECISIONS);

export const documentTypeEnum = pgEnum('document_type', DOCUMENT_TYPES);
export const genreTemplateEnum = pgEnum('genre_template', GENRE_TEMPLATES);
export const createdByEnum = pgEnum('created_by', CREATED_BY);
export const documentVersionSourceEnum = pgEnum(
  'document_version_source',
  DOCUMENT_VERSION_SOURCES,
);
export const beatsVersionSourceEnum = pgEnum('beats_version_source', BEATS_VERSION_SOURCES);
export const episodeVersionSourceEnum = pgEnum('episode_version_source', EPISODE_VERSION_SOURCES);
export const planRevisionKindEnum = pgEnum('plan_revision_kind', PLAN_REVISION_KINDS);
export const dictionaryEntryKindEnum = pgEnum('dictionary_entry_kind', DICTIONARY_ENTRY_KINDS);
export const characterRoleEnum = pgEnum('character_role', CHARACTER_ROLES);
export const copyrightTargetTypeEnum = pgEnum('copyright_target_type', COPYRIGHT_TARGET_TYPES);
export const copyrightItemCodeEnum = pgEnum('copyright_item_code', COPYRIGHT_ITEM_CODES);
export const consistencyStatusEnum = pgEnum('consistency_status', CONSISTENCY_STATUSES);
export const jobTypeEnum = pgEnum('job_type', JOB_TYPES);
export const jobQueueEnum = pgEnum('job_queue', JOB_QUEUES);
export const jobStatusEnum = pgEnum('job_status', JOB_STATUSES);
export const jobTargetTypeEnum = pgEnum('job_target_type', JOB_TARGET_TYPES);
export const textSourceTypeEnum = pgEnum('text_source_type', TEXT_SOURCE_TYPES);
export const exportFormatEnum = pgEnum('export_format', EXPORT_FORMATS);
export const exportStatusEnum = pgEnum('export_status', EXPORT_STATUSES);
