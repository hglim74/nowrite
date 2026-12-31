import 'server-only';

// reconciler(01 2.3-2, 09 5.3·5.9, 12 4.2 NFR-304). 워커 프로세스 안에서 60초마다 두 가지를 한다.
// ① queued인데 Redis에 없는 행을 같은 jobId로 다시 add ② running인데 (타임아웃 + 120초)가 지난 행을 JOB_TIMEOUT으로 끝낸다.
// 시각은 Clock 값을 SQL 파라미터로 넘긴다(14 1.1-5, D-180). 소유자와 무관한 시스템 스캔이다(D-473).
import { and, asc, eq, lt } from 'drizzle-orm';

import type { Db } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { jobs, projects } from '@/db/schema';
import { formatJobErrorMessage } from '@/server/errors/codes';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';

import { finishJobRow, type JobRow } from './job-rows';
import { dispatchJobs } from './queue';
import {
  DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC,
  EPISODE_OUTLINE_MAX_TIMEOUT_SEC,
  JOB_TIMEOUT_SEC,
  QUEUE_OF,
} from './queue-config';
import type { QueuePort } from './queue-port';
import {
  type JobRecoveries,
  type PublishJobEvent,
  type RecoveredRef,
  resolveJobTarget,
} from './service';

// 01 2.3-2: created_at이 60초 넘게 지난 queued 행만 다시 넣는다(커밋 직후 dispatch와 겹치지 않게).
export const REDISPATCH_AFTER_MS = 60_000;
// 09 5.3: 마감 직후 핸들러의 정상 실패 처리가 먼저 끝나도록 두는 유예.
export const TIMEOUT_GRACE_MS = 120_000;
// 한 주기에 처리하는 행 수 상한. 남은 행은 다음 주기에 이어서 본다.
export const RECONCILE_BATCH_SIZE = 200;

// reconciler가 기다리는 작업 마감(초). 가변 마감(⑤ 생성·문서 J5, 09 5.3 식)은 행만으로 분할 수를 알 수 없어 상한을 쓴다(D-694).
export function reconcileTimeoutSecOf(
  row: Pick<JobRow, 'type' | 'targetType' | 'payload'>,
): number {
  if (
    row.type === 'document_generation' &&
    (row.payload as { docType?: unknown }).docType === 'episode_outline'
  ) {
    return EPISODE_OUTLINE_MAX_TIMEOUT_SEC;
  }
  if (row.type === 'copyright_check' && row.targetType === 'document') {
    return DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC;
  }
  return JOB_TIMEOUT_SEC[row.type];
}

const MIN_TIMEOUT_SEC = Math.min(...Object.values(JOB_TIMEOUT_SEC));

export interface ReconcilerDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
  publish: PublishJobEvent;
  recoveries?: JobRecoveries;
}

export interface ReconcileResult {
  redispatched: string[];
  timedOut: string[];
}

// ① 미등록 작업 재등록(09 5.9). Redis에 남아 있으면(대기·지연·실행 중) 건드리지 않는다.
export async function redispatchQueued({
  db,
  queue,
  clock,
  logger,
}: Pick<ReconcilerDeps, 'db' | 'queue' | 'clock' | 'logger'>): Promise<string[]> {
  const cutoff = new Date(clock.now() - REDISPATCH_AFTER_MS);
  const rows = await db
    // eslint-disable-next-line nowrite/no-unscoped-select -- reconciler는 모든 소유자의 queued 행을 본다(D-473)
    .select({ id: jobs.id, type: jobs.type, targetType: jobs.targetType })
    .from(jobs)
    .where(and(eq(jobs.status, 'queued'), lt(jobs.createdAt, cutoff)))
    .orderBy(asc(jobs.createdAt))
    .limit(RECONCILE_BATCH_SIZE);

  const redispatched: string[] = [];
  for (const row of rows) {
    if (await queue.has(QUEUE_OF[row.type], row.id)) continue;
    // 같은 jobId라 동시에 다른 경로가 넣어도 BullMQ가 하나만 남긴다(09 5.4-1).
    await dispatchJobs([{ jobId: row.id, type: row.type, targetType: row.targetType }], {
      queue,
      logger,
    });
    logger.warn(
      { event: 'reconciler.redispatch', jobId: row.id, jobType: row.type },
      'queued job re-dispatched',
    );
    redispatched.push(row.id);
  }
  return redispatched;
}

interface TimedOutJob {
  row: JobRow;
  recovered: RecoveredRef | null;
}

// ② 타임아웃 처리(09 5.3). projects 잠금 트랜잭션에서 다시 확인한 뒤 끝내고 02 8장 복구 전이를 실행한다.
export async function timeoutRunning({
  db,
  queue,
  clock,
  logger,
  publish,
  recoveries = {},
}: ReconcilerDeps): Promise<string[]> {
  const nowMs = clock.now();
  const now = new Date(nowMs);
  const isStale = (row: JobRow) =>
    row.startedAt !== null &&
    row.startedAt.getTime() < nowMs - reconcileTimeoutSecOf(row) * 1000 - TIMEOUT_GRACE_MS;

  // 가장 짧은 마감으로 후보를 좁히고, 종류별 마감은 앱에서 다시 거른다.
  const candidates = await db
    // eslint-disable-next-line nowrite/no-unscoped-select -- reconciler는 모든 소유자의 running 행을 본다(D-473)
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.status, 'running'),
        lt(jobs.startedAt, new Date(nowMs - MIN_TIMEOUT_SEC * 1000 - TIMEOUT_GRACE_MS)),
      ),
    )
    .orderBy(asc(jobs.startedAt))
    .limit(RECONCILE_BATCH_SIZE);

  const timedOut: string[] = [];
  for (const candidate of candidates.filter(isStale)) {
    const done = await db.transaction(async (tx): Promise<TimedOutJob | null> => {
      // 08 1.4 순서 1: projects FOR UPDATE(D-45). 이후 작업 행을 다시 잠가 상태를 확인한다.
      await scoped(tx, candidate.ownerId)
        .select({ id: projects.id })
        .from(projects, eq(projects.id, candidate.projectId))
        .for('update');
      const [job] = await scoped(tx, candidate.ownerId)
        .select()
        .from(jobs, eq(jobs.id, candidate.id))
        .for('update');
      // 그 사이 핸들러가 끝냈거나 stall 재실행으로 started_at이 바뀌지 않았으면 그대로 둔다.
      if (job?.status !== 'running' || !isStale(job)) return null;
      const finished = await finishJobRow(tx, job.id, {
        status: 'failed',
        now,
        error: { code: 'JOB_TIMEOUT', message: formatJobErrorMessage('JOB_TIMEOUT') },
      });
      if (finished === null) return null;
      const recovered = (await recoveries[finished.type]?.(tx, finished)) ?? null;
      return { row: finished, recovered };
    });
    if (done === null) continue;
    await afterTimeout(done, { db, queue, logger, publish, now });
    timedOut.push(done.row.id);
  }
  return timedOut;
}

// 커밋 후: BullMQ job 제거 시도 → 로그 → job.failed 발행(08 5.3). 실패해도 다음 행으로 넘어간다.
async function afterTimeout(
  { row, recovered }: TimedOutJob,
  { db, queue, logger, publish, now }: Omit<ReconcilerDeps, 'clock' | 'recoveries'> & { now: Date },
): Promise<void> {
  try {
    // 죽은 워커의 잠금이 남아 있으면 제거되지 않는다. stall 재실행은 시작 규칙(09 5.4-2)으로 끝난 행을 건너뛴다.
    await queue.remove(QUEUE_OF[row.type], row.id);
  } catch (error) {
    logger.warn(
      { event: 'worker.error', jobId: row.id, queue: QUEUE_OF[row.type], err: error },
      'queue remove failed',
    );
  }
  const error = row.error ?? { code: 'JOB_TIMEOUT', message: '' };
  logger.warn(
    {
      event: 'reconciler.timeout',
      jobId: row.id,
      jobType: row.type,
      code: error.code,
      startedAt: row.startedAt?.toISOString(),
    },
    'running job timed out',
  );
  try {
    const target = await resolveJobTarget(db, row.ownerId, row);
    await publish(
      row.projectId,
      'job.failed',
      {
        jobId: row.id,
        jobType: row.type,
        target,
        status: 'failed',
        error: { code: error.code, message: error.message },
        recovered,
      },
      now,
    );
  } catch (publishError) {
    logger.warn(
      { event: 'infra.redis_error', jobId: row.id, err: publishError },
      'event publish failed',
    );
  }
}

// 한 주기. 한쪽이 실패해도 다른 쪽은 돈다. 실패는 다음 주기에 다시 시도한다.
export async function reconcileOnce(deps: ReconcilerDeps): Promise<ReconcileResult> {
  const result: ReconcileResult = { redispatched: [], timedOut: [] };
  try {
    result.redispatched = await redispatchQueued(deps);
  } catch (error) {
    deps.logger.warn({ event: 'worker.error', err: error }, 'reconciler redispatch failed');
  }
  try {
    result.timedOut = await timeoutRunning(deps);
  } catch (error) {
    deps.logger.warn({ event: 'worker.error', err: error }, 'reconciler timeout scan failed');
  }
  return result;
}

export interface StartReconcilerOptions extends ReconcilerDeps {
  // WORKER_RECONCILE_INTERVAL_MS(01 9장)
  intervalMs: number;
  // 테스트가 주기 완료를 기다릴 때 쓴다.
  onCycle?: (result: ReconcileResult) => void;
}

export interface Reconciler {
  // 진행 중인 주기가 끝날 때까지 기다린다(멱등).
  stop(): Promise<void>;
}

// 주기마다 clock.sleep(interval) 뒤 reconcileOnce. 첫 실행도 한 주기 뒤다.
export function startReconciler({
  intervalMs,
  onCycle,
  ...deps
}: StartReconcilerOptions): Reconciler {
  const controller = new AbortController();
  const loop = (async () => {
    for (;;) {
      try {
        await deps.clock.sleep(intervalMs, controller.signal);
      } catch {
        return;
      }
      const result = await reconcileOnce(deps);
      onCycle?.(result);
      if (controller.signal.aborted) return;
    }
  })();
  return {
    async stop() {
      controller.abort('stopped');
      await loop;
    },
  };
}
