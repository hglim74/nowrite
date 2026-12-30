// 스토리 상태 테이블(07 5.8, 형식 12.2, 파일 위치 12.1). `episode_summaries`·`story_states`는 T-103이 더한다.
import { sql } from 'drizzle-orm';
import { check, index, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, emptyJsonbObject, emptyTextArray } from './columns';
import { documentVersions } from './documents';
import { characterRoleEnum, dictionaryEntryKindEnum, documentTypeEnum } from './enums';
import type { DictionaryAttributes } from './json-types';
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
