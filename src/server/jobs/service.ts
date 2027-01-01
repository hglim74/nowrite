import 'server-only';

// 작업 조회·취소 서비스(08 3.7 J-01~J-03, 09 5.5). 라우트는 queue.ts에서 다시 내보낸 함수만 쓴다(01 3.3).
// 앱 기본 인스턴스는 getJobService()가 처음 부를 때 만든다(D-302). 테스트는 의존을 바꿔 끼운다.
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';

import { type DbOrTx, type Db, getDb, type Tx } from '@/db/client';
import { findOwned, scoped } from '@/db/owner-scope';
import {
  documents,
  documentVersions,
  episodes,
  episodeVersions,
  jobs,
  projects,
} from '@/db/schema';
import { type DocumentType, JOB_TYPES, type JobStatus, type JobType } from '@/db/schema/enums';
import type { JobError, JobProgress, JobResult, JobUsage } from '@/db/schema/json-types';
import { ConflictError, NotFoundError } from '@/server/errors';
import { formatJobErrorMessage } from '@/server/errors/codes';
import { createProjectEventPublisher, type PublishProjectEvent } from '@/server/events/publisher';
import type { EntityType } from '@/server/events/schemas';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { type Clock, systemClock } from '@/server/lib/clock';

import { finishJobRow, type JobRow, markCancelRequested } from './job-rows';
import { jobModeOf, type JobMode } from './payloads';
import { getQueuePort, type QueuePort } from './queue-port';
import { ACTIVE_JOB_STATUSES, NON_CANCELABLE_JOB_TYPES, QUEUE_OF } from './queue-config';
import { encodeJobsCursor, type ListJobsQuery } from './schemas';

// 08 1.9 TargetRef
export type TargetRef =
  | { type: 'project'; id: string }
  | { type: 'document' | 'document_version'; id: string; docType: DocumentType }
  | { type: 'episode' | 'episode_version'; id: string; episodeNumber: number }
  | { type: 'plan_revision'; id: string };

// 08 1.9 JobSummary
export interface JobSummary {
  id: string;
  type: JobType;
  status: JobStatus;
  target: TargetRef;
  progress: JobProgress | null;
  createdAt: string;
  startedAt: string | null;
  cancelRequested: boolean;
  mode: JobMode | null;
}

// 08 3.7 J-01 응답의 job
export interface JobDetail extends JobSummary {
  projectId: string;
  attemptsMade: number;
  result: JobResult | null;
  error: { code: string; message: string } | null;
  usage: JobUsage | null;
  finishedAt: string | null;
}

export interface JobList {
  items: JobSummary[];
  nextCursor: string | null;
}

// 02 8장 복구 전이 결과. `entityType`·`status`는 JobFailed.recovered로, 전체는 그보다 먼저 내는
// entity.updated(08 5.3 "복구 전이가 있으면 entity.updated를 먼저 발행")로 나간다(D-703).
export interface RecoveredRef {
  entityType: EntityType;
  entityId: string;
  status: string;
  prevStatus?: string;
  transition?: string;
  docType?: DocumentType;
  episodeNumber?: number;
}

// 02 8장 복구 전이. queued 취소(09 5.5)와 reconciler 타임아웃(09 5.3)이 같은 훅을 쓴다.
// 대상 도메인(T-206·T-403 등)이 종류별로 등록한다. 없으면 상태 변화 없음(D-693).
export type JobRecovery = (tx: Tx, job: JobRow) => Promise<RecoveredRef | null>;
export type JobRecoveries = Partial<Record<JobType, JobRecovery>>;

export type PublishJobEvent = PublishProjectEvent;

export interface JobServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  publish: PublishJobEvent;
  logger: Logger;
  recoveries?: JobRecoveries;
}

export interface JobService {
  getJob(ownerId: string, jobId: string): Promise<JobDetail>;
  listProjectJobs(ownerId: string, projectId: string, query: ListJobsQuery): Promise<JobList>;
  cancelJob(ownerId: string, jobId: string): Promise<JobSummary>;
}

const iso = (value: Date | null): string | null => (value === null ? null : value.toISOString());

const isActive = (status: JobStatus): boolean =>
  (ACTIVE_JOB_STATUSES as readonly JobStatus[]).includes(status);

// 문서·회차 계열 대상은 docType·episodeNumber를 붙여야 하므로 종류별로 한 번에 읽는다.
async function resolveTargets(
  db: DbOrTx,
  ownerId: string,
  rows: readonly JobRow[],
): Promise<Map<string, TargetRef>> {
  const idsOf = (type: JobRow['targetType']) => [
    ...new Set(rows.filter((row) => row.targetType === type).map((row) => row.targetId)),
  ];
  const refs = new Map<string, TargetRef>();
  const key = (type: string, id: string) => `${type}:${id}`;
  const q = scoped(db, ownerId);

  const documentIds = idsOf('document');
  if (documentIds.length > 0) {
    const found = await q
      .select({ id: documents.id, docType: documents.type })
      .from(documents, inArray(documents.id, documentIds));
    for (const row of found) refs.set(key('document', row.id), { type: 'document', ...row });
  }
  const documentVersionIds = idsOf('document_version');
  if (documentVersionIds.length > 0) {
    const found = await q
      .select({ id: documentVersions.id, docType: documentVersions.documentType })
      .from(documentVersions, inArray(documentVersions.id, documentVersionIds));
    for (const row of found) {
      refs.set(key('document_version', row.id), { type: 'document_version', ...row });
    }
  }
  const episodeIds = idsOf('episode');
  if (episodeIds.length > 0) {
    const found = await q
      .select({ id: episodes.id, episodeNumber: episodes.number })
      .from(episodes, inArray(episodes.id, episodeIds));
    for (const row of found) refs.set(key('episode', row.id), { type: 'episode', ...row });
  }
  const episodeVersionIds = idsOf('episode_version');
  if (episodeVersionIds.length > 0) {
    const found = await q
      .select({ id: episodeVersions.id, episodeNumber: episodes.number })
      .from(episodeVersions, inArray(episodeVersions.id, episodeVersionIds))
      .innerJoin(
        episodes,
        and(eq(episodes.id, episodeVersions.episodeId), eq(episodes.ownerId, ownerId)),
      );
    for (const row of found) {
      refs.set(key('episode_version', row.id), { type: 'episode_version', ...row });
    }
  }

  const result = new Map<string, TargetRef>();
  for (const row of rows) {
    if (row.targetType === 'project' || row.targetType === 'plan_revision') {
      result.set(row.id, { type: row.targetType, id: row.targetId });
      continue;
    }
    const ref = refs.get(key(row.targetType, row.targetId));
    // 대상 행은 지우지 않거나(문서·버전) 작업이 끝난 뒤에만 지워진다. 없으면 불변식 위반이다.
    if (ref === undefined) {
      throw new Error(`job ${row.id} target ${row.targetType} not found`);
    }
    result.set(row.id, ref);
  }
  return result;
}

function toSummary(row: JobRow, target: TargetRef): JobSummary {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    target,
    progress: row.progress ?? null,
    createdAt: row.createdAt.toISOString(),
    startedAt: iso(row.startedAt),
    cancelRequested: row.cancelRequestedAt !== null,
    mode: jobModeOf(row.payload),
  };
}

function toDetail(row: JobRow, target: TargetRef): JobDetail {
  const error: JobError | null = row.error ?? null;
  return {
    ...toSummary(row, target),
    projectId: row.projectId,
    attemptsMade: row.attemptsMade,
    result: row.result ?? null,
    error: error === null ? null : { code: error.code, message: error.message },
    usage: row.usage ?? null,
    finishedAt: iso(row.finishedAt),
  };
}

// job.failed 이벤트의 target(08 5.3). reconciler도 쓴다.
export async function resolveJobTarget(
  db: DbOrTx,
  ownerId: string,
  row: JobRow,
): Promise<TargetRef> {
  const target = (await resolveTargets(db, ownerId, [row])).get(row.id);
  if (target === undefined) throw new Error(`job ${row.id} target unresolved`);
  return target;
}

async function summarize(db: DbOrTx, ownerId: string, row: JobRow): Promise<JobSummary> {
  return toSummary(row, await resolveJobTarget(db, ownerId, row));
}

export interface JobFailedEvent {
  row: JobRow;
  target: TargetRef;
  status: 'failed' | 'canceled';
  error: { code: string; message: string };
  recovered: RecoveredRef | null;
}

// 복구 전이 entity.updated → job.failed 순서로 발행한다(08 5.3). 발행 실패는 호출자가 warn으로 남긴다.
// transition이 없는 recovered는 상태를 바꾸지 않은 복구(J1 TD-04)라 job.failed.recovered만 싣는다(09 5.7).
export async function publishJobFailed(
  publish: PublishJobEvent,
  { row, target, status, error, recovered }: JobFailedEvent,
  now: Date,
): Promise<void> {
  if (recovered?.transition !== undefined) {
    const { entityType, entityId, status: next, ...rest } = recovered;
    await publish(
      row.projectId,
      'entity.updated',
      { entityType, entityId, status: next, ...rest, cause: { kind: 'job', jobId: row.id } },
      now,
    );
  }
  await publish(
    row.projectId,
    'job.failed',
    {
      jobId: row.id,
      jobType: row.type,
      target,
      status,
      error,
      recovered:
        recovered === null ? null : { entityType: recovered.entityType, status: recovered.status },
    },
    now,
  );
}

// 회차 자동 검사 짝(J5 ∥ J6, 09 3.3·5.5). 하나를 취소하면 짝도 취소한다.
function pairJobIdOf(row: JobRow): string | null {
  const isEpisodeCheck =
    row.type === 'consistency_check' ||
    (row.type === 'copyright_check' && row.targetType === 'episode');
  if (!isEpisodeCheck) return null;
  const pair = (row.payload as { pairJobId?: unknown }).pairJobId;
  return typeof pair === 'string' ? pair : null;
}

interface CanceledJob {
  row: JobRow;
  recovered: RecoveredRef | null;
}

export function createJobService({
  db,
  queue,
  clock,
  publish,
  logger,
  recoveries = {},
}: JobServiceDeps): JobService {
  async function getJob(ownerId: string, jobId: string): Promise<JobDetail> {
    const row = await findOwned(db, ownerId, jobs, jobId);
    if (row === null) throw new NotFoundError('JOB_NOT_FOUND');
    const target = (await resolveTargets(db, ownerId, [row])).get(row.id);
    if (target === undefined) throw new Error(`job ${row.id} target unresolved`);
    return toDetail(row, target);
  }

  async function listProjectJobs(
    ownerId: string,
    projectId: string,
    query: ListJobsQuery,
  ): Promise<JobList> {
    const project = await findOwned(db, ownerId, projects, projectId);
    if (project === null) throw new NotFoundError('PROJECT_NOT_FOUND');

    // 커서는 ms 단위 ISO 문자열이라 정렬 키도 ms로 자른다(D-693).
    const createdMs = sql`date_trunc('milliseconds', ${jobs.createdAt})`;
    const active = [...ACTIVE_JOB_STATUSES];
    const rows = await scoped(db, ownerId)
      .select()
      .from(
        jobs,
        eq(jobs.projectId, projectId),
        query.active === undefined
          ? undefined
          : query.active
            ? inArray(jobs.status, active)
            : notInArray(jobs.status, active),
        query.type === undefined ? undefined : inArray(jobs.type, query.type),
        query.cursor === undefined
          ? undefined
          : sql`(${createdMs}, ${jobs.id}) < (${query.cursor.createdAt.toISOString()}::timestamptz, ${query.cursor.id}::uuid)`,
      )
      .orderBy(desc(createdMs), desc(jobs.id))
      .limit(query.limit + 1);

    const page = rows.slice(0, query.limit);
    const targets = await resolveTargets(db, ownerId, page);
    const last = page.at(-1);
    return {
      items: page.map((row) => {
        const target = targets.get(row.id);
        if (target === undefined) throw new Error(`job ${row.id} target unresolved`);
        return toSummary(row, target);
      }),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodeJobsCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  async function cancelJob(ownerId: string, jobId: string): Promise<JobSummary> {
    const now = new Date(clock.now());
    const { summary, canceled } = await db.transaction(async (tx) => {
      const found = await findOwned(tx, ownerId, jobs, jobId);
      if (found === null) throw new NotFoundError('JOB_NOT_FOUND');
      // 08 1.4 순서 1: projects FOR UPDATE(D-45). 이후 작업 행을 다시 잠가 읽는다.
      const [project] = await scoped(tx, ownerId)
        .select({ archivedAt: projects.archivedAt })
        .from(projects, eq(projects.id, found.projectId))
        .for('update');
      const [job] = await scoped(tx, ownerId).select().from(jobs, eq(jobs.id, jobId)).for('update');
      if (project === undefined || job === undefined) throw new NotFoundError('JOB_NOT_FOUND');
      if (project.archivedAt !== null) throw new ConflictError('PROJECT_ARCHIVED');
      if (NON_CANCELABLE_JOB_TYPES.has(job.type) || !isActive(job.status)) {
        throw new ConflictError('JOB_NOT_CANCELABLE');
      }
      // 이미 취소 요청된 running 작업은 같은 202(멱등, 08 J-03).
      if (job.cancelRequestedAt !== null) {
        return { summary: await summarize(tx, ownerId, job), canceled: [] as CanceledJob[] };
      }

      const pairId = pairJobIdOf(job);
      const requested = await markCancelRequested(tx, pairId ? [job.id, pairId] : [job.id], now);
      const done: CanceledJob[] = [];
      let main = requested.find((row) => row.id === job.id) ?? job;
      for (const row of requested) {
        if (row.status !== 'queued') continue;
        // queued는 같은 트랜잭션에서 끝내고 복구 전이를 실행한다(09 5.5).
        const finished = await finishJobRow(tx, row.id, {
          status: 'canceled',
          now,
          error: { code: 'JOB_CANCELED', message: formatJobErrorMessage('JOB_CANCELED') },
        });
        if (finished === null) continue;
        const recovered = (await recoveries[finished.type]?.(tx, finished)) ?? null;
        done.push({ row: finished, recovered });
        if (finished.id === job.id) main = finished;
      }
      return { summary: await summarize(tx, ownerId, main), canceled: done };
    });

    // 커밋 후: BullMQ job 제거 시도 → job.failed(status = canceled) 발행(08 5.3).
    // 둘 다 실패해도 응답은 202다. 워커는 시작 규칙(09 5.4-2)으로 끝난 행을 건너뛴다.
    for (const { row, recovered } of canceled) {
      try {
        await queue.remove(QUEUE_OF[row.type], row.id);
      } catch (error) {
        logger.warn(
          { event: 'worker.error', jobId: row.id, queue: QUEUE_OF[row.type], err: error },
          'queue remove failed',
        );
      }
      const target =
        row.id === summary.id ? summary.target : await resolveJobTarget(db, ownerId, row);
      const error = row.error ?? { code: 'JOB_CANCELED', message: '' };
      logger.info(
        { event: 'job.failed', jobId: row.id, jobType: row.type, code: error.code },
        'job canceled',
      );
      try {
        await publishJobFailed(
          publish,
          {
            row,
            target,
            status: 'canceled',
            error: { code: error.code, message: error.message },
            recovered,
          },
          now,
        );
      } catch (error) {
        logger.warn(
          { event: 'infra.redis_error', jobId: row.id, err: error },
          'event publish failed',
        );
      }
    }
    return summary;
  }

  return { getJob, listProjectJobs, cancelJob };
}

// 복구 훅은 도메인을 부르고 도메인은 queue.ts(→ 이 파일)를 부르므로 여기서 import하지 않는다(01 3.3 no-circular).
// 웹은 instrumentation.ts, 워커는 진입점이 handlers/recoveries.ts의 JOB_RECOVERIES를 등록한다(D-722).
const globalForRecoveries = globalThis as typeof globalThis & {
  __nowriteJobRecoveries?: JobRecoveries;
};

export function registerJobRecoveries(recoveries: JobRecoveries): void {
  globalForRecoveries.__nowriteJobRecoveries = recoveries;
}

const registeredRecoveries: JobRecoveries = Object.fromEntries(
  JOB_TYPES.map((type) => [
    type,
    async (tx: Tx, job: JobRow) =>
      (await globalForRecoveries.__nowriteJobRecoveries?.[type]?.(tx, job)) ?? null,
  ]),
);

const globalForJobs = globalThis as typeof globalThis & { __nowriteJobService?: JobService };

export function getJobService(): JobService {
  globalForJobs.__nowriteJobService ??= createJobService({
    db: getDb(),
    queue: getQueuePort(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    logger: defaultLogger,
    recoveries: registeredRecoveries,
  });
  return globalForJobs.__nowriteJobService;
}

export const getJob = (ownerId: string, jobId: string) => getJobService().getJob(ownerId, jobId);
export const listProjectJobs = (ownerId: string, projectId: string, query: ListJobsQuery) =>
  getJobService().listProjectJobs(ownerId, projectId, query);
export const cancelJob = (ownerId: string, jobId: string) =>
  getJobService().cancelJob(ownerId, jobId);
