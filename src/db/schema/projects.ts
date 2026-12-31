// 프로젝트·입력 설정 리비전 테이블(07 5.3·5.4, 파일 위치 12.1).
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, emptyTextArray, sha256Check, ts, updatedAt } from './columns';
import { genreTemplateEnum } from './enums';

// 07 5.3. 상태 행(DELETE 금지, 트리거는 T-105).
export const projects = pgTable(
  'projects',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    title: text().notNull(),
    genreTemplate: genreTemplateEnum().notNull(),
    keywords: text().array().notNull(),
    forbiddenElements: text().array().notNull().default(emptyTextArray),
    ideaMemo: text().notNull().default(''),
    totalEpisodes: integer().notNull().default(100),
    charsPerEpisodeMin: integer().notNull().default(5000),
    charsPerEpisodeMax: integer().notNull().default(6000),
    lengthTolerance: integer().notNull().default(10),
    // 생성 시 COPYRIGHT_TEXT_WARN_CHARS·COPYRIGHT_TEXT_BLOCK_CHARS 값을 앱이 넣는다(DB 기본값 없음)
    copyrightTextWarnChars: integer().notNull(),
    copyrightTextBlockChars: integer().notNull(),
    settingsRev: integer().notNull().default(1),
    // FK copyright_reports(id) RESTRICT는 0004 custom 마이그레이션이 붙인다(07 1.4, D-543, 파일 순환 회피)
    inputFilterDismissedReportId: uuid(),
    archivedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('projects_owner_list_idx').on(
      t.ownerId,
      t.archivedAt,
      t.updatedAt.desc().nullsFirst(),
      t.id.desc().nullsFirst(),
    ),
    check('projects_title_ck', sql`char_length(${t.title}) BETWEEN 1 AND 100`),
    check('projects_idea_memo_ck', sql`char_length(${t.ideaMemo}) <= 2000`),
    // 항목별 길이는 앱 zod가 검증한다(배열 원소 CHECK는 함수가 필요해 두지 않음, 07 5.3)
    check('projects_keywords_ck', sql`cardinality(${t.keywords}) BETWEEN 1 AND 10`),
    check('projects_forbidden_elements_ck', sql`cardinality(${t.forbiddenElements}) <= 30`),
    check('projects_total_episodes_ck', sql`${t.totalEpisodes} BETWEEN 1 AND 500`),
    check(
      'projects_chars_per_episode_ck',
      sql`${t.charsPerEpisodeMin} BETWEEN 1000 AND 20000 AND ${t.charsPerEpisodeMax} BETWEEN 1000 AND 20000 AND ${t.charsPerEpisodeMin} <= ${t.charsPerEpisodeMax}`,
    ),
    check('projects_length_tolerance_ck', sql`${t.lengthTolerance} BETWEEN 0 AND 30`),
    check(
      'projects_copyright_chars_ck',
      sql`${t.copyrightTextWarnChars} BETWEEN 20 AND 200 AND ${t.copyrightTextBlockChars} BETWEEN 21 AND 1000 AND ${t.copyrightTextWarnChars} < ${t.copyrightTextBlockChars}`,
    ),
    check('projects_settings_rev_ck', sql`${t.settingsRev} >= 1`),
  ],
);

// 07 5.4. append-only라 updated_at이 없다(07 1.3).
export const projectSettingsRevisions = pgTable(
  'project_settings_revisions',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    rev: integer().notNull(),
    title: text().notNull(),
    genreTemplate: genreTemplateEnum().notNull(),
    keywords: text().array().notNull(),
    forbiddenElements: text().array().notNull(),
    ideaMemo: text().notNull(),
    inputHash: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('project_settings_revisions_uq').on(t.projectId, t.rev),
    check('project_settings_revisions_input_hash_ck', sha256Check(t.inputHash)),
    check('project_settings_revisions_rev_ck', sql`${t.rev} >= 1`),
  ],
);
