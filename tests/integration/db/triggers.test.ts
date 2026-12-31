// 07 9.1·9.3 DB 트리거 통합 테스트(T-105, 14 5.5). 앱 계정(nowrite_app)으로 붙어 트리거가 앱 권한의 수정·삭제를 막는지 본다.
// 오류가 난 문장 뒤에도 같은 트랜잭션을 이어 쓰려고 위반 문장은 SAVEPOINT 안에서 실행하고 되돌린다.
// plan_revisions_guard·approvals_gate_check(07 9.2·9.4)는 T-105 B 범위다.
import { randomUUID } from 'node:crypto';

import type { Client, DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';

import { withRollback } from '../../helpers/db-catalog';

const HASH = 'a'.repeat(64);

// 07 1.3 append-only 11개(D-94).
const APPEND_ONLY_TABLES = [
  'copyright_reports',
  'copyright_findings',
  'approvals',
  'copyright_settings_history',
  'document_versions',
  'episode_beats_versions',
  'episode_versions',
  'consistency_check_results',
  'episode_summaries',
  'story_states',
  'project_settings_revisions',
] as const;

type AppendOnlyTable = (typeof APPEND_ONLY_TABLES)[number];

interface Fixture {
  userId: string;
  projectId: string;
  documentId: string;
  episode: EpisodeChain;
  rows: Record<AppendOnlyTable, string>;
}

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

const insertDocumentWithVersion = async (
  client: Client,
  userId: string,
  projectId: string,
  type: string,
): Promise<{ documentId: string; versionId: string }> => {
  const documentId = await insertOne(
    client,
    `insert into documents (id, owner_id, project_id, type)
     values (gen_random_uuid(), $1, $2, $3)`,
    [userId, projectId, type],
  );
  const versionId = await insertOne(
    client,
    `insert into document_versions (id, owner_id, project_id, document_id, document_type,
       version_no, content, content_hash, char_count, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, $4, 1, '본문', $5, 2, 'human', 'human_edit')`,
    [userId, projectId, documentId, type, HASH],
  );
  return { documentId, versionId };
};

// 끝난 작업이라 jobs_active_target_uq에 걸리지 않는다.
const insertJob = (
  client: Client,
  userId: string,
  projectId: string,
  job: { type: string; queue: string; targetType: string; targetId: string },
): Promise<string> =>
  insertOne(
    client,
    `insert into jobs (id, owner_id, project_id, type, queue, status, target_type, target_id,
       payload, started_at, finished_at)
     values (gen_random_uuid(), $1, $2, $3::job_type, $4::job_queue, 'succeeded',
       $5::job_target_type, $6, '{}', now(), now())`,
    [userId, projectId, job.type, job.queue, job.targetType, job.targetId],
  );

const insertEpisodeChain = async (
  client: Client,
  userId: string,
  projectId: string,
  number: number,
): Promise<EpisodeChain> => {
  const episodeId = await insertOne(
    client,
    `insert into episodes (id, owner_id, project_id, number)
     values (gen_random_uuid(), $1, $2, $3)`,
    [userId, projectId, number],
  );
  const beatsId = await insertOne(
    client,
    `insert into episode_beats_versions (id, owner_id, project_id, episode_id, version_no,
       beats, beat_count, content_hash, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, '[{"title":"비트"}]', 1, $4, 'human', 'human_edit')`,
    [userId, projectId, episodeId, HASH],
  );
  const versionId = await insertOne(
    client,
    `insert into episode_versions (id, owner_id, project_id, episode_id, version_no,
       beats_version_id, segments, body, content_hash, char_count, segment_char_counts,
       length_result, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, $4, '{본문}', '본문', $5, 2, '{2}', '{}',
       'human', 'human_edit')`,
    [userId, projectId, episodeId, beatsId, HASH],
  );
  return { episodeId, beatsId, versionId };
};

// 사용자 → 프로젝트 → 11개 append-only 테이블에 1행씩.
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
  const projectSettingsRevision = await insertOne(
    client,
    `insert into project_settings_revisions (id, owner_id, project_id, rev, title, genre_template,
       keywords, forbidden_elements, idea_memo, input_hash)
     values (gen_random_uuid(), $1, $2, 1, '제목', 'fantasy', '{키워드}', '{}', '', $3)`,
    [userId, projectId, HASH],
  );
  const copyrightSettings = await insertOne(
    client,
    `insert into copyright_settings_history (id, owner_id, project_id, warn_before, block_before,
       warn_after, block_after, changed_by)
     values (gen_random_uuid(), $1, $2, 50, 200, 60, 200, $1)`,
    [userId, projectId],
  );
  const arc = await insertDocumentWithVersion(client, userId, projectId, 'arc_structure');
  const outline = await insertDocumentWithVersion(client, userId, projectId, 'episode_outline');

  const reportJobId = await insertJob(client, userId, projectId, {
    type: 'copyright_check',
    queue: 'check',
    targetType: 'document',
    targetId: arc.documentId,
  });
  const report = await insertOne(
    client,
    `insert into copyright_reports (id, owner_id, project_id, target_type, document_id,
       document_type, document_version_id, version_no, content_hash, verdict, items,
       check_started_at, check_completed_at, engine, settings_snapshot, corpus_snapshot,
       job_id, duration_ms, disclaimer_version, report_hash, prev_report_hash)
     values (gen_random_uuid(), $1, $2, 'document', $3, 'arc_structure', $4, 1, $5, 'pass',
       '[{},{},{},{},{},{}]', now(), now(), '{}', '{}', '{}', $6, 0, '2026-12-28', $5, null)`,
    [userId, projectId, arc.documentId, arc.versionId, HASH, reportJobId],
  );
  const finding = await insertOne(
    client,
    `insert into copyright_findings (id, owner_id, project_id, report_id, item_code, ordinal,
       verdict, unlocated, evidence)
     values (gen_random_uuid(), $1, $2, $3, 'proper_noun', 1, 'pass', true, '근거')`,
    [userId, projectId, report],
  );

  const episode = await insertEpisodeChain(client, userId, projectId, 1);
  const consistencyJobId = await insertJob(client, userId, projectId, {
    type: 'consistency_check',
    queue: 'check',
    targetType: 'episode',
    targetId: episode.episodeId,
  });
  const consistency = await insertOne(
    client,
    `insert into consistency_check_results (id, owner_id, project_id, episode_id,
       episode_version_id, job_id, status, model, story_state_as_of, checked_at)
     values (gen_random_uuid(), $1, $2, $3, $4, $5, 'clean', 'fake', 0, now())`,
    [userId, projectId, episode.episodeId, episode.versionId, consistencyJobId],
  );
  const summaryJobId = await insertJob(client, userId, projectId, {
    type: 'episode_summary',
    queue: 'maintenance',
    targetType: 'episode',
    targetId: episode.episodeId,
  });
  const summary = await insertOne(
    client,
    `insert into episode_summaries (id, owner_id, project_id, episode_id, episode_number,
       episode_version_id, headline, summary, state_delta, model, job_id)
     values (gen_random_uuid(), $1, $2, $3, 1, $4, '한 줄', $5, '{}', 'fake', $6)`,
    [userId, projectId, episode.episodeId, episode.versionId, '가'.repeat(300), summaryJobId],
  );
  const storyState = await insertOne(
    client,
    `insert into story_states (id, owner_id, project_id, as_of_episode, source_summary_id)
     values (gen_random_uuid(), $1, $2, 1, $3)`,
    [userId, projectId, summary],
  );

  // 보고서가 필요 없는 조정 승인. 승인 게이트(07 9.4)는 document·episode 승인만 본다.
  const planRevisionId = randomUUID();
  const planJobId = await insertJob(client, userId, projectId, {
    type: 'plan_revision',
    queue: 'generation',
    targetType: 'plan_revision',
    targetId: planRevisionId,
  });
  await client.query(
    `insert into plan_revisions (id, owner_id, project_id, status, kind, old_total, new_total,
       locked_count_at_request, story_state_as_of, basis_arc_version_id, basis_outline_version_id,
       job_id)
     values ($1, $2, $3, 'generating', 'extend', 10, 20, 0, 0, $4, $5, $6)`,
    [planRevisionId, userId, projectId, arc.versionId, outline.versionId, planJobId],
  );
  const approval = await insertOne(
    client,
    `insert into approvals (id, owner_id, project_id, target_type, decision, approver_id,
       plan_revision_id)
     values (gen_random_uuid(), $1, $2, 'plan_revision', 'approve', $1, $3)`,
    [userId, projectId, planRevisionId],
  );

  return {
    userId,
    projectId,
    documentId: arc.documentId,
    episode,
    rows: {
      copyright_reports: report,
      copyright_findings: finding,
      approvals: approval,
      copyright_settings_history: copyrightSettings,
      document_versions: arc.versionId,
      episode_beats_versions: episode.beatsId,
      episode_versions: episode.versionId,
      consistency_check_results: consistency,
      episode_summaries: summary,
      story_states: storyState,
      project_settings_revisions: projectSettingsRevision,
    },
  };
};

// SAVEPOINT 안에서 문장을 실행해 PG 오류를 돌려주고 되돌린다. 성공하면 undefined다.
const tryInSavepoint = async (
  client: Client,
  sql: string,
  params: unknown[],
): Promise<DatabaseError | undefined> => {
  await client.query('savepoint trigger_case');
  try {
    await client.query(sql, params);
    await client.query('release savepoint trigger_case');
    return undefined;
  } catch (error) {
    await client.query('rollback to savepoint trigger_case');
    return error as DatabaseError;
  }
};

const expectTriggerError = (
  error: DatabaseError | undefined,
  message: string,
  detail: string,
): void => {
  expect(error, '트리거 오류가 나야 함').toBeDefined();
  expect(error?.code).toBe('P0001');
  expect(error?.message).toBe(message);
  expect(error?.detail).toBe(detail);
};

const countRows = async (client: Client, table: string, id: string): Promise<number> => {
  const { rows } = await client.query<{ n: number }>(
    `select count(*)::int as n from ${table} where id = $1`,
    [id],
  );
  return rows[0]?.n ?? 0;
};

// 회차를 비트·본문이 있는 상태로 옮긴다. locked는 07 5.9 CHECK에 맞춰 locked_at·locked_version_id를 채운다.
const setEpisodeStatus = (
  client: Client,
  chain: EpisodeChain,
  status: 'beats_draft' | 'editing' | 'locked' | 'discarded',
): Promise<unknown> =>
  client.query(
    `update episodes set status = $4::episode_status, current_beats_version_id = $2,
       current_version_id = case when $4::text = 'beats_draft' then null else $3::uuid end,
       locked_version_id = case when $4::text = 'locked' then $3::uuid end,
       locked_at = case when $4::text = 'locked' then now() end,
       discarded_at = case when $4::text = 'discarded' then now() end
     where id = $1`,
    [chain.episodeId, chain.beatsId, chain.versionId, status],
  );

describe('T-105 07 9.1 append-only 트리거(nowrite_app)', () => {
  it.each(APPEND_ONLY_TABLES)(
    'EC-CR-18 NFR-501 %s UPDATE·DELETE는 append_only_table 오류',
    async (table) => {
      await withRollback(
        async (client) => {
          const f = await insertFixture(client);
          const id = f.rows[table];

          const updateError = await tryInSavepoint(
            client,
            `update ${table} set created_at = created_at where id = $1`,
            [id],
          );
          expectTriggerError(updateError, 'append_only_table', `${table}:UPDATE`);

          const deleteError = await tryInSavepoint(client, `delete from ${table} where id = $1`, [
            id,
          ]);
          expectTriggerError(deleteError, 'append_only_table', `${table}:DELETE`);

          expect(await countRows(client, table, id)).toBe(1);
        },
        { role: 'app' },
      );
    },
  );

  it('EC-CR-18 append-only 테이블에도 INSERT는 된다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        for (const table of APPEND_ONLY_TABLES) {
          expect(await countRows(client, table, f.rows[table]), table).toBe(1);
        }
      },
      { role: 'app' },
    );
  });
});

describe('T-105 07 9.1 projects·documents 삭제 금지(D-51)', () => {
  it('NFR-502 projects DELETE는 delete_forbidden 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const error = await tryInSavepoint(client, 'delete from projects where id = $1', [
          f.projectId,
        ]);
        expectTriggerError(error, 'delete_forbidden', 'projects');
        expect(await countRows(client, 'projects', f.projectId)).toBe(1);
      },
      { role: 'app' },
    );
  });

  it('NFR-502 documents DELETE는 delete_forbidden 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const error = await tryInSavepoint(client, 'delete from documents where id = $1', [
          f.documentId,
        ]);
        expectTriggerError(error, 'delete_forbidden', 'documents');
        expect(await countRows(client, 'documents', f.documentId)).toBe(1);
      },
      { role: 'app' },
    );
  });

  it('NFR-502 projects·documents UPDATE는 막지 않는다(소프트 삭제·상태 전이용)', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await client.query(`update projects set title = '새 제목' where id = $1`, [f.projectId]);
        await client.query(`update documents set updated_at = now() where id = $1`, [f.documentId]);
      },
      { role: 'app' },
    );
  });
});

describe('T-105 07 9.3 episodes_delete_guard·episodes_locked_guard', () => {
  it('D-39 pending 회차 DELETE는 허용된다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const episodeId = await insertOne(
          client,
          `insert into episodes (id, owner_id, project_id, number)
           values (gen_random_uuid(), $1, $2, 2)`,
          [f.userId, f.projectId],
        );
        await client.query('delete from episodes where id = $1', [episodeId]);
        expect(await countRows(client, 'episodes', episodeId)).toBe(0);
      },
      { role: 'app' },
    );
  });

  it.each(['beats_draft', 'editing', 'locked', 'discarded'] as const)(
    'D-39 %s 회차 DELETE는 delete_forbidden 오류',
    async (status) => {
      await withRollback(
        async (client) => {
          const f = await insertFixture(client);
          await setEpisodeStatus(client, f.episode, status);
          const error = await tryInSavepoint(client, 'delete from episodes where id = $1', [
            f.episode.episodeId,
          ]);
          expectTriggerError(error, 'delete_forbidden', `episodes:${status}`);
          expect(await countRows(client, 'episodes', f.episode.episodeId)).toBe(1);
        },
        { role: 'app' },
      );
    },
  );

  it.each([
    ['status', `status = 'editing', locked_version_id = null, locked_at = null`],
    ['current_version_id', 'current_version_id = null, locked_version_id = null, locked_at = null'],
    ['current_beats_version_id', 'current_beats_version_id = null'],
  ])('02 5.1 locked 회차의 %s 변경은 terminal_status 오류', async (_column, assignment) => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await setEpisodeStatus(client, f.episode, 'locked');
        const error = await tryInSavepoint(
          client,
          `update episodes set ${assignment} where id = $1`,
          [f.episode.episodeId],
        );
        expectTriggerError(error, 'terminal_status', 'episodes:locked');
      },
      { role: 'app' },
    );
  });

  it("02 5.1 discarded 회차를 'pending'으로 되돌리면 terminal_status 오류", async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await setEpisodeStatus(client, f.episode, 'discarded');
        const error = await tryInSavepoint(
          client,
          `update episodes set status = 'pending', current_beats_version_id = null,
             current_version_id = null, discarded_at = null
           where id = $1`,
          [f.episode.episodeId],
        );
        expectTriggerError(error, 'terminal_status', 'episodes:discarded');
      },
      { role: 'app' },
    );
  });

  it('02 5.1 locked 회차의 상태·버전 포인터 밖 컬럼 UPDATE는 허용된다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await setEpisodeStatus(client, f.episode, 'locked');
        await client.query('update episodes set updated_at = now() where id = $1', [
          f.episode.episodeId,
        ]);
      },
      { role: 'app' },
    );
  });

  it('02 5.1 종료 상태가 아닌 회차는 상태·버전 포인터를 바꿀 수 있다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await setEpisodeStatus(client, f.episode, 'editing');
        await setEpisodeStatus(client, f.episode, 'locked');
        const { rows } = await client.query<{ status: string }>(
          'select status from episodes where id = $1',
          [f.episode.episodeId],
        );
        expect(rows[0]?.status).toBe('locked');
      },
      { role: 'app' },
    );
  });
});
