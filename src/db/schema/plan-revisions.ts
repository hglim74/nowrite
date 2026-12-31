// 계획 조정 테이블(07 5.16, 형식 12.2, 파일 위치 12.1). 제한 갱신(9.2) 트리거 plan_revisions_guard는 T-105가 만든다.
// auth·projects·documents·jobs만 import한다. documents.stale_source_plan_revision_id FK는 파일 순환을 피하려고
// 0004 custom 마이그레이션이 붙인다(D-543). approvals·episodes가 이 파일을 참조한다.
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, ts, updatedAt } from './columns';
import { documentVersions } from './documents';
import { planRevisionKindEnum, planRevisionStatusEnum } from './enums';
import { jobs } from './jobs';
import type { InputFilterResult, PlanRevisionDiff, PlanRevisionFailure } from './json-types';
import { projects } from './projects';

// 07 5.16. `PlanRevision`(05 FR-350).
export const planRevisions = pgTable(
  'plan_revisions',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    // TP-00 generating, TP-05 proposed
    status: planRevisionStatusEnum().notNull(),
    kind: planRevisionKindEnum().notNull(),
    oldTotal: integer().notNull(),
    newTotal: integer().notNull(),
    // 조정 방향 메모 0~2,000자(05 FR-303)
    instruction: text(),
    lockedCountAtRequest: integer().notNull(),
    // TP-03
    lockedCountAtApproval: integer(),
    // 미회수 떡밥 계산 시점(0 = 파생값)
    storyStateAsOf: integer().notNull(),
    // 요청 시 ④·⑤ 승인본
    basisArcVersionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'restrict' }),
    basisOutlineVersionId: uuid()
      .notNull()
      .references(() => documentVersions.id, { onDelete: 'restrict' }),
    // TP-01·TP-05에서 기록
    diff: jsonb().$type<PlanRevisionDiff>(),
    // TP-03
    selectedOptionId: text(),
    // 되돌리기만
    revertsRevisionId: uuid().references((): AnyPgColumn => planRevisions.id, {
      onDelete: 'restrict',
    }),
    // TD-11에서 기록
    resultArcVersionId: uuid().references(() => documentVersions.id, { onDelete: 'restrict' }),
    resultOutlineVersionId: uuid().references(() => documentVersions.id, { onDelete: 'restrict' }),
    // 되돌리기는 null
    jobId: uuid().references(() => jobs.id, { onDelete: 'restrict' }),
    // TP-01
    model: text(),
    // 06 FR-411
    inputFilterResult: jsonb().$type<InputFilterResult>(),
    // TP-02
    failure: jsonb().$type<PlanRevisionFailure>(),
    approvedAt: ts(),
    rejectedAt: ts(),
    failedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // 02 7.1 "진행 중 조정 최대 1건"
    uniqueIndex('plan_revisions_one_open_uq')
      .on(t.projectId)
      .where(sql`${t.status} IN ('generating','proposed')`),
    // 이력 목록(05 FR-351)
    index('plan_revisions_project_idx').on(t.projectId, t.createdAt.desc().nullsFirst()),
    // 되돌리기 대상(05 FR-360)
    index('plan_revisions_latest_approved_idx')
      .on(t.projectId, t.approvedAt.desc().nullsFirst())
      .where(sql`${t.status} = 'approved'`),
    check(
      'plan_revisions_totals_ck',
      sql`${t.oldTotal} BETWEEN 1 AND 500 AND ${t.newTotal} BETWEEN 1 AND 500 AND ${t.oldTotal} <> ${t.newTotal}`,
    ),
    check(
      'plan_revisions_kind_ck',
      sql`${t.kind} = CASE WHEN ${t.newTotal} > ${t.oldTotal} THEN 'extend'::plan_revision_kind ELSE 'shrink'::plan_revision_kind END`,
    ),
    check('plan_revisions_locked_request_ck', sql`${t.newTotal} >= ${t.lockedCountAtRequest}`),
    check(
      'plan_revisions_locked_approval_ck',
      sql`${t.lockedCountAtApproval} IS NULL OR ${t.newTotal} >= ${t.lockedCountAtApproval}`,
    ),
    check(
      'plan_revisions_approved_ck',
      sql`(${t.status} = 'approved') = (${t.approvedAt} IS NOT NULL)`,
    ),
    check(
      'plan_revisions_rejected_ck',
      sql`(${t.status} = 'rejected') = (${t.rejectedAt} IS NOT NULL)`,
    ),
    check(
      'plan_revisions_failed_ck',
      sql`(${t.status} = 'failed') = (${t.failedAt} IS NOT NULL AND ${t.failure} IS NOT NULL)`,
    ),
    check(
      'plan_revisions_diff_ck',
      sql`${t.status} = 'generating' OR ${t.status} = 'failed' OR ${t.diff} IS NOT NULL`,
    ),
    check(
      'plan_revisions_revert_job_ck',
      sql`${t.revertsRevisionId} IS NULL OR ${t.jobId} IS NULL`,
    ),
    // D-546 설명 열 상한
    check('plan_revisions_instruction_len_ck', sql`char_length(${t.instruction}) <= 2000`),
  ],
);
