import { describe, expect, it } from 'vitest';

import {
  normalizeCheckDef,
  normalizeSpecDefault,
  normalizeSpecNullable,
  normalizeSpecType,
  parseIndexDef,
  specColumn,
} from '../../helpers/db-catalog';
import { parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

describe('db-catalog 07 표 기호 정규화', () => {
  it.each([
    ['uuid', 'uuid', 'uuid', 'uuid'],
    ['text', 'text', 'text', 'text'],
    ['smallint', 'smallint', 'int2', 'smallint'],
    ['integer', 'integer', 'int4', 'integer'],
    ['integer[]', 'ARRAY', '_int4', 'integer[]'],
    ['jsonb', 'jsonb', 'jsonb', 'jsonb'],
    ['inet', 'inet', 'inet', 'inet'],
    ['timestamptz', 'timestamp with time zone', 'timestamptz', 'timestamp with time zone'],
    ['text[]', 'ARRAY', '_text', 'text[]'],
    ['vector(384)', 'USER-DEFINED', 'vector', 'vector(384)'],
    ['`document_status`', 'USER-DEFINED', 'document_status', 'document_status'],
  ])('T-102 D-413 타입 %s → %s/%s', (cell, dataType, udtName, formatType) => {
    expect(normalizeSpecType(cell)).toEqual({ dataType, udtName, formatType });
  });

  it('T-102 D-413 알 수 없는 타입 표기는 예외', () => {
    expect(() => normalizeSpecType('varchar(10)')).toThrow('알 수 없는 명세 타입');
  });

  it('T-102 D-413 NULL 칸 Y/N → YES/NO, 그 밖은 예외', () => {
    expect(normalizeSpecNullable('Y')).toBe('YES');
    expect(normalizeSpecNullable(' N ')).toBe('NO');
    expect(() => normalizeSpecNullable('?')).toThrow('알 수 없는 NULL 표기');
  });

  it.each([
    ['(앱)', 'uuid', null],
    ['—', 'text', null],
    ['null', 'timestamptz', null],
    ['', 'text', null],
    ['`now()`', 'timestamptz', 'now()'],
    ['100', 'integer', '100'],
    ['0', 'integer', '0'],
    ['false', 'boolean', 'false'],
    ["`'{}'`", 'text[]', "'{}'::text[]"],
    ["`''`", 'text', "''::text"],
    ["`'[]'`", 'jsonb', "'[]'::jsonb"],
    ["`'{}'`", 'jsonb', "'{}'::jsonb"],
    ["`'draft'`", '`document_status`', "'draft'::document_status"],
  ])('T-102 D-413 기본값 %s (%s) → %s', (cell, typeCell, expected) => {
    expect(normalizeSpecDefault(cell, typeCell)).toBe(expected);
  });

  it('FR-492 jsonb 기본값을 PG jsonb 출력 형식으로 맞춘다', () => {
    expect(normalizeSpecDefault(`\`'{"status":"not_checked","provider":"none"}'\``, 'jsonb')).toBe(
      `'{"status": "not_checked", "provider": "none"}'::jsonb`,
    );
    expect(normalizeSpecDefault(`'{"bb":[1,{"y":"it''s","x":null}],"a":true}'`, 'jsonb')).toBe(
      `'{"a": true, "bb": [1, {"x": null, "y": "it''s"}]}'::jsonb`,
    );
  });

  it('T-102 D-413 알 수 없는 기본값 표기는 예외', () => {
    expect(() => normalizeSpecDefault('gen_random_uuid()', 'uuid')).toThrow(
      '알 수 없는 기본값 표기',
    );
  });

  it('T-102 D-413 07 5.5 documents 표의 모든 행을 정규화할 수 있다', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/design/07-data-model.md', '### 5.5'));
    const status = rows.find((row) => row[0] === '`status`');
    expect(status).toBeDefined();
    const [, type = '', nullable = '', defaultValue = ''] = status ?? [];
    expect(specColumn('status', type, nullable, defaultValue)).toEqual({
      name: 'status',
      dataType: 'USER-DEFINED',
      udtName: 'document_status',
      formatType: 'document_status',
      isNullable: 'NO',
      columnDefault: "'draft'::document_status",
    });
    for (const [name = '', t = '', n = '', d = ''] of rows) {
      expect(() => specColumn(name, t, n, d)).not.toThrow();
    }
  });
});

describe('db-catalog pg_indexes.indexdef 파싱', () => {
  it('T-102 D-413 UNIQUE btree 복합 인덱스', () => {
    expect(
      parseIndexDef(
        'CREATE UNIQUE INDEX documents_project_type_uq ON public.documents USING btree (project_id, type)',
      ),
    ).toEqual({
      name: 'documents_project_type_uq',
      unique: true,
      method: 'btree',
      columns: ['project_id', 'type'],
      with: null,
      where: null,
    });
  });

  it('T-102 D-413 DESC 열 순서 유지', () => {
    expect(
      parseIndexDef(
        'CREATE INDEX projects_owner_list_idx ON public.projects USING btree (owner_id, archived_at, updated_at DESC, id DESC)',
      ).columns,
    ).toEqual(['owner_id', 'archived_at', 'updated_at DESC', 'id DESC']);
  });

  it('T-102 D-413 hnsw opclass와 WITH 옵션', () => {
    expect(
      parseIndexDef(
        "CREATE INDEX document_chunks_embedding_hnsw ON public.document_chunks USING hnsw (embedding vector_cosine_ops) WITH (m='16', ef_construction='64')",
      ),
    ).toEqual({
      name: 'document_chunks_embedding_hnsw',
      unique: false,
      method: 'hnsw',
      columns: ['embedding vector_cosine_ops'],
      with: "m='16', ef_construction='64'",
      where: null,
    });
  });

  it('T-103 D-446 부분 유일 인덱스 WHERE는 캐스트·괄호를 지워 맞춘다', () => {
    expect(
      parseIndexDef(
        "CREATE UNIQUE INDEX episodes_project_number_active_uq ON public.episodes USING btree (project_id, number) WHERE (status <> 'discarded'::episode_status)",
      ),
    ).toEqual({
      name: 'episodes_project_number_active_uq',
      unique: true,
      method: 'btree',
      columns: ['project_id', 'number'],
      with: null,
      where: "status <> 'discarded'",
    });
    expect(
      parseIndexDef(
        "CREATE UNIQUE INDEX episodes_one_in_progress_uq ON public.episodes USING btree (project_id) WHERE (status <> ALL (ARRAY['pending'::episode_status, 'locked'::episode_status]))",
      ).where,
    ).toBe("status <> ALL ARRAY['pending', 'locked']");
  });

  it('NFR-901 parseIndexDef가 INCLUDE 열을 include로 나눈다', () => {
    expect(
      parseIndexDef(
        'CREATE INDEX text_shingles_lookup_idx ON public.text_shingles USING btree (owner_id, hash) INCLUDE (project_id, source_type, source_version_id, normalized_offset)',
      ),
    ).toEqual({
      name: 'text_shingles_lookup_idx',
      unique: false,
      method: 'btree',
      columns: ['owner_id', 'hash'],
      with: null,
      where: null,
      include: ['project_id', 'source_type', 'source_version_id', 'normalized_offset'],
    });
  });

  it('NFR-901 INCLUDE 없는 인덱스에는 include 키가 없다', () => {
    const parsed = parseIndexDef(
      "CREATE INDEX jobs_running_idx ON public.jobs USING btree (started_at) WHERE (status = 'running'::job_status)",
    );
    expect(parsed).not.toHaveProperty('include');
    expect(parsed.where).toBe("status = 'running'");
  });

  it('T-102 D-413 gin_trgm_ops', () => {
    const parsed = parseIndexDef(
      'CREATE INDEX dictionary_entries_name_trgm ON public.dictionary_entries USING gin (normalized_name gin_trgm_ops)',
    );
    expect(parsed.method).toBe('gin');
    expect(parsed.columns).toEqual(['normalized_name gin_trgm_ops']);
  });

  it('T-102 D-413 해석할 수 없는 정의는 예외', () => {
    expect(() => parseIndexDef('CREATE INDEX broken')).toThrow('인덱스 정의를 해석하지 못함');
  });
});

describe('db-catalog CHECK 정의 정규화', () => {
  it('T-102 D-413 CHECK 접두어·괄호·공백을 지운다', () => {
    expect(normalizeCheckDef('CHECK ((settings_rev >= 1))')).toBe('settings_rev >= 1');
    expect(normalizeCheckDef('CHECK ((char_length(title) <= 100))')).toBe(
      normalizeCheckDef('char_length(title) <= 100'),
    );
  });

  it('T-102 D-413 enum·text 캐스트를 지우고 리터럴 안은 유지', () => {
    expect(
      normalizeCheckDef(
        "CHECK (((check_entry IS NULL) OR (check_entry = ANY (ARRAY['draft'::document_status, 'stale'::document_status]))))",
      ),
    ).toBe("check_entry IS NULL OR check_entry = ANY ARRAY['draft', 'stale']");
    expect(normalizeCheckDef("CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text))")).toBe(
      "token_hash ~ '^[0-9a-f]{64}$'",
    );
    expect(normalizeCheckDef("CHECK ((name ~ '(a)::b'::text))")).toBe("name ~ '(a)::b'");
    expect(normalizeCheckDef("CHECK ((COALESCE((r = 'x'::t), false) = (c IS NOT NULL)))")).toBe(
      "COALESCE r = 'x', false = c IS NOT NULL",
    );
  });
});
