// 07 5.16~5.25 CHECK·인덱스·FK 카탈로그 대조 통합 테스트(T-104, D-440·D-546).
// 기대값은 07 5.x "키·인덱스"·"CHECK" 목록과 D-546 추가분이다. PG가 저장하는 모양에 맞춰
// BETWEEN은 `>= AND <=`, IN은 `= ANY ARRAY[...]`, NOT IN은 `<> ALL ARRAY[...]`로 펼쳐 적는다.
// 제약 동작(부분 유일 인덱스 위반·CASCADE)은 schema-copyright-jobs-behavior.test.ts가 맡는다.
import { describe, expect, it } from 'vitest';

import {
  type CatalogForeignKey,
  normalizeCheckDef,
  parseIndexDef,
  type ParsedIndex,
  withCatalog,
} from '../../helpers/db-catalog';

// FR-125: 해시 컬럼은 소문자 hex 64자(D-546).
const hex64 = (column: string): string => `${column} ~ '^[0-9a-f]{64}$'`;

const ACTIVE_JOB = "status = ANY ARRAY['queued', 'running']";

const CHECKS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  plan_revisions: {
    plan_revisions_totals_ck:
      'old_total >= 1 AND old_total <= 500 AND new_total >= 1 AND new_total <= 500 AND old_total <> new_total',
    plan_revisions_kind_ck:
      "kind = CASE WHEN new_total > old_total THEN 'extend' ELSE 'shrink' END",
    plan_revisions_locked_request_ck: 'new_total >= locked_count_at_request',
    plan_revisions_locked_approval_ck:
      'locked_count_at_approval IS NULL OR new_total >= locked_count_at_approval',
    plan_revisions_approved_ck: "status = 'approved' = approved_at IS NOT NULL",
    plan_revisions_rejected_ck: "status = 'rejected' = rejected_at IS NOT NULL",
    plan_revisions_failed_ck: "status = 'failed' = failed_at IS NOT NULL AND failure IS NOT NULL",
    plan_revisions_diff_ck: "status = 'generating' OR status = 'failed' OR diff IS NOT NULL",
    plan_revisions_revert_job_ck: 'reverts_revision_id IS NULL OR job_id IS NULL',
    plan_revisions_instruction_len_ck: 'char_length(instruction) <= 2000',
  },
  approvals: {
    approvals_document_ck:
      "target_type <> 'document' OR decision = ANY ARRAY['approve', 'request_changes'] AND document_id IS NOT NULL AND document_version_id IS NOT NULL AND episode_id IS NULL AND plan_revision_id IS NULL",
    approvals_document_report_ck:
      "target_type <> 'document' OR decision <> 'approve' OR copyright_report_id IS NOT NULL",
    approvals_episode_beats_ck:
      "target_type <> 'episode_beats' OR decision = 'approve' AND episode_id IS NOT NULL AND episode_beats_version_id IS NOT NULL AND copyright_report_id IS NULL",
    approvals_episode_ck:
      "target_type <> 'episode' OR decision = 'approve' AND episode_id IS NOT NULL AND episode_version_id IS NOT NULL AND copyright_report_id IS NOT NULL",
    approvals_plan_revision_ck:
      "target_type <> 'plan_revision' OR decision = ANY ARRAY['approve', 'reject'] AND plan_revision_id IS NOT NULL AND copyright_report_id IS NULL",
    approvals_reason_len_ck:
      'reason IS NULL OR char_length(reason) >= 1 AND char_length(reason) <= 2000',
  },
  copyright_reports: {
    copyright_reports_document_ck:
      "target_type <> 'document' OR document_id IS NOT NULL AND document_type IS NOT NULL AND document_version_id IS NOT NULL AND episode_id IS NULL AND project_settings_revision_id IS NULL",
    copyright_reports_episode_ck:
      "target_type <> 'episode' OR episode_id IS NOT NULL AND episode_number IS NOT NULL AND episode_version_id IS NOT NULL AND document_id IS NULL AND project_settings_revision_id IS NULL",
    copyright_reports_project_input_ck:
      "target_type <> 'project_input' OR project_settings_revision_id IS NOT NULL AND document_id IS NULL AND episode_id IS NULL",
    copyright_reports_items_ck: "jsonb_typeof(items) = 'array' AND jsonb_array_length(items) = 6",
    copyright_reports_check_time_ck: 'check_completed_at >= check_started_at',
    copyright_reports_duration_ck: 'duration_ms >= 0',
    copyright_reports_block_count_ck: "verdict <> 'block' OR finding_count_block >= 1",
    copyright_reports_content_hash_ck: hex64('content_hash'),
    copyright_reports_report_hash_ck: hex64('report_hash'),
    copyright_reports_prev_report_hash_ck: hex64('prev_report_hash'),
  },
  copyright_findings: {
    copyright_findings_span_pair_ck: 'span_start IS NULL = span_end IS NULL',
    copyright_findings_span_order_ck: 'span_start IS NULL OR span_end > span_start',
    copyright_findings_unlocated_ck: 'unlocated = span_start IS NULL',
    copyright_findings_excerpt_len_ck: 'char_length(excerpt) <= 200',
    copyright_findings_evidence_len_ck:
      'char_length(evidence) >= 1 AND char_length(evidence) <= 1000',
    copyright_findings_occurrences_ck: 'occurrences >= 1',
  },
  copyright_settings_history: {
    copyright_settings_history_after_range_ck:
      'warn_after >= 20 AND warn_after <= 200 AND block_after >= 21 AND block_after <= 1000 AND warn_after < block_after',
    // 07의 행 비교 `(warn_before, block_before) <> (warn_after, block_after)`를 PG가 OR로 펼쳐 저장한다.
    // 네 컬럼 모두 NOT NULL이라 의미가 같다.
    copyright_settings_history_changed_ck:
      'warn_before <> warn_after OR block_before <> block_after',
  },
  text_index_sources: {
    text_index_sources_document_ck: "source_type = 'document' = document_id IS NOT NULL",
    text_index_sources_episode_ck: "source_type = 'episode' = episode_id IS NOT NULL",
  },
  text_shingles: {},
  proper_noun_search_cache: {},
  jobs: {
    jobs_queue_ck:
      "queue = CASE WHEN type = ANY ARRAY['document_generation', 'beat_generation', 'episode_generation', 'plan_revision'] THEN 'generation' WHEN type = ANY ARRAY['copyright_check', 'consistency_check', 'input_filter'] THEN 'check' ELSE 'maintenance' END",
    // 07 5.24 대상 규칙(D-96)을 CASE 하나로 옮긴 식이다. 목록에 없는 type은 ELSE false로 거절한다.
    jobs_target_ck: [
      'CASE',
      "WHEN type = 'document_generation' THEN target_type = 'document'",
      "WHEN type = 'copyright_check' THEN target_type = ANY ARRAY['document', 'episode']",
      "WHEN type = ANY ARRAY['beat_generation', 'episode_generation', 'consistency_check', 'episode_summary', 'state_extraction'] THEN target_type = 'episode'",
      "WHEN type = 'plan_revision' THEN target_type = 'plan_revision'",
      "WHEN type = ANY ARRAY['input_filter', 'review_log_export'] THEN target_type = 'project'",
      "WHEN type = ANY ARRAY['text_index', 'embedding_index'] THEN target_type = ANY ARRAY['document_version', 'episode_version']",
      'ELSE false END',
    ].join(' '),
    jobs_finished_ck:
      "status = ANY ARRAY['succeeded', 'failed', 'canceled'] = finished_at IS NOT NULL",
    jobs_started_ck: "status = 'queued' OR started_at IS NOT NULL OR status = 'canceled'",
    jobs_error_ck: "status <> 'failed' OR error IS NOT NULL",
  },
  review_log_exports: {
    review_log_exports_ready_ck:
      "status = 'ready' = file_path IS NOT NULL AND sha256 IS NOT NULL AND completed_at IS NOT NULL AND expires_at IS NOT NULL",
    review_log_exports_bytes_ck: 'bytes IS NULL OR bytes <= 209715200',
    review_log_exports_sha256_ck: hex64('sha256'),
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

// FR-470·D-96: 대상 1개에 활성 생성·검사 작업 최대 1개. consistency_check는 copyright_check와 짝이라 뺀다.
const JOBS_ACTIVE_TARGET_WHERE = `${ACTIVE_JOB} AND type = ANY ARRAY['document_generation', 'beat_generation', 'episode_generation', 'copyright_check', 'plan_revision']`;

// PK·UNIQUE 제약이 만드는 인덱스까지 포함한 전체 목록이다. `DESC`는 PG 기본이 NULLS FIRST라 그 표기가 생략된다.
const INDEXES: Readonly<Record<string, readonly ParsedIndex[]>> = {
  plan_revisions: [
    btree('plan_revisions_pkey', ['id'], true),
    btree(
      'plan_revisions_one_open_uq',
      ['project_id'],
      true,
      "status = ANY ARRAY['generating', 'proposed']",
    ),
    btree('plan_revisions_project_idx', ['project_id', 'created_at DESC']),
    btree(
      'plan_revisions_latest_approved_idx',
      ['project_id', 'approved_at DESC'],
      false,
      "status = 'approved'",
    ),
  ],
  approvals: [
    btree('approvals_pkey', ['id'], true),
    btree('approvals_project_idx', ['project_id', 'created_at DESC']),
    btree('approvals_document_idx', ['document_id', 'created_at DESC']),
    btree('approvals_report_idx', ['copyright_report_id']),
    btree('approvals_episode_lock_uq', ['episode_id'], true, "target_type = 'episode'"),
    btree(
      'approvals_plan_revision_uq',
      ['plan_revision_id'],
      true,
      "target_type = 'plan_revision'",
    ),
  ],
  copyright_reports: [
    btree('copyright_reports_pkey', ['id'], true),
    btree('copyright_reports_doc_version_idx', [
      'document_version_id',
      'created_at DESC',
      'id DESC',
    ]),
    btree('copyright_reports_ep_version_idx', ['episode_version_id', 'created_at DESC', 'id DESC']),
    btree(
      'copyright_reports_doc_block_idx',
      ['document_id', 'content_hash'],
      false,
      "verdict = 'block'",
    ),
    btree(
      'copyright_reports_ep_block_idx',
      ['episode_id', 'content_hash'],
      false,
      "verdict = 'block'",
    ),
    btree('copyright_reports_project_idx', ['project_id', 'created_at DESC', 'id DESC']),
    btree('copyright_reports_filter_idx', [
      'project_id',
      'target_type',
      'verdict',
      'created_at DESC',
    ]),
    btree(
      'copyright_reports_doc_type_idx',
      ['project_id', 'document_type'],
      false,
      'document_type IS NOT NULL',
    ),
    btree(
      'copyright_reports_ep_no_idx',
      ['project_id', 'episode_number'],
      false,
      'episode_number IS NOT NULL',
    ),
    btree(
      'copyright_reports_input_idx',
      ['project_settings_revision_id', 'created_at DESC'],
      false,
      "target_type = 'project_input'",
    ),
    btree('copyright_reports_report_hash_uq', ['report_hash'], true),
    btree('copyright_reports_chain_head_uq', ['project_id'], true, 'prev_report_hash IS NULL'),
    btree(
      'copyright_reports_chain_prev_uq',
      ['prev_report_hash'],
      true,
      'prev_report_hash IS NOT NULL',
    ),
  ],
  copyright_findings: [
    btree('copyright_findings_pkey', ['id'], true),
    btree('copyright_findings_report_uq', ['report_id', 'ordinal'], true),
    btree('copyright_findings_project_item_idx', ['project_id', 'item_code', 'verdict']),
  ],
  copyright_settings_history: [
    btree('copyright_settings_history_pkey', ['id'], true),
    btree('copyright_settings_history_project_idx', ['project_id', 'changed_at DESC']),
  ],
  text_index_sources: [
    btree('text_index_sources_pkey', ['source_version_id'], true),
    btree('text_index_sources_owner_idx', ['owner_id', 'project_id', 'source_type']),
    btree('text_index_sources_document_idx', ['document_id']),
  ],
  text_shingles: [
    btree('text_shingles_pkey', ['source_version_id', 'normalized_offset'], true),
    // D-544: INCLUDE는 0004 custom 마이그레이션이 만든다.
    {
      ...btree('text_shingles_lookup_idx', ['owner_id', 'hash']),
      include: ['project_id', 'source_type', 'source_version_id', 'normalized_offset'],
    },
  ],
  proper_noun_search_cache: [
    btree('proper_noun_search_cache_pkey', ['id'], true),
    // D-548: 07 5.23의 이름을 그대로 쓴다.
    btree('proper_noun_cache_uq', ['owner_id', 'provider', 'normalized_name', 'query'], true),
    btree('proper_noun_cache_expires_idx', ['expires_at']),
  ],
  jobs: [
    btree('jobs_pkey', ['id'], true),
    btree('jobs_active_target_uq', ['target_type', 'target_id'], true, JOBS_ACTIVE_TARGET_WHERE),
    btree('jobs_target_active_idx', ['target_type', 'target_id'], false, ACTIVE_JOB),
    btree('jobs_project_active_idx', ['project_id'], false, ACTIVE_JOB),
    btree('jobs_reconcile_idx', ['created_at'], false, "status = 'queued'"),
    btree('jobs_running_idx', ['started_at'], false, "status = 'running'"),
    btree('jobs_project_created_idx', ['project_id', 'created_at DESC']),
  ],
  review_log_exports: [
    btree('review_log_exports_pkey', ['id'], true),
    btree('review_log_exports_project_idx', ['project_id', 'created_at DESC']),
    btree('review_log_exports_expiry_idx', ['expires_at'], false, 'file_deleted_at IS NULL'),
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
const jobFk = restrict(['job_id'], 'jobs');

// 07 1.4·5.x 표의 FK 전체다. CASCADE는 text_shingles.source_version_id 하나뿐이다.
// text_shingles.project_id는 07 5.22가 FK를 적지 않았다(D-547). jobs.target_id는 다형 참조라 FK가 없다(D-96).
const FOREIGN_KEYS: Readonly<Record<string, readonly ExpectedFk[]>> = {
  plan_revisions: [
    ownerFk,
    projectFk,
    restrict(['basis_arc_version_id'], 'document_versions'),
    restrict(['basis_outline_version_id'], 'document_versions'),
    restrict(['reverts_revision_id'], 'plan_revisions'),
    restrict(['result_arc_version_id'], 'document_versions'),
    restrict(['result_outline_version_id'], 'document_versions'),
    jobFk,
  ],
  approvals: [
    ownerFk,
    projectFk,
    restrict(['approver_id'], 'users'),
    restrict(['copyright_report_id'], 'copyright_reports'),
    restrict(['document_id'], 'documents'),
    restrict(['document_version_id'], 'document_versions'),
    restrict(['episode_id'], 'episodes'),
    restrict(['episode_beats_version_id'], 'episode_beats_versions'),
    restrict(['episode_version_id'], 'episode_versions'),
    restrict(['plan_revision_id'], 'plan_revisions'),
  ],
  copyright_reports: [
    ownerFk,
    projectFk,
    restrict(['document_id'], 'documents'),
    restrict(['document_version_id'], 'document_versions'),
    restrict(['episode_id'], 'episodes'),
    restrict(['episode_version_id'], 'episode_versions'),
    restrict(['project_settings_revision_id'], 'project_settings_revisions'),
    jobFk,
  ],
  copyright_findings: [ownerFk, projectFk, restrict(['report_id'], 'copyright_reports')],
  copyright_settings_history: [ownerFk, projectFk, restrict(['changed_by'], 'users')],
  text_index_sources: [
    ownerFk,
    projectFk,
    restrict(['document_id'], 'documents'),
    restrict(['episode_id'], 'episodes'),
  ],
  text_shingles: [
    ownerFk,
    {
      columns: ['source_version_id'],
      refTable: 'text_index_sources',
      refColumns: ['source_version_id'],
      deleteRule: 'CASCADE',
    },
  ],
  proper_noun_search_cache: [ownerFk],
  jobs: [ownerFk, projectFk, restrict(['parent_job_id'], 'jobs')],
  review_log_exports: [ownerFk, projectFk, jobFk],
};

// D-409·D-435: T-102·T-103이 FK 없이 만들고 T-104가 붙인 8개. 순환 2개는 0004 custom이 붙인다(D-543).
const DEFERRED_RESOLVED: readonly (ExpectedFk & { table: string })[] = [
  {
    table: 'projects',
    ...restrict(['input_filter_dismissed_report_id'], 'copyright_reports'),
  },
  { table: 'documents', ...restrict(['stale_source_plan_revision_id'], 'plan_revisions') },
  { table: 'document_versions', ...jobFk },
  { table: 'episodes', ...restrict(['discarded_by_plan_revision_id'], 'plan_revisions') },
  { table: 'episode_beats_versions', ...jobFk },
  { table: 'episode_versions', ...jobFk },
  { table: 'consistency_check_results', ...jobFk },
  { table: 'episode_summaries', ...jobFk },
];

const TABLES = Object.keys(CHECKS);

const normalizeChecks = (checks: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(checks).map(([name, definition]) => [name, normalizeCheckDef(definition)]),
  );

const fkKey = ({ columns, refTable, refColumns }: ExpectedFk): string =>
  `${columns.join(',')}→${refTable}(${refColumns.join(',')})`;

const byName = (rows: readonly ParsedIndex[]): ParsedIndex[] =>
  [...rows].sort((a, b) => a.name.localeCompare(b.name));

const byKey = (rows: readonly ExpectedFk[]): ExpectedFk[] =>
  [...rows].sort((a, b) => fkKey(a).localeCompare(fkKey(b)));

describe('T-104 07 5.16~5.25 스키마 — CHECK·인덱스·FK', () => {
  it.each(TABLES)('NFR-901 FR-470 %s CHECK 제약이 07 5.x·D-546과 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listChecks(table));
    const expected = normalizeChecks(CHECKS[table] ?? {});

    expect(actual.map((check) => check.name).sort()).toEqual(Object.keys(expected).sort());
    expect(
      Object.fromEntries(actual.map((check) => [check.name, normalizeCheckDef(check.definition)])),
    ).toEqual(expected);
  });

  it.each(TABLES)('NFR-901 FR-470 %s 인덱스가 07 5.x 키·인덱스와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listIndexes(table));
    const parsed = actual.map((index) => parseIndexDef(index.definition));

    expect(byName(parsed)).toEqual(byName(INDEXES[table] ?? []));
  });

  it('FR-470 jobs_active_target_uq 부분 유일 인덱스(D-96)가 있다', async () => {
    const actual = await withCatalog((catalog) => catalog.listIndexes('jobs'));
    const index = actual
      .map((row) => parseIndexDef(row.definition))
      .find((row) => row.name === 'jobs_active_target_uq');

    expect(index).toMatchObject({
      unique: true,
      columns: ['target_type', 'target_id'],
      where: normalizeCheckDef(JOBS_ACTIVE_TARGET_WHERE),
    });
  });

  // 유예 목록 없이 정확히 일치시킨다. 이름은 Drizzle 자동 이름(63자 절단)이라 비교하지 않는다.
  it.each(TABLES)('NFR-901 %s FK 열·참조·삭제 규칙이 07 1.4와 일치', async (table) => {
    const actual = await withCatalog((catalog) => catalog.listForeignKeys(table));

    const withoutName = actual.map(({ columns, refTable, refColumns, deleteRule }): ExpectedFk => ({
      columns,
      refTable,
      refColumns,
      deleteRule,
    }));

    expect(byKey(withoutName)).toEqual(byKey(FOREIGN_KEYS[table] ?? []));
  });

  it.each(DEFERRED_RESOLVED.map((fk) => [`${fk.table}.${fk.columns.join(',')}`, fk] as const))(
    'NFR-901 %s 유예 FK가 07 1.4대로 RESTRICT로 있다',
    async (_label, { table, ...expected }) => {
      const actual = await withCatalog((catalog) => catalog.listForeignKeys(table));
      const matches = actual.filter((fk) => fkKey(fk) === fkKey(expected));

      expect(matches).toEqual([expect.objectContaining(expected)]);
    },
  );
});
