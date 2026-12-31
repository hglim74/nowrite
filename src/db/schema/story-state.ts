// 스토리 상태 테이블(07 5.8·5.14·5.15, 형식 12.2, 파일 위치 12.1).
// episodes.ts만 한 방향으로 import한다(D-437).
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, emptyJsonbArray, emptyJsonbObject, emptyTextArray } from './columns';
import { documentVersions } from './documents';
import { characterRoleEnum, dictionaryEntryKindEnum, documentTypeEnum } from './enums';
import { episodes, episodeVersions } from './episodes';
import { jobs } from './jobs';
import type {
  DictionaryAttributes,
  StateDelta,
  StoryCharacter,
  StoryFact,
  StoryForeshadowing,
  StoryTimeline,
} from './json-types';
import { projects } from './projects';

// 07 5.8. 설정 사전(03 FR-160). ②③ 승인 트랜잭션에서 출처별로 전체 교체하는 파생 색인이라 updated_at이 없다.
// 같은 normalized_name이 ②③에 함께 있어도 둘 다 둔다(유일 제약 없음).
export const dictionaryEntries = pgTable(
  'dictionary_entries',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    name: text().notNull(),
    // NFC·소문자·공백 제거
    normalizedName: text().notNull(),
    kind: dictionaryEntryKindEnum().notNull(),
    role: characterRoleEnum(),
    aliases: text().array().notNull().default(emptyTextArray),
    normalizedAliases: text().array().notNull().default(emptyTextArray),
    description: text().notNull().default(''),
    attributes: jsonb().$type<DictionaryAttributes>().notNull().default(emptyJsonbObject),
    sourceDocumentType: documentTypeEnum().notNull(),
    // 그 문서의 승인본
    sourceVersionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'restrict' }),
    sourceSection: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index('dictionary_entries_project_name_idx').on(t.projectId, t.normalizedName),
    index('dictionary_entries_aliases_gin').using('gin', t.normalizedAliases),
    index('dictionary_entries_name_trgm').using('gin', t.normalizedName.op('gin_trgm_ops')),
    index('dictionary_entries_desc_trgm').using('gin', t.description.op('gin_trgm_ops')),
    index('dictionary_entries_source_idx').on(t.projectId, t.sourceDocumentType),
    check(
      'dictionary_entries_source_document_type_ck',
      sql`${t.sourceDocumentType} IN ('worldbuilding','characters')`,
    ),
    check(
      'dictionary_entries_role_ck',
      sql`${t.role} IS NULL OR (${t.kind} = 'person' AND ${t.sourceDocumentType} = 'characters')`,
    ),
    check('dictionary_entries_name_len_ck', sql`char_length(${t.name}) BETWEEN 1 AND 100`),
    check('dictionary_entries_description_len_ck', sql`char_length(${t.description}) <= 2000`),
    // 항목별 길이는 앱 zod가 검증한다(07 5.3과 같은 방식)
    check('dictionary_entries_aliases_ck', sql`cardinality(${t.aliases}) <= 20`),
    check(
      'dictionary_entries_normalized_aliases_ck',
      sql`cardinality(${t.aliases}) = cardinality(${t.normalizedAliases})`,
    ),
  ],
);

// 07 5.14. 확정 회차 요약(04 FR-252). append-only(트리거 forbid_update_delete는 T-105).
export const episodeSummaries = pgTable(
  'episode_summaries',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    episodeId: uuid()
      .notNull()
      .references(() => episodes.id, { onDelete: 'restrict' }),
    // 확정 당시 번호
    episodeNumber: integer().notNull(),
    // = 회차 locked_version_id
    episodeVersionId: uuid()
      .notNull()
      .references(() => episodeVersions.id, { onDelete: 'restrict' }),
    headline: text().notNull(),
    summary: text().notNull(),
    stateDelta: jsonb().$type<StateDelta>().notNull(),
    model: text().notNull(),
    // FK jobs(id) RESTRICT: T-104(D-435)
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('episode_summaries_episode_uq').on(t.episodeId),
    // 확정 회차 번호는 유일하고 폐기되지 않는다
    uniqueIndex('episode_summaries_project_no_uq').on(t.projectId, t.episodeNumber),
    check('episode_summaries_headline_len_ck', sql`char_length(${t.headline}) BETWEEN 1 AND 80`),
    check('episode_summaries_summary_len_ck', sql`char_length(${t.summary}) BETWEEN 300 AND 600`),
    check('episode_summaries_state_delta_len_ck', sql`char_length(${t.stateDelta}::text) <= 20000`),
  ],
);

// 07 5.15. as_of별 불변 스냅샷(04 FR-253, D-67, 저장 전략 10장). append-only(트리거는 T-105).
// as_of 0은 저장하지 않는다.
export const storyStates = pgTable(
  'story_states',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    // 반영된 마지막 확정 회차 번호
    asOfEpisode: integer().notNull(),
    // 병합한 요약
    sourceSummaryId: uuid()
      .notNull()
      .references(() => episodeSummaries.id, { onDelete: 'restrict' }),
    characters: jsonb().$type<StoryCharacter[]>().notNull().default(emptyJsonbArray),
    facts: jsonb().$type<StoryFact[]>().notNull().default(emptyJsonbArray),
    // 떡밥 실제 처리 상태만(예정 회차·내용 없음)
    foreshadowing: jsonb().$type<StoryForeshadowing[]>().notNull().default(emptyJsonbArray),
    timeline: jsonb().$type<StoryTimeline>().notNull().default(emptyJsonbObject),
    // 지금까지 부여한 마지막 K- 번호(다음 번호 = +1)
    lastFactNo: integer().notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    // 최신·특정 시점 조회 모두 이 인덱스를 쓴다
    uniqueIndex('story_states_project_asof_uq').on(t.projectId, t.asOfEpisode),
    uniqueIndex('story_states_summary_uq').on(t.sourceSummaryId),
    check('story_states_as_of_episode_ck', sql`${t.asOfEpisode} >= 1`),
    check('story_states_last_fact_no_ck', sql`${t.lastFactNo} >= 0`),
    // 스냅샷 1행 최대 약 1MB(10.3)
    check(
      'story_states_size_ck',
      sql`char_length(${t.characters}::text) + char_length(${t.facts}::text) + char_length(${t.foreshadowing}::text) <= 1000000`,
    ),
  ],
);
