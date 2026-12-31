// 07 9장 DB 트리거 통합 테스트(T-105, 14 5.5). 앱 계정(nowrite_app)으로 붙어 트리거가 앱 권한의 수정·삭제·게이트 우회를
// 막는지 본다. 오류가 난 문장 뒤에도 같은 트랜잭션을 이어 쓰려고 위반 문장은 SAVEPOINT 안에서 실행하고 되돌린다.
// 마지막 describe는 9.6 요약 표를 직접 읽어 DB 트리거 목록과 1:1로 맞춘다.
import { randomUUID } from 'node:crypto';

import type { Client, DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';

import { withRollback } from '../../helpers/db-catalog';
import { extractCodes, parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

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
  // ④ 아크 문서 v1. fixture 보고서(pass, 체인 시작)가 이 버전을 검사했다.
  arcVersionId: string;
  planRevisionId: string;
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
    arcVersionId: arc.versionId,
    planRevisionId,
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

// ---- 07 9.2 plan_revisions_guard ----

// fixture 조정(generating)을 상태 전이 순서대로 옮긴다. 각 단계는 그 전이에서 처음 쓰는 컬럼만 채운다(05 FR-350).
const PLAN_STEPS = {
  proposed: `status = 'proposed', diff = '{"options":[]}', model = 'fake',
    input_filter_result = '{}', updated_at = now()`,
  approved: `status = 'approved', approved_at = now(), selected_option_id = 'option-1',
    locked_count_at_approval = 0, result_arc_version_id = $2, result_outline_version_id = $2,
    updated_at = now()`,
  rejected: `status = 'rejected', rejected_at = now(), updated_at = now()`,
  failed: `status = 'failed', failed_at = now(), failure = '{"code":"LLM_TIMEOUT"}', updated_at = now()`,
} as const;

type PlanStep = keyof typeof PLAN_STEPS;

const movePlanRevision = (client: Client, f: Fixture, step: PlanStep): Promise<unknown> =>
  client.query(
    `update plan_revisions set ${PLAN_STEPS[step]} where id = $1`,
    step === 'approved' ? [f.planRevisionId, f.arcVersionId] : [f.planRevisionId],
  );

const planRevisionStatus = async (client: Client, id: string): Promise<string | undefined> => {
  const { rows } = await client.query<{ status: string }>(
    'select status from plan_revisions where id = $1',
    [id],
  );
  return rows[0]?.status;
};

describe('T-105 07 9.2 plan_revisions_guard(제한 갱신, D-94)', () => {
  it('NFR-502 plan_revisions DELETE는 delete_forbidden 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const error = await tryInSavepoint(client, 'delete from plan_revisions where id = $1', [
          f.planRevisionId,
        ]);
        expectTriggerError(error, 'delete_forbidden', 'plan_revisions');
        expect(await countRows(client, 'plan_revisions', f.planRevisionId)).toBe(1);
      },
      { role: 'app' },
    );
  });

  it.each([
    ['owner_id', 'owner_id = gen_random_uuid()'],
    ['kind·new_total', `kind = 'shrink', new_total = 5`],
    ['old_total', 'old_total = 11'],
    ['instruction', `instruction = '새 방향'`],
    ['locked_count_at_request', 'locked_count_at_request = 1'],
    ['story_state_as_of', 'story_state_as_of = 1'],
    ['basis_outline_version_id', 'basis_outline_version_id = basis_arc_version_id'],
    ['reverts_revision_id', 'reverts_revision_id = id'],
    ['job_id', 'job_id = null'],
    ['created_at', `created_at = created_at - interval '1 day'`],
  ])('NFR-501 %s 변경은 immutable_column 오류', async (_column, assignment) => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const error = await tryInSavepoint(
          client,
          `update plan_revisions set ${assignment} where id = $1`,
          [f.planRevisionId],
        );
        expectTriggerError(error, 'immutable_column', 'plan_revisions');
      },
      { role: 'app' },
    );
  });

  it.each([
    ['diff', 'proposed', `diff = '{"options":[{"id":"x"}]}'`],
    ['model', 'proposed', `model = 'other'`],
    ['input_filter_result', 'proposed', 'input_filter_result = null'],
    ['selected_option_id', 'approved', `selected_option_id = 'option-2'`],
    ['locked_count_at_approval', 'approved', 'locked_count_at_approval = 1'],
    ['result_arc_version_id', 'approved', 'result_arc_version_id = basis_outline_version_id'],
    ['result_outline_version_id', 'approved', 'result_outline_version_id = null'],
    ['approved_at', 'approved', `approved_at = approved_at + interval '1 second'`],
    ['rejected_at', 'rejected', `rejected_at = rejected_at + interval '1 second'`],
    ['failure', 'failed', `failure = '{"code":"OTHER"}'`],
    ['failed_at', 'failed', `failed_at = failed_at + interval '1 second'`],
  ] as const)(
    'NFR-501 이미 쓴 %s 재기록(%s 상태)은 write_once_column 오류',
    async (_column, step, assignment) => {
      await withRollback(
        async (client) => {
          const f = await insertFixture(client);
          if (step === 'approved' || step === 'rejected')
            await movePlanRevision(client, f, 'proposed');
          await movePlanRevision(client, f, step);
          const error = await tryInSavepoint(
            client,
            `update plan_revisions set ${assignment} where id = $1`,
            [f.planRevisionId],
          );
          expectTriggerError(error, 'write_once_column', 'plan_revisions');
        },
        { role: 'app' },
      );
    },
  );

  it.each([
    ['approved', 'proposed'],
    ['rejected', 'proposed'],
    ['failed', 'generating'],
  ] as const)('02 7.1 종료 상태 %s → %s 전이는 terminal_status 오류', async (from, to) => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        if (from !== 'failed') await movePlanRevision(client, f, 'proposed');
        await movePlanRevision(client, f, from);
        const error = await tryInSavepoint(
          client,
          `update plan_revisions set status = $2::plan_revision_status where id = $1`,
          [f.planRevisionId, to],
        );
        expectTriggerError(error, 'terminal_status', 'plan_revisions');
        expect(await planRevisionStatus(client, f.planRevisionId)).toBe(from);
      },
      { role: 'app' },
    );
  });

  it('AC-350-1 TP-01·TP-03 generating → proposed → approved는 허용 컬럼만 써서 통과한다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await movePlanRevision(client, f, 'proposed');
        await movePlanRevision(client, f, 'approved');
        expect(await planRevisionStatus(client, f.planRevisionId)).toBe('approved');
        // 종료 상태여도 updated_at만 바꾸는 UPDATE는 막지 않는다.
        await client.query('update plan_revisions set updated_at = now() where id = $1', [
          f.planRevisionId,
        ]);
      },
      { role: 'app' },
    );
  });

  it('AC-350-1 TP-02 generating → failed, TP-04 proposed → rejected는 통과한다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await movePlanRevision(client, f, 'failed');
        expect(await planRevisionStatus(client, f.planRevisionId)).toBe('failed');
      },
      { role: 'app' },
    );
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await movePlanRevision(client, f, 'proposed');
        await movePlanRevision(client, f, 'rejected');
        expect(await planRevisionStatus(client, f.planRevisionId)).toBe('rejected');
      },
      { role: 'app' },
    );
  });
});

// ---- 07 9.4 approvals_gate_check ----

type ReportTarget =
  | { type: 'document'; documentId: string; versionId: string }
  | { type: 'episode'; chain: EpisodeChain };

// fixture 보고서(report_hash = HASH)에 이어 붙는 n번째 보고서의 해시. 07 9.5 체인 유일 인덱스를 지킨다.
const chainHash = (seq: number): string => seq.toString(16).padStart(64, '0');

// seq번째 추가 보고서. created_at을 seq초 뒤로 둬 같은 트랜잭션 안에서도 최신 순서(G-REPORT)가 정해진다.
const insertReport = async (
  client: Client,
  f: Fixture,
  target: ReportTarget,
  verdict: 'pass' | 'warn' | 'block',
  seq: number,
): Promise<string> => {
  const targetId = target.type === 'document' ? target.documentId : target.chain.episodeId;
  const jobId = await insertJob(client, f.userId, f.projectId, {
    type: 'copyright_check',
    queue: 'check',
    targetType: target.type,
    targetId,
  });
  const targetColumns =
    target.type === 'document'
      ? `document_id, document_type, document_version_id`
      : `episode_id, episode_number, episode_version_id`;
  const targetValues =
    target.type === 'document'
      ? [target.documentId, 'arc_structure', target.versionId]
      : [target.chain.episodeId, 1, target.chain.versionId];
  return insertOne(
    client,
    `insert into copyright_reports (id, owner_id, project_id, target_type, ${targetColumns},
       version_no, content_hash, verdict, finding_count_block, items, check_started_at,
       check_completed_at, engine, settings_snapshot, corpus_snapshot, job_id, duration_ms,
       disclaimer_version, report_hash, prev_report_hash, created_at)
     values (gen_random_uuid(), $1, $2, $3::copyright_target_type, $4, $5, $6, 1, $7,
       $8::copyright_verdict, $9, '[{},{},{},{},{},{}]', now(), now(), '{}', '{}', '{}', $10, 0,
       '2026-12-28', $11, $12, now() + make_interval(secs => $13))`,
    [
      f.userId,
      f.projectId,
      target.type,
      ...targetValues,
      HASH,
      verdict,
      verdict === 'block' ? 1 : 0,
      jobId,
      chainHash(seq),
      seq === 1 ? HASH : chainHash(seq - 1),
      seq,
    ],
  );
};

const insertDocumentApproval = (
  client: Client,
  f: Fixture,
  approval: { versionId: string; reportId: string; reason?: string; decision?: string },
): Promise<DatabaseError | undefined> =>
  tryInSavepoint(
    client,
    `insert into approvals (id, owner_id, project_id, target_type, decision, approver_id, reason,
       copyright_report_id, document_id, document_version_id)
     values (gen_random_uuid(), $1, $2, 'document', $3::approval_decision, $1, $4, $5, $6, $7)`,
    [
      f.userId,
      f.projectId,
      approval.decision ?? 'approve',
      approval.reason ?? null,
      approval.reportId,
      f.documentId,
      approval.versionId,
    ],
  );

const insertEpisodeApproval = (
  client: Client,
  f: Fixture,
  approval: { versionId: string; reportId: string; reason?: string },
): Promise<DatabaseError | undefined> =>
  tryInSavepoint(
    client,
    `insert into approvals (id, owner_id, project_id, target_type, decision, approver_id, reason,
       copyright_report_id, episode_id, episode_version_id)
     values (gen_random_uuid(), $1, $2, 'episode', 'approve', $1, $3, $4, $5, $6)`,
    [
      f.userId,
      f.projectId,
      approval.reason ?? null,
      approval.reportId,
      f.episode.episodeId,
      approval.versionId,
    ],
  );

const expectGateError = (error: DatabaseError | undefined, message: string): void => {
  expect(error, '승인 게이트 오류가 나야 함').toBeDefined();
  expect(error?.code).toBe('P0001');
  expect(error?.message).toBe(message);
};

const countApprovals = async (client: Client, projectId: string): Promise<number> => {
  const { rows } = await client.query<{ n: number }>(
    'select count(*)::int as n from approvals where project_id = $1',
    [projectId],
  );
  return rows[0]?.n ?? 0;
};

const arcTarget = (f: Fixture): ReportTarget => ({
  type: 'document',
  documentId: f.documentId,
  versionId: f.arcVersionId,
});

const episodeTarget = (f: Fixture): ReportTarget => ({ type: 'episode', chain: f.episode });

describe('T-105 07 9.4 approvals_gate_check(D-95, KPI-5)', () => {
  it.each([
    ['document', arcTarget],
    ['episode', episodeTarget],
  ] as const)(
    'EC-CR-14 FR-462 block 보고서 대상 %s 승인 INSERT는 approval_blocked_report 오류',
    async (type, target) => {
      await withRollback(
        async (client) => {
          const f = await insertFixture(client);
          const reportId = await insertReport(client, f, target(f), 'block', 1);
          const approvals = await countApprovals(client, f.projectId);
          const approval = { reportId, reason: '차단이어도 승인하려는 사유 열 자 이상' };
          const error =
            type === 'document'
              ? await insertDocumentApproval(client, f, { ...approval, versionId: f.arcVersionId })
              : await insertEpisodeApproval(client, f, {
                  ...approval,
                  versionId: f.episode.versionId,
                });
          expectGateError(error, 'approval_blocked_report');
          expect(await countApprovals(client, f.projectId)).toBe(approvals);
        },
        { role: 'app' },
      );
    },
  );

  it.each([
    ['null', undefined],
    ['9자', '가나다라마바사아자'],
    ['trim 후 9자', '    가나다라마바사아자    '],
  ])(
    'EC-CR-09 G-REASON warn 보고서 사유 %s 승인 INSERT는 approval_warn_reason_required 오류',
    async (_case, reason) => {
      await withRollback(
        async (client) => {
          const f = await insertFixture(client);
          const reportId = await insertReport(client, f, arcTarget(f), 'warn', 1);
          const error = await insertDocumentApproval(client, f, {
            versionId: f.arcVersionId,
            reportId,
            ...(reason === undefined ? {} : { reason }),
          });
          expectGateError(error, 'approval_warn_reason_required');
        },
        { role: 'app' },
      );
    },
  );

  it('EC-CR-09 G-REASON warn 회차 확정 사유 9자는 거부되고 10자 정확히는 통과한다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const reportId = await insertReport(client, f, episodeTarget(f), 'warn', 1);
        const versionId = f.episode.versionId;
        expectGateError(
          await insertEpisodeApproval(client, f, { versionId, reportId, reason: '가'.repeat(9) }),
          'approval_warn_reason_required',
        );
        expect(
          await insertEpisodeApproval(client, f, { versionId, reportId, reason: '가'.repeat(10) }),
        ).toBeUndefined();
      },
      { role: 'app' },
    );
  });

  it('EC-CR-09 warn 문서 승인 사유 10자는 통과한다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const reportId = await insertReport(client, f, arcTarget(f), 'warn', 1);
        const error = await insertDocumentApproval(client, f, {
          versionId: f.arcVersionId,
          reportId,
          reason: '가나다라마바사아자차',
        });
        expect(error).toBeUndefined();
      },
      { role: 'app' },
    );
  });

  it('FR-130 pass 최신 보고서 승인은 사유 없이 통과한다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const reportId = f.rows.copyright_reports;
        const error = await insertDocumentApproval(client, f, {
          versionId: f.arcVersionId,
          reportId,
        });
        expect(error).toBeUndefined();
      },
      { role: 'app' },
    );
  });

  it('G-REPORT 같은 버전의 옛 보고서로 승인하면 approval_report_not_latest 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        await insertReport(client, f, arcTarget(f), 'warn', 1);
        const error = await insertDocumentApproval(client, f, {
          versionId: f.arcVersionId,
          reportId: f.rows.copyright_reports,
        });
        expectGateError(error, 'approval_report_not_latest');
      },
      { role: 'app' },
    );
  });

  it('G-REPORT 다른 버전을 검사한 보고서로 승인하면 approval_report_version_mismatch 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const v2 = await insertOne(
          client,
          `insert into document_versions (id, owner_id, project_id, document_id, document_type,
             version_no, content, content_hash, char_count, created_by, source)
           values (gen_random_uuid(), $1, $2, $3, 'arc_structure', 2, '본문2', $4, 3, 'human',
             'human_edit')`,
          [f.userId, f.projectId, f.documentId, HASH],
        );
        const error = await insertDocumentApproval(client, f, {
          versionId: v2,
          reportId: f.rows.copyright_reports,
        });
        expectGateError(error, 'approval_report_version_mismatch');
      },
      { role: 'app' },
    );
  });

  it('G-REPORT 회차 확정에 문서 보고서를 붙이면 approval_report_version_mismatch 오류', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const error = await insertEpisodeApproval(client, f, {
          versionId: f.episode.versionId,
          reportId: f.rows.copyright_reports,
        });
        expectGateError(error, 'approval_report_version_mismatch');
      },
      { role: 'app' },
    );
  });

  it('FR-132 block 보고서에 대한 수정 요청(request_changes)은 게이트 대상이 아니다', async () => {
    await withRollback(
      async (client) => {
        const f = await insertFixture(client);
        const reportId = await insertReport(client, f, arcTarget(f), 'block', 1);
        const error = await insertDocumentApproval(client, f, {
          versionId: f.arcVersionId,
          reportId,
          decision: 'request_changes',
        });
        expect(error).toBeUndefined();
      },
      { role: 'app' },
    );
  });
});

// ---- 07 9.6 트리거 목록 대조 ----

interface TriggerSpec {
  name: string;
  table: string;
  timing: string;
  events: string[];
}

// 9.6 표 한 행을 트리거 단위로 펼친다. 첫 행(`*_append_only`)은 1.3 append-only 11개로, 이름·테이블이 여럿인 행은
// 같은 순서로 짝짓는다.
const specTriggers = (): TriggerSpec[] =>
  parseMarkdownTable(readSpecSection('spec/design/07-data-model.md', '### 9.6')).flatMap(
    ([nameCell = '', tableCell = '', timingCell = '']) => {
      const [timing = '', ...rest] = timingCell.split(' ');
      const events = rest
        .join(' ')
        .split(' OR ')
        .map((event) => event.trim())
        .sort();
      const names = extractCodes(nameCell);
      if (names[0] === '*_append_only') {
        return APPEND_ONLY_TABLES.map((table) => ({
          name: `${table}_append_only`,
          table,
          timing,
          events,
        }));
      }
      const tables = extractCodes(tableCell);
      expect(tables, nameCell).toHaveLength(names.length);
      return names.map((name, index) => ({ name, table: tables[index] ?? '', timing, events }));
    },
  );

describe('T-105 07 9.6 트리거 목록 대조', () => {
  it('NFR-504 DB의 사용자 트리거는 07 9.6 표와 이름·테이블·시점·이벤트가 1:1로 같다', async () => {
    const expected = specTriggers().sort((a, b) => a.name.localeCompare(b.name));
    expect(expected).toHaveLength(17);

    const actual = await withRollback(async (client) => {
      const { rows } = await client.query<{
        name: string;
        table: string;
        timing: string;
        orientation: string;
        events: string[];
      }>(
        `select trigger_name as name, event_object_table as table, action_timing as timing,
           action_orientation as orientation,
           array_agg(event_manipulation::text order by event_manipulation) as events
         from information_schema.triggers
         where trigger_schema = 'public'
         group by trigger_name, event_object_table, action_timing, action_orientation
         order by trigger_name`,
      );
      return rows;
    });

    expect(actual.every((row) => row.orientation === 'ROW')).toBe(true);
    expect(
      actual
        .map(({ name, table, timing, events }) => ({
          name,
          table,
          timing,
          events: [...events].sort(),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    ).toEqual(expected);
  });
});
