// 07 5.16~5.25 부분 유일 인덱스·CASCADE·CHECK·0004 FK 동작 통합 테스트(T-104, 12.3-8).
// 부분 유일 인덱스마다 위반 1개를 둔다. 트리거(approvals_gate_check 등)의 검사는 T-105 `triggers.test.ts`에 있다.
// 오류가 난 트랜잭션은 이어서 쓸 수 없으므로 위반 문장은 각 withRollback의 마지막에 둔다.
import { randomUUID } from 'node:crypto';

import type { Client, DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';

import { withRollback } from '../../helpers/db-catalog';

const HASH = 'a'.repeat(64);
// 보고서 해시 체인용. 서로 다른 소문자 hex 64자.
const reportHash = (digit: string): string => digit.repeat(64);

interface Fixture {
  userId: string;
  projectId: string;
  arcDocumentId: string;
  arcVersionId: string;
  outlineVersionId: string;
}

interface EpisodeChain {
  episodeId: string;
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

// 사용자 → 프로젝트 → ④ 아크 구조·⑤ 회차 개요 문서와 버전 1개씩.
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
  const arc = await insertDocumentWithVersion(client, userId, projectId, 'arc_structure');
  const outline = await insertDocumentWithVersion(client, userId, projectId, 'episode_outline');
  return {
    userId,
    projectId,
    arcDocumentId: arc.documentId,
    arcVersionId: arc.versionId,
    outlineVersionId: outline.versionId,
  };
};

interface JobSpec {
  type: string;
  queue: string;
  targetType: string;
  targetId: string;
  status?: 'queued' | 'succeeded';
}

// 끝난 작업(succeeded)은 jobs_started_ck·jobs_finished_ck를 맞추려고 started_at·finished_at을 채운다.
const insertJob = (client: Client, f: Fixture, job: JobSpec): Promise<string> =>
  insertOne(
    client,
    `insert into jobs (id, owner_id, project_id, type, queue, status, target_type, target_id,
       payload, started_at, finished_at)
     values (gen_random_uuid(), $1, $2, $3::job_type, $4::job_queue, $5::job_status,
       $6::job_target_type, $7, '{}',
       case when $5::text = 'queued' then null else now() end,
       case when $5::text = 'queued' then null else now() end)`,
    [
      f.userId,
      f.projectId,
      job.type,
      job.queue,
      job.status ?? 'queued',
      job.targetType,
      job.targetId,
    ],
  );

const documentGenerationJob = (targetId: string): JobSpec => ({
  type: 'document_generation',
  queue: 'generation',
  targetType: 'document',
  targetId,
});

const insertEpisodeChain = async (
  client: Client,
  f: Fixture,
  number: number,
): Promise<EpisodeChain> => {
  const episodeId = await insertOne(
    client,
    `insert into episodes (id, owner_id, project_id, number)
     values (gen_random_uuid(), $1, $2, $3)`,
    [f.userId, f.projectId, number],
  );
  const beatsId = await insertOne(
    client,
    `insert into episode_beats_versions (id, owner_id, project_id, episode_id, version_no,
       beats, beat_count, content_hash, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, '[{"title":"비트"}]', 1, $4, 'human', 'human_edit')`,
    [f.userId, f.projectId, episodeId, HASH],
  );
  const versionId = await insertOne(
    client,
    `insert into episode_versions (id, owner_id, project_id, episode_id, version_no,
       beats_version_id, segments, body, content_hash, char_count, segment_char_counts,
       length_result, created_by, source)
     values (gen_random_uuid(), $1, $2, $3, 1, $4, '{본문}', '본문', $5, 2, '{2}', '{}',
       'human', 'human_edit')`,
    [f.userId, f.projectId, episodeId, beatsId, HASH],
  );
  return { episodeId, versionId };
};

// 진행 중(generating) 확장 조정. 작업은 조정마다 따로 둔다(jobs_active_target_uq).
const insertPlanRevision = async (
  client: Client,
  f: Fixture,
  status: 'generating' | 'proposed',
): Promise<string> => {
  const id = randomUUID();
  const jobId = await insertJob(client, f, {
    type: 'plan_revision',
    queue: 'generation',
    targetType: 'plan_revision',
    targetId: id,
  });
  return insertOne(
    client,
    `insert into plan_revisions (id, owner_id, project_id, status, kind, old_total, new_total,
       locked_count_at_request, story_state_as_of, basis_arc_version_id, basis_outline_version_id,
       diff, job_id)
     values ($1, $2, $3, $4::plan_revision_status, 'extend', 10, 20, 0, 0, $5, $6,
       case when $4::text = 'generating' then null else '{}'::jsonb end, $7)`,
    [id, f.userId, f.projectId, status, f.arcVersionId, f.outlineVersionId, jobId],
  );
};

// ④ 문서 대상 pass 보고서. prevReportHash가 null이면 프로젝트 체인 시작이다.
const insertReport = async (
  client: Client,
  f: Fixture,
  hash: string,
  prevReportHash: string | null,
): Promise<string> => {
  const jobId = await insertJob(client, f, {
    type: 'copyright_check',
    queue: 'check',
    targetType: 'document',
    targetId: f.arcDocumentId,
    status: 'succeeded',
  });
  return insertOne(
    client,
    `insert into copyright_reports (id, owner_id, project_id, target_type, document_id,
       document_type, document_version_id, version_no, content_hash, verdict, items,
       check_started_at, check_completed_at, engine, settings_snapshot, corpus_snapshot,
       job_id, duration_ms, disclaimer_version, report_hash, prev_report_hash)
     values (gen_random_uuid(), $1, $2, 'document', $3, 'arc_structure', $4, 1, $5, 'pass',
       '[{},{},{},{},{},{}]', now(), now(), '{}', '{}', '{}', $6, 0, '2026-12-28', $7, $8)`,
    [f.userId, f.projectId, f.arcDocumentId, f.arcVersionId, HASH, jobId, hash, prevReportHash],
  );
};

// 승인 게이트(07 9.4)가 대상 회차 버전의 최신 보고서를 요구하므로 episode 승인 시드는 이 보고서를 쓴다.
const insertEpisodeReport = async (
  client: Client,
  f: Fixture,
  chain: EpisodeChain,
  hash: string,
): Promise<string> => {
  const jobId = await insertJob(client, f, {
    type: 'copyright_check',
    queue: 'check',
    targetType: 'episode',
    targetId: chain.episodeId,
    status: 'succeeded',
  });
  return insertOne(
    client,
    `insert into copyright_reports (id, owner_id, project_id, target_type, episode_id,
       episode_number, episode_version_id, version_no, content_hash, verdict, items,
       check_started_at, check_completed_at, engine, settings_snapshot, corpus_snapshot,
       job_id, duration_ms, disclaimer_version, report_hash, prev_report_hash)
     values (gen_random_uuid(), $1, $2, 'episode', $3, 1, $4, 1, $5, 'pass',
       '[{},{},{},{},{},{}]', now(), now(), '{}', '{}', '{}', $6, 0, '2026-12-28', $7, null)`,
    [f.userId, f.projectId, chain.episodeId, chain.versionId, HASH, jobId, hash],
  );
};

const insertEpisodeApproval = (
  client: Client,
  f: Fixture,
  chain: EpisodeChain,
  reportId: string,
): Promise<string> =>
  insertOne(
    client,
    `insert into approvals (id, owner_id, project_id, target_type, decision, approver_id,
       copyright_report_id, episode_id, episode_version_id)
     values (gen_random_uuid(), $1, $2, 'episode', 'approve', $1, $3, $4, $5)`,
    [f.userId, f.projectId, reportId, chain.episodeId, chain.versionId],
  );

const insertPlanRevisionApproval = (
  client: Client,
  f: Fixture,
  planRevisionId: string,
): Promise<string> =>
  insertOne(
    client,
    `insert into approvals (id, owner_id, project_id, target_type, decision, approver_id,
       plan_revision_id)
     values (gen_random_uuid(), $1, $2, 'plan_revision', 'approve', $1, $3)`,
    [f.userId, f.projectId, planRevisionId],
  );

// 문장이 code·constraint PG 오류로 실패하는지 확인한다.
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

describe('T-104 07 5.16~5.25 제약 동작', () => {
  it('FR-470 같은 대상 queued document_generation 작업 2개는 23505 jobs_active_target_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertJob(client, f, documentGenerationJob(f.arcDocumentId));
      await expectPgError(
        insertJob(client, f, documentGenerationJob(f.arcDocumentId)),
        '23505',
        'jobs_active_target_uq',
      );
    });
  });

  it('FR-470 같은 대상 consistency_check 활성 작업 2개는 허용(D-96 제외)', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const episodeId = randomUUID();
      const check: JobSpec = {
        type: 'consistency_check',
        queue: 'check',
        targetType: 'episode',
        targetId: episodeId,
      };
      await insertJob(client, f, check);
      await insertJob(client, f, check);
      const { rows } = await client.query<{ n: number }>(
        `select count(*)::int as n from jobs where target_id = $1 and status = 'queued'`,
        [episodeId],
      );
      expect(rows[0]?.n).toBe(2);
    });
  });

  it('FR-470 종료된 작업 뒤 같은 대상 새 작업은 허용', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertJob(client, f, {
        ...documentGenerationJob(f.arcDocumentId),
        status: 'succeeded',
      });
      await insertJob(client, f, documentGenerationJob(f.arcDocumentId));
      const { rows } = await client.query<{ status: string }>(
        `select status from jobs where target_id = $1 order by status`,
        [f.arcDocumentId],
      );
      expect(rows.map((r) => r.status)).toEqual(['queued', 'succeeded']);
    });
  });

  it('FR-350 같은 프로젝트 generating 조정 2건은 23505 plan_revisions_one_open_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertPlanRevision(client, f, 'generating');
      await expectPgError(
        insertPlanRevision(client, f, 'generating'),
        '23505',
        'plan_revisions_one_open_uq',
      );
    });
  });

  it('FR-470 같은 회차 episode 승인 2건은 23505 approvals_episode_lock_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const chain = await insertEpisodeChain(client, f, 1);
      const reportId = await insertEpisodeReport(client, f, chain, reportHash('1'));
      await insertEpisodeApproval(client, f, chain, reportId);
      await expectPgError(
        insertEpisodeApproval(client, f, chain, reportId),
        '23505',
        'approvals_episode_lock_uq',
      );
    });
  });

  it('FR-350 같은 조정 승인 2건은 23505 approvals_plan_revision_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const planRevisionId = await insertPlanRevision(client, f, 'proposed');
      await insertPlanRevisionApproval(client, f, planRevisionId);
      await expectPgError(
        insertPlanRevisionApproval(client, f, planRevisionId),
        '23505',
        'approvals_plan_revision_uq',
      );
    });
  });

  it('FR-471 프로젝트 첫 보고서(prev null) 2개는 23505 copyright_reports_chain_head_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertReport(client, f, reportHash('1'), null);
      await expectPgError(
        insertReport(client, f, reportHash('2'), null),
        '23505',
        'copyright_reports_chain_head_uq',
      );
    });
  });

  it('FR-471 같은 prev_report_hash 보고서 2개는 23505 copyright_reports_chain_prev_uq', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await insertReport(client, f, reportHash('1'), null);
      await insertReport(client, f, reportHash('2'), reportHash('1'));
      await expectPgError(
        insertReport(client, f, reportHash('3'), reportHash('1')),
        '23505',
        'copyright_reports_chain_prev_uq',
      );
    });
  });

  it('FR-440 text_index_sources 삭제 시 text_shingles가 CASCADE로 지워진다', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await client.query(
        `insert into text_index_sources (source_version_id, owner_id, project_id, source_type,
           document_id, shingle_count, normalizer_version)
         values ($1, $2, $3, 'document', $4, 2, 'v1')`,
        [f.arcVersionId, f.userId, f.projectId, f.arcDocumentId],
      );
      await client.query(
        `insert into text_shingles (source_version_id, normalized_offset, owner_id, project_id,
           source_type, hash)
         values ($1, 0, $2, $3, 'document', -9223372036854775808),
                ($1, 1, $2, $3, 'document', 9223372036854775807)`,
        [f.arcVersionId, f.userId, f.projectId],
      );
      const count = async (): Promise<number> => {
        const { rows } = await client.query<{ n: number }>(
          `select count(*)::int as n from text_shingles where source_version_id = $1`,
          [f.arcVersionId],
        );
        return rows[0]?.n ?? -1;
      };
      expect(await count()).toBe(2);
      await client.query(`delete from text_index_sources where source_version_id = $1`, [
        f.arcVersionId,
      ]);
      expect(await count()).toBe(0);
    });
  });

  it('FR-470 jobs_queue_ck·jobs_target_ck가 type과 맞지 않는 queue·target_type을 23514로 거부', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await expectPgError(
        insertJob(client, f, { ...documentGenerationJob(f.arcDocumentId), queue: 'check' }),
        '23514',
        'jobs_queue_ck',
      );
    });
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      await expectPgError(
        insertJob(client, f, { ...documentGenerationJob(randomUUID()), targetType: 'episode' }),
        '23514',
        'jobs_target_ck',
      );
    });
  });

  it('NFR-901 copyright_reports를 참조하는 projects 행이 있으면 보고서 삭제는 23503', async () => {
    await withRollback(async (client) => {
      const f = await insertFixture(client);
      const reportId = await insertReport(client, f, reportHash('1'), null);
      await client.query(
        `update projects set input_filter_dismissed_report_id = $2 where id = $1`,
        [f.projectId, reportId],
      );
      // FK만 보려고 append-only 트리거(07 9.1, T-105)를 이 트랜잭션에서만 끈다(owner 계정, ROLLBACK으로 복구).
      await client.query(
        'alter table copyright_reports disable trigger copyright_reports_append_only',
      );
      await expectPgError(
        client.query(`delete from copyright_reports where id = $1`, [reportId]),
        '23503',
        'projects_input_filter_dismissed_report_fk',
      );
    });
  });
});
