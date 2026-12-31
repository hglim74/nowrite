// 07 5.9~5.15 CHECK·인덱스·FK 대조와 제약 위반 통합 테스트(T-103, D-436·D-440).
// 기대값은 07 5.x "키·인덱스"·"CHECK" 목록과 D-436·D-441 분할분이다. PG가 저장하는 모양에 맞춰
// BETWEEN은 `>= AND <=`, IN은 `= ANY ARRAY[...]`, NOT IN은 `<> ALL ARRAY[...]`로 펼쳐 적는다.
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

const EPISODE_AI_SOURCES = "ARRAY['ai_generate', 'ai_regenerate_full', 'ai_regenerate_beat']";

const CHECKS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  episodes: {
    episodes_number_ck: 'number >= 1',
    episodes_locked_ck:
      "status = 'locked' = locked_at IS NOT NULL AND locked_version_id IS NOT NULL",
    episodes_locked_current_ck: "status <> 'locked' OR locked_version_id = current_version_id",
    episodes_generating_ck: "status = 'generating' = pre_job_status IS NOT NULL",
    episodes_pre_job_status_ck:
      "pre_job_status IS NULL OR pre_job_status = ANY ARRAY['beats_approved', 'in_review', 'editing', 'blocked']",
    episodes_discarded_ck: "status = 'discarded' = discarded_at IS NOT NULL",
    episodes_pending_versions_ck:
      "status <> 'pending' OR current_beats_version_id IS NULL AND current_version_id IS NULL",
    episodes_beats_required_ck: "status = 'pending' OR current_beats_version_id IS NOT NULL",
    episodes_current_version_required_ck:
      "status <> ALL ARRAY['checking', 'in_review', 'editing', 'blocked', 'locked'] OR current_version_id IS NOT NULL",
  },
  episode_beats_versions: {
    episode_beats_versions_beat_count_ck: 'beat_count >= 1 AND beat_count <= 10',
    episode_beats_versions_beats_ck:
      "jsonb_typeof(beats) = 'array' AND jsonb_array_length(beats) = beat_count",
    episode_beats_versions_ai_created_by_ck: "source <> 'ai_generate' OR created_by = 'ai'",
    episode_beats_versions_job_id_ck: "source <> 'ai_generate' OR job_id IS NOT NULL",
    episode_beats_versions_human_created_by_ck: "source <> 'human_edit' OR created_by = 'human'",
    episode_beats_versions_hash_ck: hex64('content_hash'),
    episode_beats_versions_instruction_len_ck: 'char_length(instruction) <= 4000',
    episode_beats_versions_version_no_ck: 'version_no >= 1',
  },
  episode_versions: {
    episode_versions_body_len_ck: 'char_length(body) <= 30000',
    episode_versions_version_no_ck: 'version_no >= 1',
    episode_versions_segments_ck: 'cardinality(segments) >= 1 AND cardinality(segments) <= 10',
    episode_versions_segment_char_counts_ck:
      'cardinality(segments) = cardinality(segment_char_counts)',
    episode_versions_beat_index_ck: "source = 'ai_regenerate_beat' = beat_index IS NOT NULL",
    episode_versions_beat_index_range_ck:
      'beat_index IS NULL OR beat_index >= 1 AND beat_index <= cardinality(segments)',
    episode_versions_revert_ck: "source = 'revert' = reverted_from_version_id IS NOT NULL",
    episode_versions_ai_created_by_ck: `source <> ALL ${EPISODE_AI_SOURCES} OR created_by = 'ai'`,
    episode_versions_job_id_ck: `source <> ALL ${EPISODE_AI_SOURCES} OR job_id IS NOT NULL`,
    episode_versions_human_created_by_ck: "source <> 'human_edit' OR created_by = 'human'",
    episode_versions_hash_ck: hex64('content_hash'),
    episode_versions_char_count_ck: 'char_count >= 0',
    episode_versions_instruction_len_ck: 'char_length(instruction) <= 4000',
  },
  episode_chunks: {
    episode_chunks_content_len_ck: 'char_length(content) >= 1 AND char_length(content) <= 600',
    episode_chunks_offset_ck: 'start_offset >= 0 AND end_offset > start_offset',
  },
  consistency_check_results: {
    consistency_check_results_findings_ck:
      "jsonb_typeof(findings) = 'array' AND jsonb_array_length(findings) <= 30",
    consistency_check_results_clean_ck: "status = 'clean' = jsonb_array_length(findings) = 0",
    consistency_check_results_counts_ck:
      'count_high + count_medium + count_low = jsonb_array_length(findings)',
    consistency_check_results_story_state_as_of_ck: 'story_state_as_of >= 0',
  },
  episode_summaries: {
    episode_summaries_headline_len_ck: 'char_length(headline) >= 1 AND char_length(headline) <= 80',
    episode_summaries_summary_len_ck: 'char_length(summary) >= 300 AND char_length(summary) <= 600',
    episode_summaries_state_delta_len_ck: 'char_length(state_delta::text) <= 20000',
  },
  story_states: {
    story_states_as_of_episode_ck: 'as_of_episode >= 1',
    story_states_last_fact_no_ck: 'last_fact_no >= 0',
    story_states_size_ck:
      'char_length(characters::text) + char_length(facts::text) + char_length(foreshadowing::text) <= 1000000',
  },
};

const btree = (
  name: string,
  columns: string[],
  unique = false,
  where: string | null = null,
): ParsedIndex => ({
  name,
  unique,
  method: 'btree',
  columns,
  with: null,
  where: where === null ? null : normalizeCheckDef(where),
});

// PK·UNIQUE 제약이 만드는 인덱스까지 포함한 전체 목록이다. `DESC`는 PG 기본이 NULLS FIRST라 그 표기가 생략된다.
const INDEXES: Readonly<Record<string, readonly ParsedIndex[]>> = {
  episodes: [
    btree('episodes_pkey', ['id'], true),
    btree(
      'episodes_project_number_active_uq',
      ['project_id', 'number'],
      true,
      "status <> 'discarded'",
    ),
    btree(
      'episodes_one_in_progress_uq',
      ['project_id'],
      true,
      "status <> ALL ARRAY['pending', 'locked', 'discarded']",
    ),
    btree('episodes_project_status_idx', ['project_id', 'status']),
    btree('episodes_project_number_idx', ['project_id', 'number']),
  ],
  episode_beats_versions: [
    btree('episode_beats_versions_pkey', ['id'], true),
    btree('episode_beats_versions_ep_no_uq', ['episode_id', 'version_no'], true),
    btree('episode_beats_versions_id_ep_uq', ['id', 'episode_id'], true),
  ],
  episode_versions: [
    btree('episode_versions_pkey', ['id'], true),
    btree('episode_versions_ep_no_uq', ['episode_id', 'version_no'], true),
    btree('episode_versions_id_ep_uq', ['id', 'episode_id'], true),
    btree('episode_versions_hash_idx', ['episode_id', 'content_hash']),
  ],
  episode_chunks: [
    btree('episode_chunks_pkey', ['id'], true),
    btree('episode_chunks_version_idx', ['episode_version_id', 'chunk_index']),
    btree('episode_chunks_owner_idx', ['owner_id', 'project_id']),
    {
      name: 'episode_chunks_embedding_hnsw',
      unique: false,
      method: 'hnsw',
      columns: ['embedding vector_cosine_ops'],
      with: "m='16', ef_construction='64'",
      where: null,
    },
  ],
  consistency_check_results: [
    btree('consistency_check_results_pkey', ['id'], true),
    btree('consistency_results_version_idx', ['episode_version_id', 'created_at DESC']),
    btree('consistency_results_project_idx', ['project_id', 'created_at']),
  ],
  episode_summaries: [
    btree('episode_summaries_pkey', ['id'], true),
    btree('episode_summaries_episode_uq', ['episode_id'], true),
    btree('episode_summaries_project_no_uq', ['project_id', 'episode_number'], true),
  ],
  story_states: [
    btree('story_states_pkey', ['id'], true),
    btree('story_states_project_asof_uq', ['project_id', 'as_of_episode'], true),
    btree('story_states_summary_uq', ['source_summary_id'], true),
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
const episodeFk = restrict(['episode_id'], 'episodes');
const episodeVersionFk = restrict(['episode_version_id'], 'episode_versions');

// 07 1.4: 이 7개 테이블의 FK는 모두 RESTRICT다. 복합 FK 4개는 버전이 같은 회차의 것인지 DB가 보장한다.
const FOREIGN_KEYS: Readonly<Record<string, readonly ExpectedFk[]>> = {
  episodes: [
    ownerFk,
    projectFk,
    restrict(['current_beats_version_id', 'id'], 'episode_beats_versions', ['id', 'episode_id']),
    restrict(['current_version_id', 'id'], 'episode_versions', ['id', 'episode_id']),
    restrict(['locked_version_id', 'id'], 'episode_versions', ['id', 'episode_id']),
  ],
  episode_beats_versions: [ownerFk, projectFk, episodeFk],
  episode_versions: [
    ownerFk,
    projectFk,
    episodeFk,
    restrict(['beats_version_id', 'episode_id'], 'episode_beats_versions', ['id', 'episode_id']),
    restrict(['reverted_from_version_id'], 'episode_versions'),
  ],
  episode_chunks: [ownerFk, projectFk, episodeFk, episodeVersionFk],
  consistency_check_results: [ownerFk, projectFk, episodeFk, episodeVersionFk],
  episode_summaries: [ownerFk, projectFk, episodeFk, episodeVersionFk],
  story_states: [ownerFk, projectFk, restrict(['source_summary_id'], 'episode_summaries')],
};

// D-435: T-104가 대상 테이블과 함께 추가하는 FK. 있어도 없어도 이 테스트는 통과해야 한다.
const jobFk = restrict(['job_id'], 'jobs');
const DEFERRED_FKS: Readonly<Record<string, readonly ExpectedFk[]>> = {
  episodes: [restrict(['discarded_by_plan_revision_id'], 'plan_revisions')],
  episode_beats_versions: [jobFk],
  episode_versions: [jobFk],
  consistency_check_results: [jobFk],
  episode_summaries: [jobFk],
};

const TABLES = Object.keys(CHECKS);

const normalizeChecks = (checks: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(checks).map(([name, definition]) => [name, normalizeCheckDef(definition)]),
  );

const fkKey = ({ columns, refTable, refColumns }: ExpectedFk): string =>
  `${columns.join(',')}→${refTable}(${refColumns.join(',')})`;

const byName = (rows: readonly ParsedIndex[]): ParsedIndex[] =>
  [...rows].sort((a, b) => a.name.localeCompare(b.name));

describe('T-103 07 5.9~5.15 스키마 — CHECK·인덱스·FK', () => {
  it.each(TABLES)('NFR-901 FR-222 %s CHECK 제약이 07 5.x·D-436과 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listChecks(table));
    const expected = normalizeChecks(CHECKS[table] ?? {});

    expect(actual.map((check) => check.name).sort()).toEqual(Object.keys(expected).sort());
    expect(
      Object.fromEntries(actual.map((check) => [check.name, normalizeCheckDef(check.definition)])),
    ).toEqual(expected);
  });

  it.each(TABLES)('NFR-901 FR-222 %s 인덱스가 07 5.x 키·인덱스와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listIndexes(table));
    const parsed = actual.map((index) => parseIndexDef(index.definition));

    expect(byName(parsed)).toEqual(byName(INDEXES[table] ?? []));
  });

  it('FR-253 story_states_project_asof_uq UNIQUE(project_id, as_of_episode)가 있다', async () => {
    const actual = await withCatalog((catalog) => catalog.listIndexes('story_states'));
    const index = actual
      .map((row) => parseIndexDef(row.definition))
      .find((row) => row.name === 'story_states_project_asof_uq');

    expect(index).toMatchObject({
      unique: true,
      columns: ['project_id', 'as_of_episode'],
      where: null,
    });
  });

  it.each(TABLES)('NFR-901 %s FK 열·참조·삭제 규칙이 07 1.4와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listForeignKeys(table));
    const expected = FOREIGN_KEYS[table] ?? [];
    const deferred = DEFERRED_FKS[table] ?? [];

    const actualByKey = new Map(actual.map((fk) => [fkKey(fk), fk]));
    for (const fk of expected) {
      expect(actualByKey.get(fkKey(fk)), fkKey(fk)).toMatchObject(fk);
    }
    // 기대 목록과 D-435 유예 목록 밖의 FK는 없어야 한다.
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
}

// 본문 버전까지 만든 회차 한 벌. 회차 상태는 pending 그대로다.
interface EpisodeChain {
  episodeId: string;
  beatsId: string;
  versionId: string;
}

const insertOne = async (client: Client, sql: string, params: unknown[] = []): Promise<string> => {
  const { rows } = await client.query<{ id: string }>(`${sql} returning id`, params);
  const id = rows[0]?.id;
  if (id === undefined) throw new Error(`INSERT 결과가 없음: ${sql}`);
  return id;
};

// 사용자 → 프로젝트 한 벌을 만든다.
const insertFixture = async (client: Client): Promise<Fixture> => {
  const userId = await insertOne(
    client,
    `insert into users (id, login_id, password_hash) values (gen_random_uuid(), 'owner', 'x')`,
  );
  const projectId = await insertOne(
    client,
    `insert into projects (id, owner_id, title, genre_template, keywords,
       copyright_text_warn_chars, copyright_text_block_chars)
     values (gen_random_uuid(), $1, '제목', 'fantasy', '{키워드}', 50, 200)`,
    [userId],
  );
  return { userId, projectId };
};

const insertEpisode = (client: Client, f: Fixture, number: number): Promise<string> =>
  insertOne(
    client,
    `insert into episodes (id, owner_id, project_id, number)
     values (gen_random_uuid(), $1, $2, $3)`,
    [f.userId, f.projectId, number],
  );

const insertBeats = (client: Client, f: Fixture, episodeId: string): Promise<string> =>
  insertOne(
    client,
    `insert into episode_beats_versions (id, owner_id, project_id, episode_id, version_no,
       beats, beat_count, content_hash, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, '[{"title":"비트"}]', 1, $4, 'human', 'human_edit')`,
    [f.userId, f.projectId, episodeId, HASH],
  );

const insertVersion = (
  client: Client,
  f: Fixture,
  episodeId: string,
  beatsId: string,
): Promise<string> =>
  insertOne(
    client,
    `insert into episode_versions (id, owner_id, project_id, episode_id, version_no,
       beats_version_id, segments, body, content_hash, char_count, segment_char_counts,
       length_result, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, $4, '{본문}', '본문', $5, 2, '{2}', '{}',
       'human', 'human_edit')`,
    [f.userId, f.projectId, episodeId, beatsId, HASH],
  );

const insertChain = async (client: Client, f: Fixture, number: number): Promise<EpisodeChain> => {
  const episodeId = await insertEpisode(client, f, number);
  const beatsId = await insertBeats(client, f, episodeId);
  const versionId = await insertVersion(client, f, episodeId, beatsId);
  return { episodeId, beatsId, versionId };
};

// 비트가 있어야 하는 상태(beats_draft·discarded 등)로 옮긴다. 본문 버전은 붙이지 않는다.
const setBeatsStatus = (
  client: Client,
  episodeId: string,
  beatsId: string,
  status: string,
): Promise<unknown> =>
  client.query(
    `update episodes set status = $3::episode_status, current_beats_version_id = $2,
       discarded_at = case when $3::text = 'discarded' then now() end
     where id = $1`,
    [episodeId, beatsId, status],
  );

// job_id FK는 T-104가 붙였다(D-435). 회차를 대상으로 한 queued 요약 작업 하나를 만든다.
const insertSummaryJob = (client: Client, f: Fixture, episodeId: string): Promise<string> =>
  insertOne(
    client,
    `insert into jobs (id, owner_id, project_id, type, queue, target_type, target_id, payload)
     values (gen_random_uuid(), $1, $2, 'episode_summary', 'maintenance', 'episode', $3, '{}')`,
    [f.userId, f.projectId, episodeId],
  );

const insertSummary = async (
  client: Client,
  f: Fixture,
  chain: EpisodeChain,
  number: number,
  summary = '가'.repeat(300),
): Promise<string> =>
  insertOne(
    client,
    `insert into episode_summaries (id, owner_id, project_id, episode_id, episode_number,
       episode_version_id, headline, summary, state_delta, model, job_id)
     values (gen_random_uuid(), $1, $2, $3, $4, $5, '한 줄', $6, '{}', 'fake', $7)`,
    [
      f.userId,
      f.projectId,
      chain.episodeId,
      number,
      chain.versionId,
      summary,
      await insertSummaryJob(client, f, chain.episodeId),
    ],
  );

const insertStoryState = (
  client: Client,
  f: Fixture,
  summaryId: string,
  asOf: number,
): Promise<string> =>
  insertOne(
    client,
    `insert into story_states (id, owner_id, project_id, as_of_episode, source_summary_id)
     values (gen_random_uuid(), $1, $2, $3, $4)`,
    [f.userId, f.projectId, asOf, summaryId],
  );

// 문장이 code(및 constraint) PG 오류로 실패하는지 확인한다.
const expectPgError = async (
  promise: Promise<unknown>,
  code: string,
  constraint: string,
): Promise<void> => {
  const error = (await promise.then(
    () => undefined,
    (e: unknown) => e,
  )) as DatabaseError | undefined;
  expect(error, '제약 위반 오류가 나야 함').toBeDefined();
  expect(error?.code).toBe(code);
  expect(error?.constraint).toBe(constraint);
};

describe('T-103 07 5.9~5.15 제약 동작', () => {
  it('TE-19 AC-362-2 같은 번호 활성 회차 2개는 23505', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertEpisode(client, f, 1);
      await expectPgError(
        insertEpisode(client, f, 1),
        '23505',
        'episodes_project_number_active_uq',
      );
    });
  });

  it('TE-19 AC-362-2 discarded 1행과 같은 번호 활성 1행은 공존한다', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const discardedId = await insertEpisode(client, f, 1);
      const beatsId = await insertBeats(client, f, discardedId);
      await setBeatsStatus(client, discardedId, beatsId, 'discarded');

      await insertEpisode(client, f, 1);
      const { rows } = await client.query<{ n: number }>(
        'select count(*)::int as n from episodes where project_id = $1 and number = 1',
        [f.projectId],
      );
      expect(rows[0]?.n).toBe(2);
    });
  });

  it('02 5.1 진행 중 회차 2개는 23505', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const first = await insertEpisode(client, f, 1);
      await setBeatsStatus(client, first, await insertBeats(client, f, first), 'beats_draft');
      const second = await insertEpisode(client, f, 2);
      const secondBeats = await insertBeats(client, f, second);
      await expectPgError(
        setBeatsStatus(client, second, secondBeats, 'beats_approved'),
        '23505',
        'episodes_one_in_progress_uq',
      );
    });
  });

  it('FR-253 같은 프로젝트·as_of 상태 기록 2개는 23505', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const first = await insertSummary(client, f, await insertChain(client, f, 1), 1);
      const second = await insertSummary(client, f, await insertChain(client, f, 2), 2);
      await insertStoryState(client, f, first, 1);
      await expectPgError(
        insertStoryState(client, f, second, 1),
        '23505',
        'story_states_project_asof_uq',
      );
    });
  });

  it('07 5.9 locked인데 locked_at·locked_version_id가 없으면 23514', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const chain = await insertChain(client, f, 1);
      await expectPgError(
        client.query(
          `update episodes set status = 'locked', current_beats_version_id = $2,
             current_version_id = $3
           where id = $1`,
          [chain.episodeId, chain.beatsId, chain.versionId],
        ),
        '23514',
        'episodes_locked_ck',
      );
    });
  });

  it('FR-234 일관성 검사 지적 31개는 23514', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const chain = await insertChain(client, f, 1);
      const findings = JSON.stringify(Array.from({ length: 31 }, () => ({ severity: 'low' })));
      await expectPgError(
        client.query(
          `insert into consistency_check_results (id, owner_id, project_id, episode_id,
             episode_version_id, job_id, status, count_low, model, story_state_as_of, findings,
             checked_at)
           values (gen_random_uuid(), $1, $2, $3, $4, gen_random_uuid(), 'issues_found', 31,
             'fake', 0, $5, now())`,
          [f.userId, f.projectId, chain.episodeId, chain.versionId, findings],
        ),
        '23514',
        'consistency_check_results_findings_ck',
      );
    });
  });

  it('FR-252 요약 299자는 23514', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const chain = await insertChain(client, f, 1);
      await expectPgError(
        insertSummary(client, f, chain, 1, '가'.repeat(299)),
        '23514',
        'episode_summaries_summary_len_ck',
      );
    });
  });

  it('07 5.9 다른 회차의 본문 버전을 current_version_id에 넣으면 23503(복합 FK)', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const mine = await insertChain(client, f, 1);
      const other = await insertChain(client, f, 2);
      await expectPgError(
        client.query(
          `update episodes set status = 'editing', current_beats_version_id = $2,
             current_version_id = $3
           where id = $1`,
          [mine.episodeId, mine.beatsId, other.versionId],
        ),
        '23503',
        'episodes_current_version_fk',
      );
    });
  });
});
