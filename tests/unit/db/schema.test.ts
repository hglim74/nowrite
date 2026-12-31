import { getTableConfig, PgDialect, type PgTable } from 'drizzle-orm/pg-core';
import { toSnakeCase } from 'drizzle-orm/casing';
import { describe, expect, it } from 'vitest';

import {
  approvals,
  consistencyCheckResults,
  copyrightFindings,
  copyrightReports,
  copyrightSettingsHistory,
  dictionaryEntries,
  documentChunks,
  documents,
  documentVersions,
  episodeBeatsVersions,
  episodeChunks,
  episodes,
  episodeSummaries,
  episodeVersions,
  jobs,
  planRevisions,
  projects,
  projectSettingsRevisions,
  properNounSearchCache,
  reviewLogExports,
  sessions,
  storyStates,
  textIndexSources,
  textShingles,
  users,
} from '@/db/schema';

// Drizzle 정의 자체의 규칙을 본다. DB에 실제로 생긴 결과는 tests/integration/db/에서 대조한다(D-413).
// 컬럼 이름은 casing: 'snake_case'가 쿼리 때 바꾸므로 정의에는 camelCase로 남는다. pgTable 제약 콜백은 getTableConfig 때 실행되므로 단위 테스트에서도 정의 오류를 잡을 수 있다.
const TABLES: Record<string, PgTable> = {
  users,
  sessions,
  projects,
  project_settings_revisions: projectSettingsRevisions,
  documents,
  document_versions: documentVersions,
  document_chunks: documentChunks,
  dictionary_entries: dictionaryEntries,
  episodes,
  episode_beats_versions: episodeBeatsVersions,
  episode_versions: episodeVersions,
  episode_chunks: episodeChunks,
  consistency_check_results: consistencyCheckResults,
  episode_summaries: episodeSummaries,
  story_states: storyStates,
  plan_revisions: planRevisions,
  approvals,
  copyright_reports: copyrightReports,
  copyright_findings: copyrightFindings,
  copyright_settings_history: copyrightSettingsHistory,
  text_index_sources: textIndexSources,
  text_shingles: textShingles,
  proper_noun_search_cache: properNounSearchCache,
  jobs,
  review_log_exports: reviewLogExports,
};

// T-103 테이블(07 5.9~5.15)
const T103 = [
  'episodes',
  'episode_beats_versions',
  'episode_versions',
  'episode_chunks',
  'consistency_check_results',
  'episode_summaries',
  'story_states',
];

// T-104 테이블(07 5.16~5.25)
const T104 = [
  'plan_revisions',
  'approvals',
  'copyright_reports',
  'copyright_findings',
  'copyright_settings_history',
  'text_index_sources',
  'text_shingles',
  'proper_noun_search_cache',
  'jobs',
  'review_log_exports',
];

// T-104 테이블로 가는 유예 FK 컬럼(D-435). T-104가 붙이는 FK만 허용한다.
const DEFERRED_FK_COLUMNS: Record<string, { column: string; foreignTable: string }> = {
  'episodes.discarded_by_plan_revision_id': {
    column: 'discarded_by_plan_revision_id',
    foreignTable: 'plan_revisions',
  },
  'episode_beats_versions.job_id': { column: 'job_id', foreignTable: 'jobs' },
  'episode_versions.job_id': { column: 'job_id', foreignTable: 'jobs' },
  'consistency_check_results.job_id': { column: 'job_id', foreignTable: 'jobs' },
  'episode_summaries.job_id': { column: 'job_id', foreignTable: 'jobs' },
};

// 07 본문이 테이블 이름과 다른 접두를 쓰는 인덱스 이름(07 5.13 consistency_results_*, D-444)
const NAME_PREFIX: Record<string, string> = {
  consistency_check_results: 'consistency_(check_)?results',
  // 07 5.23 proper_noun_cache_*(D-548)
  proper_noun_search_cache: 'proper_noun_(search_)?cache',
};

// users·sessions를 뺀 도메인 테이블(NFR-901)
const OWNED = Object.keys(TABLES).filter((name) => name !== 'users' && name !== 'sessions');

function foreignKeysOf(table: PgTable) {
  return getTableConfig(table).foreignKeys.map((fk) => {
    const ref = fk.reference();
    return {
      columns: ref.columns.map((c) => toSnakeCase(c.name)),
      foreignTable: getTableConfig(ref.foreignTable).name,
      foreignColumns: ref.foreignColumns.map((c) => toSnakeCase(c.name)),
      onDelete: fk.onDelete,
    };
  });
}

describe('T-102 Drizzle 스키마 정의', () => {
  it.each(Object.entries(TABLES))('T-102 테이블 이름 %s', (name, table) => {
    expect(getTableConfig(table).name).toBe(name);
  });

  it.each(OWNED)('NFR-901 %s.owner_id → users(id) ON DELETE RESTRICT', (name) => {
    const ownerFks = foreignKeysOf(TABLES[name]!).filter(
      (fk) => fk.columns.length === 1 && fk.columns[0] === 'owner_id',
    );
    expect(ownerFks).toEqual([
      {
        columns: ['owner_id'],
        foreignTable: 'users',
        foreignColumns: ['id'],
        onDelete: 'restrict',
      },
    ]);
    const ownerColumn = getTableConfig(TABLES[name]!).columns.find(
      (c) => toSnakeCase(c.name) === 'owner_id',
    );
    expect(ownerColumn?.notNull).toBe(true);
  });

  it('T-104 07 1.4 sessions.user_id·text_shingles.source_version_id만 CASCADE, 나머지 FK는 RESTRICT(D-550)', () => {
    const fks = Object.values(TABLES).flatMap((table) =>
      foreignKeysOf(table).map((fk) => ({ table: getTableConfig(table).name, ...fk })),
    );
    const cascade = fks.filter((fk) => fk.onDelete === 'cascade');
    expect(cascade).toEqual([
      {
        table: 'sessions',
        columns: ['user_id'],
        foreignTable: 'users',
        foreignColumns: ['id'],
        onDelete: 'cascade',
      },
      {
        table: 'text_shingles',
        columns: ['source_version_id'],
        foreignTable: 'text_index_sources',
        foreignColumns: ['source_version_id'],
        onDelete: 'cascade',
      },
    ]);
    expect(fks.filter((fk) => fk.onDelete !== 'cascade').map((fk) => fk.onDelete)).toEqual(
      fks.filter((fk) => fk.onDelete !== 'cascade').map(() => 'restrict'),
    );
  });

  it.each(Object.entries(TABLES))(
    'T-102 07 5장 %s 제약·인덱스 이름은 테이블 이름으로 시작',
    (name, table) => {
      const config = getTableConfig(table);
      const checkNames = config.checks.map((c) => c.name);
      const names = [
        ...checkNames,
        ...config.indexes.map((i) => i.config.name),
        ...config.uniqueConstraints.map((u) => u.name),
        ...config.foreignKeys.filter((fk) => fk.reference().name).map((fk) => fk.getName()),
      ];
      for (const n of names) expect(n).toMatch(new RegExp(`^${NAME_PREFIX[name] ?? name}_`));
      // CHECK 이름 규칙 <table>_<요약>_ck(D-412·D-424)
      for (const n of checkNames) expect(n).toMatch(/_ck$/);
    },
  );
});

describe('T-103 Drizzle 스키마 정의', () => {
  it('T-103 07 5.9~5.15 테이블 7개가 모두 정의됨', () => {
    for (const name of T103) expect(getTableConfig(TABLES[name]!).name).toBe(name);
  });

  it('FR-222 episodes·episode_versions 복합 FK는 (id, episode_id)를 가리킴(D-438)', () => {
    const composite = T103.flatMap((name) =>
      foreignKeysOf(TABLES[name]!)
        .filter((fk) => fk.columns.length > 1)
        .map((fk) => ({ table: name, ...fk })),
    );
    expect(composite).toEqual(
      expect.arrayContaining([
        {
          table: 'episodes',
          columns: ['current_beats_version_id', 'id'],
          foreignTable: 'episode_beats_versions',
          foreignColumns: ['id', 'episode_id'],
          onDelete: 'restrict',
        },
        {
          table: 'episodes',
          columns: ['current_version_id', 'id'],
          foreignTable: 'episode_versions',
          foreignColumns: ['id', 'episode_id'],
          onDelete: 'restrict',
        },
        {
          table: 'episodes',
          columns: ['locked_version_id', 'id'],
          foreignTable: 'episode_versions',
          foreignColumns: ['id', 'episode_id'],
          onDelete: 'restrict',
        },
        {
          table: 'episode_versions',
          columns: ['beats_version_id', 'episode_id'],
          foreignTable: 'episode_beats_versions',
          foreignColumns: ['id', 'episode_id'],
          onDelete: 'restrict',
        },
      ]),
    );
    expect(composite).toHaveLength(4);
  });

  it.each(['episode_beats_versions', 'episode_versions'])(
    'FR-222 %s에 복합 FK 대상 유일 제약 (id, episode_id)가 있음(D-420)',
    (name) => {
      const uniques = getTableConfig(TABLES[name]!).uniqueConstraints.map((u) =>
        u.columns.map((c) => toSnakeCase(c.name)),
      );
      expect(uniques).toContainEqual(['id', 'episode_id']);
    },
  );

  it.each(Object.entries(DEFERRED_FK_COLUMNS))(
    'T-103 D-435 유예 컬럼 %s에는 T-104 테이블 외 FK가 없음',
    (key, { column, foreignTable }) => {
      const table = TABLES[key.split('.')[0]!]!;
      const def = getTableConfig(table).columns.find((c) => toSnakeCase(c.name) === column);
      expect(def?.columnType).toBe('PgUUID');
      const others = foreignKeysOf(table).filter(
        (fk) => fk.columns.includes(column) && fk.foreignTable !== foreignTable,
      );
      expect(others).toEqual([]);
    },
  );
});

// D-435·D-409 유예 FK 중 Drizzle references()로 붙인 6개(D-543)
const RESOLVED_FKS: Record<string, string> = {
  'document_versions.job_id': 'jobs',
  'episodes.discarded_by_plan_revision_id': 'plan_revisions',
  'episode_beats_versions.job_id': 'jobs',
  'episode_versions.job_id': 'jobs',
  'consistency_check_results.job_id': 'jobs',
  'episode_summaries.job_id': 'jobs',
};

// 파일 순환을 피해 0004 custom 마이그레이션이 FK를 붙이는 컬럼(D-543)
const CUSTOM_SQL_FK_COLUMNS = [
  'projects.input_filter_dismissed_report_id',
  'documents.stale_source_plan_revision_id',
];

describe('T-104 Drizzle 스키마 정의', () => {
  it('T-104 07 5.16~5.25 테이블 10개가 모두 정의됨', () => {
    expect(T104).toHaveLength(10);
    for (const name of T104) expect(getTableConfig(TABLES[name]!).name).toBe(name);
  });

  it('FR-440 text_shingles 복합 PK (source_version_id, normalized_offset), created_at 없음', () => {
    const config = getTableConfig(textShingles);
    expect(
      config.primaryKeys.map((pk) => ({
        name: pk.getName(),
        columns: pk.columns.map((c) => toSnakeCase(c.name)),
      })),
    ).toEqual([
      { name: 'text_shingles_pkey', columns: ['source_version_id', 'normalized_offset'] },
    ]);
    const columns = config.columns.map((c) => toSnakeCase(c.name));
    expect(columns).not.toContain('created_at');
    expect(config.columns.find((c) => c.name === 'hash')?.columnType).toBe('PgBigInt64');
  });

  it.each(Object.entries(RESOLVED_FKS))(
    'NFR-901 D-435 유예 FK %s가 %s(id)를 RESTRICT로 가리킴',
    (key, foreignTable) => {
      const [tableName, column] = key.split('.') as [string, string];
      const fks = foreignKeysOf(TABLES[tableName]!).filter(
        (fk) => fk.columns.length === 1 && fk.columns[0] === column,
      );
      expect(fks).toEqual([
        { columns: [column], foreignTable, foreignColumns: ['id'], onDelete: 'restrict' },
      ]);
    },
  );

  it.each(CUSTOM_SQL_FK_COLUMNS)(
    'NFR-901 D-543 순환 FK 컬럼 %s에는 Drizzle FK가 없음(0004가 붙인다)',
    (key) => {
      const [tableName, column] = key.split('.') as [string, string];
      const table = TABLES[tableName]!;
      const def = getTableConfig(table).columns.find((c) => toSnakeCase(c.name) === column);
      expect(def?.columnType).toBe('PgUUID');
      expect(foreignKeysOf(table).filter((fk) => fk.columns.includes(column))).toEqual([]);
    },
  );

  it('FR-470 jobs_active_target_uq가 활성 상태·대상 type 부분 유일 인덱스(D-96)', () => {
    const index = getTableConfig(jobs).indexes.find(
      (i) => i.config.name === 'jobs_active_target_uq',
    );
    expect(index?.config.unique).toBe(true);
    expect(index?.config.columns.map((c) => toSnakeCase((c as { name: string }).name))).toEqual([
      'target_type',
      'target_id',
    ]);
    const where = new PgDialect({ casing: 'snake_case' }).sqlToQuery(index!.config.where!).sql;
    expect(where).toMatch(/"status" IN \('queued','running'\)/);
    expect(where).toMatch(
      /"type" IN \('document_generation','beat_generation','episode_generation','copyright_check','plan_revision'\)/,
    );
    expect(where).not.toContain('consistency_check');
  });
});
