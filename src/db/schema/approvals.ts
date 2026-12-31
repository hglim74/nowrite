// 승인 기록 테이블(07 5.17, 형식 12.2, 파일 위치 12.1). append-only다. forbid_update_delete와 승인 게이트
// 트리거 approvals_gate_check(9.4)는 T-105가 만든다. auth·projects·documents·episodes·plan-revisions·copyright만
// import하고, 다른 스키마 파일은 이 파일을 import하지 않는다.
import { sql } from 'drizzle-orm';
import { check, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

import { ownerId, users } from './auth';
import { createdAt } from './columns';
import { copyrightReports } from './copyright';
import { documents, documentVersions } from './documents';
import { approvalDecisionEnum, approvalTargetEnum } from './enums';
import { episodeBeatsVersions, episodes, episodeVersions } from './episodes';
import { planRevisions } from './plan-revisions';
import { projects } from './projects';

// 07 5.17. `Approval`(02 6.4). 03 인계의 `Approval.version_id`는 대상별 FK 3개로 나눈다.
export const approvals = pgTable(
  'approvals',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    targetType: approvalTargetEnum().notNull(),
    decision: approvalDecisionEnum().notNull(),
    // MVP = 소유자(D-06)
    approverId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    // trim 후 저장, 빈 문자열은 null, 최대 2,000자
    reason: text(),
    copyrightReportId: uuid().references(() => copyrightReports.id, { onDelete: 'restrict' }),
    documentId: uuid().references(() => documents.id, { onDelete: 'restrict' }),
    // 승인·수정 요청 당시 현재 버전
    documentVersionId: uuid().references(() => documentVersions.id, { onDelete: 'restrict' }),
    episodeId: uuid().references(() => episodes.id, { onDelete: 'restrict' }),
    episodeBeatsVersionId: uuid().references(() => episodeBeatsVersions.id, {
      onDelete: 'restrict',
    }),
    // 확정한 버전
    episodeVersionId: uuid().references(() => episodeVersions.id, { onDelete: 'restrict' }),
    planRevisionId: uuid().references(() => planRevisions.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    // 검토 기록 승인 이력
    index('approvals_project_idx').on(t.projectId, t.createdAt.desc().nullsFirst()),
    // 03 FR-132
    index('approvals_document_idx').on(t.documentId, t.createdAt.desc().nullsFirst()),
    // 보고서 → 승인 결합
    index('approvals_report_idx').on(t.copyrightReportId),
    // 확정은 1회
    uniqueIndex('approvals_episode_lock_uq')
      .on(t.episodeId)
      .where(sql`${t.targetType} = 'episode'`),
    // 조정과 1:1(05 FR-350)
    uniqueIndex('approvals_plan_revision_uq')
      .on(t.planRevisionId)
      .where(sql`${t.targetType} = 'plan_revision'`),
    // 02 6.4 표를 그대로 옮김
    check(
      'approvals_document_ck',
      sql`${t.targetType} <> 'document' OR (${t.decision} IN ('approve','request_changes') AND ${t.documentId} IS NOT NULL AND ${t.documentVersionId} IS NOT NULL AND ${t.episodeId} IS NULL AND ${t.planRevisionId} IS NULL)`,
    ),
    check(
      'approvals_document_report_ck',
      sql`${t.targetType} <> 'document' OR ${t.decision} <> 'approve' OR ${t.copyrightReportId} IS NOT NULL`,
    ),
    check(
      'approvals_episode_beats_ck',
      sql`${t.targetType} <> 'episode_beats' OR (${t.decision} = 'approve' AND ${t.episodeId} IS NOT NULL AND ${t.episodeBeatsVersionId} IS NOT NULL AND ${t.copyrightReportId} IS NULL)`,
    ),
    check(
      'approvals_episode_ck',
      sql`${t.targetType} <> 'episode' OR (${t.decision} = 'approve' AND ${t.episodeId} IS NOT NULL AND ${t.episodeVersionId} IS NOT NULL AND ${t.copyrightReportId} IS NOT NULL)`,
    ),
    check(
      'approvals_plan_revision_ck',
      sql`${t.targetType} <> 'plan_revision' OR (${t.decision} IN ('approve','reject') AND ${t.planRevisionId} IS NOT NULL AND ${t.copyrightReportId} IS NULL)`,
    ),
    check(
      'approvals_reason_len_ck',
      sql`${t.reason} IS NULL OR char_length(${t.reason}) BETWEEN 1 AND 2000`,
    ),
  ],
);
