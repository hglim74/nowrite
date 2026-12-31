// 작업 추적 테이블(07 5.24, 형식 12.2, 파일 위치 12.1). id = BullMQ jobId.
// 대상(target_type, target_id)은 다형이라 FK가 없다(D-96). 대상 규칙은 jobs_target_ck가 강제한다.
// auth·projects만 import한다. documents·episodes·plan-revisions·copyright가 이 파일을 참조한다(D-543).
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { ownerId } from './auth';
import { createdAt, ts, updatedAt } from './columns';
import { jobQueueEnum, jobStatusEnum, jobTargetTypeEnum, jobTypeEnum } from './enums';
import type { JobError, JobProgress, JobResult, JobUsage } from './json-types';
import { projects } from './projects';

// 07 5.24. 운영 행. 버전·보고서가 job_id로 참조하므로 지우지 않는다.
export const jobs = pgTable(
  'jobs',
  {
    id: uuid().primaryKey(),
    ownerId: ownerId(),
    projectId: uuid()
      .notNull()
      .references(() => projects.id, { onDelete: 'restrict' }),
    type: jobTypeEnum().notNull(),
    // type에서 결정(jobs_queue_ck)
    queue: jobQueueEnum().notNull(),
    status: jobStatusEnum().notNull().default('queued'),
    targetType: jobTargetTypeEnum().notNull(),
    targetId: uuid().notNull(),
    // 예: state_extraction → episode_summary
    parentJobId: uuid().references((): AnyPgColumn => jobs.id, { onDelete: 'restrict' }),
    // src/server/jobs/payloads.ts 스키마(등록 시 고정값)
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    // BullMQ 시도 횟수 미러
    attemptsMade: integer().notNull().default(0),
    progress: jsonb().$type<JobProgress>(),
    result: jsonb().$type<JobResult>(),
    error: jsonb().$type<JobError>(),
    // 작업 단위 LLM 사용량(09 11.2, D-126). 성공·실패·취소·타임아웃 모두 저장
    usage: jsonb().$type<JobUsage>(),
    cancelRequestedAt: ts(),
    startedAt: ts(),
    finishedAt: ts(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // 02 1.1 "대상 1개에 활성 작업 최대 1개"(D-96). consistency_check는 copyright_check와 짝으로만 생겨 제외한다.
    uniqueIndex('jobs_active_target_uq')
      .on(t.targetType, t.targetId)
      .where(
        sql`${t.status} IN ('queued','running') AND ${t.type} IN ('document_generation','beat_generation','episode_generation','copyright_check','plan_revision')`,
      ),
    // G-NOJOB 조회(02 1.4)
    index('jobs_target_active_idx')
      .on(t.targetType, t.targetId)
      .where(sql`${t.status} IN ('queued','running')`),
    // 보관 가드(03 FR-108), 보드·목록 표시
    index('jobs_project_active_idx')
      .on(t.projectId)
      .where(sql`${t.status} IN ('queued','running')`),
    // 60초 reconciler(01 2.3)
    index('jobs_reconcile_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'queued'`),
    // 타임아웃 처리(02 8장)
    index('jobs_running_idx')
      .on(t.startedAt)
      .where(sql`${t.status} = 'running'`),
    index('jobs_project_created_idx').on(t.projectId, t.createdAt.desc().nullsFirst()),
    check(
      'jobs_queue_ck',
      sql`${t.queue} = CASE WHEN ${t.type} IN ('document_generation','beat_generation','episode_generation','plan_revision') THEN 'generation'::job_queue WHEN ${t.type} IN ('copyright_check','consistency_check','input_filter') THEN 'check'::job_queue ELSE 'maintenance'::job_queue END`,
    ),
    // 대상 규칙(D-96). 색인 작업은 버전을 대상으로 해 문서·회차 G-NOJOB에 걸리지 않는다.
    check(
      'jobs_target_ck',
      sql`CASE WHEN ${t.type} = 'document_generation' THEN ${t.targetType} = 'document' WHEN ${t.type} = 'copyright_check' THEN ${t.targetType} IN ('document','episode') WHEN ${t.type} IN ('beat_generation','episode_generation','consistency_check','episode_summary','state_extraction') THEN ${t.targetType} = 'episode' WHEN ${t.type} = 'plan_revision' THEN ${t.targetType} = 'plan_revision' WHEN ${t.type} IN ('input_filter','review_log_export') THEN ${t.targetType} = 'project' WHEN ${t.type} IN ('text_index','embedding_index') THEN ${t.targetType} IN ('document_version','episode_version') ELSE false END`,
    ),
    check(
      'jobs_finished_ck',
      sql`(${t.status} IN ('succeeded','failed','canceled')) = (${t.finishedAt} IS NOT NULL)`,
    ),
    check(
      'jobs_started_ck',
      sql`${t.status} = 'queued' OR ${t.startedAt} IS NOT NULL OR ${t.status} = 'canceled'`,
    ),
    check('jobs_error_ck', sql`${t.status} <> 'failed' OR ${t.error} IS NOT NULL`),
  ],
);
