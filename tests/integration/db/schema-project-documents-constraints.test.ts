// 07 5.1~5.8 CHECK·인덱스·FK 대조와 제약 위반 통합 테스트(T-102, D-412·D-413).
// 기대값은 07 5.x "키·인덱스"·"CHECK" 목록과 D-412 추가분이다. PG는 BETWEEN을 `>= AND <=`로 펼쳐 저장하므로 펼친 식으로 적는다.
import type { Client, DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';

import {
  type CatalogForeignKey,
  normalizeCheckDef,
  parseIndexDef,
  type ParsedIndex,
  withCatalog,
  withRollback,
} from '../../helpers/db-catalog';

// FR-125: 해시 컬럼은 소문자 hex 64자.
const hex64 = (column: string): string => `${column} ~ '^[0-9a-f]{64}$'`;

const CHECKS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  users: {
    users_login_id_ck:
      "char_length(login_id) >= 3 AND char_length(login_id) <= 50 AND login_id ~ '^[a-z0-9_.-]+$'",
  },
  sessions: {
    sessions_token_hash_ck: hex64('token_hash'),
    sessions_user_agent_len_ck: 'char_length(user_agent) <= 500',
  },
  projects: {
    projects_title_ck: 'char_length(title) >= 1 AND char_length(title) <= 100',
    projects_idea_memo_ck: 'char_length(idea_memo) <= 2000',
    projects_keywords_ck: 'cardinality(keywords) >= 1 AND cardinality(keywords) <= 10',
    projects_forbidden_elements_ck: 'cardinality(forbidden_elements) <= 30',
    projects_total_episodes_ck: 'total_episodes >= 1 AND total_episodes <= 500',
    projects_chars_per_episode_ck:
      'chars_per_episode_min >= 1000 AND chars_per_episode_min <= 20000 AND chars_per_episode_max >= 1000 AND chars_per_episode_max <= 20000 AND chars_per_episode_min <= chars_per_episode_max',
    projects_length_tolerance_ck: 'length_tolerance >= 0 AND length_tolerance <= 30',
    projects_copyright_chars_ck:
      'copyright_text_warn_chars >= 20 AND copyright_text_warn_chars <= 200 AND copyright_text_block_chars >= 21 AND copyright_text_block_chars <= 1000 AND copyright_text_warn_chars < copyright_text_block_chars',
    projects_settings_rev_ck: 'settings_rev >= 1',
  },
  project_settings_revisions: {
    project_settings_revisions_input_hash_ck: hex64('input_hash'),
    project_settings_revisions_rev_ck: 'rev >= 1',
  },
  documents: {
    documents_check_entry_ck: "check_entry IS NULL OR check_entry = ANY ARRAY['draft', 'stale']",
    documents_check_entry_required_ck: "status <> 'copyright_check' OR check_entry IS NOT NULL",
    documents_approved_current_ck:
      "status <> ALL ARRAY['approved', 'stale'] OR approved_version_id IS NOT NULL AND current_version_id = approved_version_id",
    documents_approved_pair_ck: 'approved_version_id IS NULL = approved_content_hash IS NULL',
    documents_approved_content_hash_ck: hex64('approved_content_hash'),
    documents_stale_reason_ck: "status <> 'stale' OR stale_reason IS NOT NULL",
    documents_stale_source_document_ck:
      "COALESCE(stale_reason = 'upstream_changed', false) = stale_source_document_type IS NOT NULL",
    documents_stale_source_plan_revision_ck:
      "COALESCE(stale_reason = 'plan_revision', false) = stale_source_plan_revision_id IS NOT NULL",
    documents_current_version_required_ck:
      "status <> ALL ARRAY['copyright_check', 'in_review', 'approved', 'blocked', 'stale'] OR current_version_id IS NOT NULL",
  },
  document_versions: {
    document_versions_content_len_ck: 'char_length(content) <= 200000',
    document_versions_version_no_ck: 'version_no >= 1',
    document_versions_hash_ck: hex64('content_hash'),
    document_versions_char_count_ck: 'char_count >= 0',
    document_versions_instruction_len_ck: 'char_length(instruction) <= 4000',
    document_versions_revert_ck: "source = 'revert' = reverted_from_version_id IS NOT NULL",
    document_versions_ai_created_by_ck:
      "source <> ALL ARRAY['ai_generate', 'ai_revise'] OR created_by = 'ai'",
    document_versions_human_created_by_ck: "source <> 'human_edit' OR created_by = 'human'",
    document_versions_job_id_ck:
      "source <> ALL ARRAY['ai_generate', 'ai_revise'] OR job_id IS NOT NULL",
  },
  document_chunks: {
    document_chunks_content_len_ck: 'char_length(content) >= 1 AND char_length(content) <= 600',
    document_chunks_offset_ck: 'start_offset >= 0 AND end_offset > start_offset',
  },
  dictionary_entries: {
    dictionary_entries_source_document_type_ck:
      "source_document_type = ANY ARRAY['worldbuilding', 'characters']",
    dictionary_entries_role_ck:
      "role IS NULL OR kind = 'person' AND source_document_type = 'characters'",
    dictionary_entries_name_len_ck: 'char_length(name) >= 1 AND char_length(name) <= 100',
    dictionary_entries_description_len_ck: 'char_length(description) <= 2000',
    dictionary_entries_aliases_ck: 'cardinality(aliases) <= 20',
    dictionary_entries_normalized_aliases_ck:
      'cardinality(aliases) = cardinality(normalized_aliases)',
  },
};

const btree = (name: string, columns: string[], unique = false): ParsedIndex => ({
  name,
  unique,
  method: 'btree',
  columns,
  with: null,
  where: null,
});
const gin = (name: string, column: string): ParsedIndex => ({
  name,
  unique: false,
  method: 'gin',
  columns: [column],
  with: null,
  where: null,
});

// PK·UNIQUE 제약이 만드는 인덱스까지 포함한 전체 목록이다.
const INDEXES: Readonly<Record<string, readonly ParsedIndex[]>> = {
  users: [btree('users_pkey', ['id'], true), btree('users_login_id_uq', ['login_id'], true)],
  sessions: [
    btree('sessions_pkey', ['id'], true),
    btree('sessions_token_hash_uq', ['token_hash'], true),
    btree('sessions_expires_at_idx', ['expires_at']),
  ],
  projects: [
    btree('projects_pkey', ['id'], true),
    btree('projects_owner_list_idx', ['owner_id', 'archived_at', 'updated_at DESC', 'id DESC']),
  ],
  project_settings_revisions: [
    btree('project_settings_revisions_pkey', ['id'], true),
    btree('project_settings_revisions_uq', ['project_id', 'rev'], true),
  ],
  documents: [
    btree('documents_pkey', ['id'], true),
    btree('documents_project_type_uq', ['project_id', 'type'], true),
    btree('documents_project_status_idx', ['project_id', 'status']),
  ],
  document_versions: [
    btree('document_versions_pkey', ['id'], true),
    btree('document_versions_doc_no_uq', ['document_id', 'version_no'], true),
    btree('document_versions_id_doc_uq', ['id', 'document_id'], true),
    btree('document_versions_hash_idx', ['document_id', 'content_hash']),
  ],
  document_chunks: [
    btree('document_chunks_pkey', ['id'], true),
    btree('document_chunks_version_idx', ['document_version_id', 'chunk_index']),
    btree('document_chunks_project_idx', ['project_id', 'document_type']),
    btree('document_chunks_owner_idx', ['owner_id']),
    {
      name: 'document_chunks_embedding_hnsw',
      unique: false,
      method: 'hnsw',
      columns: ['embedding vector_cosine_ops'],
      with: "m='16', ef_construction='64'",
      where: null,
    },
  ],
  dictionary_entries: [
    btree('dictionary_entries_pkey', ['id'], true),
    btree('dictionary_entries_project_name_idx', ['project_id', 'normalized_name']),
    gin('dictionary_entries_aliases_gin', 'normalized_aliases'),
    gin('dictionary_entries_name_trgm', 'normalized_name gin_trgm_ops'),
    gin('dictionary_entries_desc_trgm', 'description gin_trgm_ops'),
    btree('dictionary_entries_source_idx', ['project_id', 'source_document_type']),
  ],
};

type ExpectedFk = Omit<CatalogForeignKey, 'name'>;

const restrict = (columns: string[], refTable: string, refColumns = ['id']): ExpectedFk => ({
  columns,
  refTable,
  refColumns,
  deleteRule: 'RESTRICT',
});
const ownerFk = restrict(['owner_id'], 'users');
const projectFk = restrict(['project_id'], 'projects');

// 07 1.4: CASCADE는 sessions.user_id뿐이고 나머지는 RESTRICT다.
const FOREIGN_KEYS: Readonly<Record<string, readonly ExpectedFk[]>> = {
  users: [],
  sessions: [
    { columns: ['user_id'], refTable: 'users', refColumns: ['id'], deleteRule: 'CASCADE' },
  ],
  projects: [ownerFk],
  project_settings_revisions: [ownerFk, projectFk],
  documents: [
    ownerFk,
    projectFk,
    // 복합 FK: 버전이 같은 문서의 것인지 DB가 보장한다(document_versions_id_doc_uq 대상).
    restrict(['current_version_id', 'id'], 'document_versions', ['id', 'document_id']),
    restrict(['approved_version_id', 'id'], 'document_versions', ['id', 'document_id']),
  ],
  document_versions: [
    ownerFk,
    projectFk,
    restrict(['document_id'], 'documents'),
    restrict(['reverted_from_version_id'], 'document_versions'),
  ],
  document_chunks: [
    ownerFk,
    projectFk,
    restrict(['document_id'], 'documents'),
    restrict(['document_version_id'], 'document_versions'),
  ],
  dictionary_entries: [ownerFk, projectFk, restrict(['source_version_id'], 'document_versions')],
};

// D-409: T-104가 대상 테이블과 함께 추가하는 FK. 있어도 없어도 이 테스트는 통과해야 한다.
const DEFERRED_FKS: Readonly<Record<string, readonly ExpectedFk[]>> = {
  projects: [restrict(['input_filter_dismissed_report_id'], 'copyright_reports')],
  documents: [restrict(['stale_source_plan_revision_id'], 'plan_revisions')],
  document_versions: [restrict(['job_id'], 'jobs')],
};

const TABLES = Object.keys(CHECKS);

const normalizeChecks = (checks: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(checks).map(([name, definition]) => [name, normalizeCheckDef(definition)]),
  );

const fkKey = ({ columns, refTable, refColumns }: ExpectedFk): string =>
  `${columns.join(',')}→${refTable}(${refColumns.join(',')})`;

describe('T-102 07 5.1~5.8 스키마 — CHECK·인덱스·FK', () => {
  it.each(TABLES)('NFR-901 FR-125 %s CHECK 제약이 07 5.x·D-412와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listChecks(table));
    const expected = normalizeChecks(CHECKS[table] ?? {});

    expect(actual.map((check) => check.name).sort()).toEqual(Object.keys(expected).sort());
    expect(
      Object.fromEntries(actual.map((check) => [check.name, normalizeCheckDef(check.definition)])),
    ).toEqual(expected);
  });

  it.each(TABLES)('NFR-901 %s 인덱스가 07 5.x 키·인덱스와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listIndexes(table));
    const expected = INDEXES[table] ?? [];

    const parsed = actual.map((index) => parseIndexDef(index.definition));
    expect(parsed.map((index) => index.name).sort()).toEqual(
      expected.map((index) => index.name).sort(),
    );
    const byName = (rows: readonly ParsedIndex[]): ParsedIndex[] =>
      [...rows].sort((a, b) => a.name.localeCompare(b.name));
    expect(byName(parsed)).toEqual(byName(expected));
  });

  it.each(TABLES)('NFR-901 %s FK 열·참조·삭제 규칙이 07 1.4와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listForeignKeys(table));
    const expected = FOREIGN_KEYS[table] ?? [];
    const deferred = DEFERRED_FKS[table] ?? [];

    const actualByKey = new Map(actual.map((fk) => [fkKey(fk), fk]));
    for (const fk of expected) {
      expect(actualByKey.get(fkKey(fk)), fkKey(fk)).toMatchObject(fk);
    }
    // 기대 목록과 D-409 유예 목록 밖의 FK는 없어야 한다.
    const allowed = new Map([...expected, ...deferred].map((fk) => [fkKey(fk), fk]));
    for (const fk of actual) {
      const match = allowed.get(fkKey(fk));
      expect(match, `예상하지 못한 FK ${fk.name}: ${fkKey(fk)}`).toBeDefined();
      expect(fk.deleteRule).toBe(match?.deleteRule);
    }
  });
});

// ---- 제약 동작 확인(owner 연결, 트랜잭션 후 ROLLBACK) ----

const HASH = 'a'.repeat(64);

interface Fixture {
  userId: string;
  projectId: string;
  documentId: string;
}

const insertOne = async (client: Client, sql: string, params: unknown[] = []): Promise<string> => {
  const { rows } = await client.query<{ id: string }>(`${sql} returning id`, params);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`INSERT 결과가 없음: ${sql}`);
  return id;
};

const insertUser = (client: Client, loginId = 'owner'): Promise<string> =>
  insertOne(
    client,
    `insert into users (id, login_id, password_hash) values (gen_random_uuid(), $1, 'x')`,
    [loginId],
  );

// 사용자 → 프로젝트 → 문서(draft, 버전 없음) 한 벌을 만든다.
const insertFixture = async (client: Client): Promise<Fixture> => {
  const userId = await insertUser(client);
  const projectId = await insertOne(
    client,
    `insert into projects (id, owner_id, title, genre_template, keywords,
       copyright_text_warn_chars, copyright_text_block_chars)
     values (gen_random_uuid(), $1, '제목', 'fantasy', '{키워드}', 50, 200)`,
    [userId],
  );
  const documentId = await insertOne(
    client,
    `insert into documents (id, owner_id, project_id, type)
     values (gen_random_uuid(), $1, $2, 'characters')`,
    [userId, projectId],
  );
  return { userId, projectId, documentId };
};

const insertVersion = (client: Client, f: Fixture, contentHash = HASH): Promise<string> =>
  insertOne(
    client,
    `insert into document_versions (id, owner_id, project_id, document_id, document_type,
       version_no, content, content_hash, char_count, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 'characters', 1, '본문', $4, 2, 'human', 'human_edit')`,
    [f.userId, f.projectId, f.documentId, contentHash],
  );

// 문장이 code(및 constraint) PG 오류로 실패하는지 확인한다.
const expectPgError = async (
  promise: Promise<unknown>,
  code: string,
  constraint?: string | readonly string[],
): Promise<void> => {
  const error = (await promise.then(
    () => undefined,
    (e: unknown) => e,
  )) as DatabaseError | undefined;
  expect(error, '제약 위반 오류가 나야 함').toBeDefined();
  expect(error?.code).toBe(code);
  if (constraint === undefined) return;
  const names = typeof constraint === 'string' ? [constraint] : constraint;
  expect(names).toContain(error?.constraint);
};

describe('T-102 07 5.x 제약 동작', () => {
  it('FR-125 대문자 해시 INSERT는 23514(sessions·document_versions)', async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      await expectPgError(
        client.query(
          `insert into sessions (id, user_id, token_hash, expires_at)
           values (gen_random_uuid(), $1, $2, now())`,
          [userId, 'A'.repeat(64)],
        ),
        '23514',
        'sessions_token_hash_ck',
      );
    });
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await expectPgError(
        insertVersion(client, f, 'F'.repeat(64)),
        '23514',
        'document_versions_hash_ck',
      );
    });
  });

  it('07 5.5 documents status=approved인데 버전이 없으면 23514', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await expectPgError(
        client.query(`update documents set status = 'approved' where id = $1`, [f.documentId]),
        '23514',
        ['documents_approved_current_ck', 'documents_current_version_required_ck'],
      );
    });
  });

  it('07 5.1 users.login_id 대문자는 23514', async () => {
    await withRollback(async (client) => {
      await expectPgError(insertUser(client, 'Owner'), '23514', 'users_login_id_ck');
    });
  });

  it('07 5.8 dictionary_entries 별칭과 정규화 별칭 개수가 다르면 23514', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const versionId = await insertVersion(client, f);
      await expectPgError(
        client.query(
          `insert into dictionary_entries (id, owner_id, project_id, name, normalized_name, kind,
             source_document_type, source_version_id, source_section, aliases, normalized_aliases)
           values (gen_random_uuid(), $1, $2, '이름', '이름', 'person', 'characters', $3, '인물',
             '{별칭1,별칭2}', '{별칭1}')`,
          [f.userId, f.projectId, versionId],
        ),
        '23514',
        'dictionary_entries_normalized_aliases_ck',
      );
    });
  });

  it('07 1.4 사용자를 지우면 sessions가 연쇄 삭제된다(CASCADE)', async () => {
    await withRollback(async (client) => {
      const userId = await insertUser(client);
      await client.query(
        `insert into sessions (id, user_id, token_hash, expires_at)
         values (gen_random_uuid(), $1, $2, now() + interval '1 day')`,
        [userId, HASH],
      );
      await client.query('delete from users where id = $1', [userId]);
      const { rows } = await client.query<{ n: number }>(
        'select count(*)::int as n from sessions where user_id = $1',
        [userId],
      );
      expect(rows[0]?.n).toBe(0);
    });
  });

  it('07 1.4 문서가 있는 프로젝트 DELETE는 23503(RESTRICT)', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      // FK RESTRICT만 보려고 물리 삭제 금지 트리거(07 9.1, T-105)를 이 트랜잭션에서만 끈다(owner 계정, ROLLBACK으로 복구).
      await client.query('alter table projects disable trigger projects_no_delete');
      await expectPgError(
        client.query('delete from projects where id = $1', [f.projectId]),
        '23503',
        'documents_project_id_projects_id_fk',
      );
    });
  });
});
