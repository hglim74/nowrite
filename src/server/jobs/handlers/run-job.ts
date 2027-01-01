import 'server-only';

// 작업 핸들러 공통 래퍼 runJob()(09 5.3~5.7, 6.1). 시작 규칙 → 마감·취소 신호 → 실행 → 결과 저장 트랜잭션
// 또는 최종 실패 + 02 8장 복구 전이를 한곳에서 처리한다. 작업별 핸들러는 execute·save·recover만 정한다.
import { eq } from 'drizzle-orm';

import type { Db, Tx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { jobs, projects } from '@/db/schema';
import type { JobType } from '@/db/schema/enums';
import type { JobError, JobProgress, JobResult, JobUsage } from '@/db/schema/json-types';
import { CheckIncompleteError, COPYRIGHT_ITEM_LABELS } from '@/server/domain/copyright';
import { formatJobErrorMessage, type JobErrorCode } from '@/server/errors';
import type { EventData } from '@/server/events/schemas';
import type { Clock } from '@/server/lib/clock';

import {
  createJobRow,
  type CreateJobRowInput,
  type DispatchRef,
  finishJobRow,
  type JobRow,
  markJobRunning,
} from '../job-rows';
import { jobPayloadSchema, type JobPayloadOf } from '../payloads';
import { ATTEMPTS_OF } from '../queue-config';
import { dispatchJobs } from '../queue';
import type { QueuePort } from '../queue-port';
import type { JobHandlerContext } from '../registry';
import {
  type PublishJobEvent,
  publishJobFailed,
  type RecoveredRef,
  resolveJobTarget,
  type TargetRef,
} from '../service';
import { testHooks } from '../test-hooks';

// 09 5.5-2 취소 확인·진행 보고 주기
export const CANCEL_POLL_MS = 2_000;
// 09 6.1 진행 발행 스로틀: 2초 또는 10%p
const PROGRESS_MIN_INTERVAL_MS = 2_000;
const PROGRESS_MIN_PERCENT_STEP = 10;

export interface RunJobDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  cancelPollMs?: number;
  // 저장 트랜잭션이 만든 후속 작업(09 5.4-4)을 커밋 뒤 넣을 큐. 후속 작업이 없는 핸들러는 생략한다.
  queue?: QueuePort;
}

export interface JobExecution<T extends JobType> {
  row: JobRow;
  payload: JobPayloadOf<T>;
  // 마감·취소·저장 폐기 신호. 모든 외부 호출에 넘긴다(09 5.3).
  signal: AbortSignal;
  now: () => Date;
  // 단계 경계 취소 확인(09 5.5-1). 취소됐으면 신호 사유로 throw한다.
  checkpoint: () => Promise<void>;
  // 09 6.1 ProgressReporter. 실패해도 작업을 멈추지 않는다.
  reportProgress: (progress: JobProgress) => Promise<void>;
  // 가변 마감(⑤ 생성·문서 J5, 09 5.3)은 분할 수를 안 뒤 started_at 기준으로 다시 정한다.
  setDeadline: (timeoutSec: number) => void;
}

// 전이 뒤 발행할 entity.updated(08 5.3). cause는 래퍼가 붙인다.
export type EntityUpdate = Omit<EventData<'entity.updated'>, 'cause'>;

export type JobSaveOutcome =
  | {
      kind: 'saved';
      result: JobResult;
      published?: EventData<'job.succeeded'>['result'];
      entity: EntityUpdate | null;
      // 후속 작업 행 입력. 이 작업을 succeeded로 바꾼 뒤 같은 트랜잭션에서 만들고(활성 작업은 대상당 1개,
      // jobs_active_target_uq) 커밋 뒤 dispatch한다(09 5.4-3·4).
      followUps?: CreateJobRowInput[];
    }
  // 09 5.6 대상 기대 상태가 아니면 결과를 버리고 canceled + TARGET_STATE_CHANGED
  | { kind: 'target_changed' };

export interface RunJobSpec<T extends JobType, Out> {
  type: T;
  // 작업 마감(초, 09 5.3). 가변 마감은 실행 중 setDeadline으로 바꾼다.
  timeoutSec: (row: JobRow) => number;
  execute: (ctx: JobExecution<T>) => Promise<Out>;
  // 09 5.4-3 ③④. projects·jobs 행을 잠근 트랜잭션에서 부른다.
  save: (tx: Tx, row: JobRow, out: Out, now: Date) => Promise<JobSaveOutcome>;
  // 09 5.7 복구 함수. 같은 잠금 트랜잭션에서 부른다.
  recover: (tx: Tx, row: JobRow, canceled: boolean, now: Date) => Promise<RecoveredRef | null>;
  // 작업별 오류 → 작업 오류 코드(09 5.8). null이면 공통 분류(CHECK_INCOMPLETE·INTERNAL)를 쓴다.
  // 취소·마감 신호는 이 함수보다 먼저 본다.
  classifyError?: (error: unknown) => JobFailure | null;
  // 그때까지의 LLM 사용량(09 11.2). 성공·실패 모두 jobs.usage에 저장한다(09 5.7).
  usage?: () => JobUsage | null;
}

// 래퍼가 정한 최종 실패
export interface JobFailure {
  status: 'failed' | 'canceled';
  error: JobError;
}
type Failure = JobFailure;

export const failureOf = (
  code: JobErrorCode,
  extra: Omit<JobError, 'code' | 'message'> = {},
): JobError => ({
  code,
  message: formatJobErrorMessage(code, {
    item: extra.item === undefined ? undefined : COPYRIGHT_ITEM_LABELS[extra.item],
  }),
  ...extra,
});

// 오류 → 작업 오류 코드(09 5.8). 분류할 수 없는 예외는 INTERNAL이다.
function classify(
  error: unknown,
  signal: AbortSignal,
  custom?: (error: unknown) => Failure | null,
): Failure {
  if (signal.aborted && signal.reason === 'canceled') {
    return { status: 'canceled', error: failureOf('JOB_CANCELED') };
  }
  if (signal.aborted && signal.reason === 'timeout') {
    return { status: 'failed', error: failureOf('JOB_TIMEOUT') };
  }
  const specific = custom?.(error) ?? null;
  if (specific !== null) return specific;
  if (error instanceof CheckIncompleteError) {
    const extra: Omit<JobError, 'code' | 'message'> = {};
    if (error.item !== null) extra.item = error.item;
    if (error.failureCause !== null) extra.cause = error.failureCause;
    return { status: 'failed', error: failureOf('CHECK_INCOMPLETE', extra) };
  }
  return { status: 'failed', error: failureOf('INTERNAL') };
}

// 08 1.4 순서 1·09 5.4-3 ①②: projects FOR UPDATE → jobs FOR UPDATE.
async function lockJob(tx: Tx, row: JobRow): Promise<JobRow | null> {
  await scoped(tx, row.ownerId)
    .select({ id: projects.id })
    .from(projects, eq(projects.id, row.projectId))
    .for('update');
  const [job] = await scoped(tx, row.ownerId)
    .select()
    .from(jobs, eq(jobs.id, row.id))
    .for('update');
  return job ?? null;
}

export async function runJob<T extends JobType, Out>(
  { job, logger }: JobHandlerContext,
  spec: RunJobSpec<T, Out>,
  { db, clock, publish, cancelPollMs = CANCEL_POLL_MS, queue }: RunJobDeps,
): Promise<unknown> {
  const now = () => new Date(clock.now());
  const startedMs = clock.now();
  const started = await markJobRunning(db, job.data.jobId, new Date(startedMs));
  // 09 5.4-2: 이미 종료된 행이면 아무것도 하지 않는다.
  if (started === null) return { skipped: 'finished' };
  const row = started;
  const fields = { jobId: row.id, jobType: row.type, projectId: row.projectId };

  let target: TargetRef | null = null;
  const usageOf = (): { usage?: JobUsage | null } =>
    spec.usage === undefined ? {} : { usage: spec.usage() };
  const safePublish = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (error) {
      logger.warn({ event: 'infra.redis_error', ...fields, err: error }, 'event publish failed');
    }
  };
  await safePublish(async () => {
    target = await resolveJobTarget(db, row.ownerId, row);
    await publish(
      row.projectId,
      'job.started',
      { jobId: row.id, jobType: row.type, target, attempt: row.attemptsMade },
      now(),
    );
  });

  // 최종 실패: 잠금 트랜잭션에서 종료 + 복구 전이 → 커밋 후 entity.updated → job.failed(08 5.3).
  const fail = async ({ status, error }: Failure, recover: boolean) => {
    const at = now();
    const done = await db.transaction(async (tx) => {
      const locked = await lockJob(tx, row);
      if (locked === null || (locked.status !== 'running' && locked.status !== 'queued'))
        return null;
      const finished = await finishJobRow(tx, row.id, {
        status,
        now: at,
        error,
        ...usageOf(),
      });
      if (finished === null) return null;
      const recovered = recover
        ? await spec.recover(tx, finished, status === 'canceled', at)
        : null;
      return { finished, recovered };
    });
    if (done === null) return { skipped: 'finished' };
    const level = error.code === 'INTERNAL' ? 'error' : 'warn';
    logger[level]({ event: 'job.failed', ...fields, code: error.code }, 'job failed');
    await safePublish(async () => {
      await publishJobFailed(
        publish,
        {
          row: done.finished,
          target: target ?? (await resolveJobTarget(db, row.ownerId, row)),
          status,
          error: { code: error.code, message: error.message },
          recovered: done.recovered,
        },
        at,
      );
    });
    return { status, code: error.code };
  };

  if (row.cancelRequestedAt !== null) {
    return fail({ status: 'canceled', error: failureOf('JOB_CANCELED') }, true);
  }

  const parsed = jobPayloadSchema.safeParse(row.payload);
  if (!parsed.success || parsed.data.type !== spec.type) {
    logger.error({ event: 'job.failed', ...fields, code: 'INTERNAL' }, 'invalid job payload');
    return fail({ status: 'failed', error: failureOf('INTERNAL') }, true);
  }
  const payload = parsed.data as JobPayloadOf<T>;

  // 09 5.3: 마감은 started_at 기준(stall 재실행도 처음 시작 시각을 쓴다).
  const controller = new AbortController();
  const startedAt = row.startedAt?.getTime() ?? startedMs;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const setDeadline = (timeoutSec: number) => {
    clearTimeout(deadline);
    deadline = setTimeout(
      () => {
        controller.abort('timeout');
      },
      Math.max(0, startedAt + timeoutSec * 1000 - clock.now()),
    );
  };
  setDeadline(spec.timeoutSec(row));
  const readCancel = async () => {
    const [current] = await scoped(db, row.ownerId)
      .select({ cancelRequestedAt: jobs.cancelRequestedAt })
      .from(jobs, eq(jobs.id, row.id));
    if (current?.cancelRequestedAt != null) controller.abort('canceled');
  };
  const poll = setInterval(() => {
    readCancel().catch((error: unknown) => {
      logger.warn({ event: 'worker.error', ...fields, err: error }, 'cancel poll failed');
    });
  }, cancelPollMs);

  let lastProgress: { at: number; stage: string; percent: number | null } | null = null;
  const reportProgress = async (progress: JobProgress) => {
    const at = clock.now();
    const prev = lastProgress;
    const changed =
      prev === null
        ? true
        : prev.stage !== progress.stage ||
          at - prev.at >= PROGRESS_MIN_INTERVAL_MS ||
          Math.abs((progress.percent ?? 0) - (prev.percent ?? 0)) >= PROGRESS_MIN_PERCENT_STEP;
    if (!changed && progress.stage !== 'saving') return;
    lastProgress = { at, stage: progress.stage, percent: progress.percent };
    try {
      await db
        .update(jobs)
        .set({ progress, updatedAt: new Date(at) })
        .where(eq(jobs.id, row.id));
    } catch (error) {
      logger.warn({ event: 'worker.error', ...fields, err: error }, 'progress write failed');
      return;
    }
    await safePublish(async () => {
      target ??= await resolveJobTarget(db, row.ownerId, row);
      await publish(
        row.projectId,
        'job.progress',
        { jobId: row.id, jobType: row.type, target, ...progress, attempt: row.attemptsMade },
        new Date(at),
      );
    });
  };

  const checkpoint = async () => {
    await readCancel();
    controller.signal.throwIfAborted();
  };

  let out: Out;
  try {
    out = await spec.execute({
      row,
      payload,
      signal: controller.signal,
      now,
      checkpoint,
      reportProgress,
      setDeadline,
    });
  } catch (error) {
    const failure = classify(error, controller.signal, spec.classifyError);
    // 09 5.2·14장: 결정적 작업(J9~J11)은 마지막 시도 전까지 예외를 다시 던져 BullMQ 재시도(백오프 10·20초)를 받는다.
    // 취소·마감은 다시 해도 같은 결과라 바로 끝낸다. 재시도 중에는 상태를 바꾸지 않는다(02 8장).
    if (failure.error.code === 'INTERNAL' && row.attemptsMade < ATTEMPTS_OF[spec.type]) {
      logger.warn(
        {
          event: 'job.failed',
          ...fields,
          code: 'INTERNAL',
          attempt: row.attemptsMade,
          willRetry: true,
          err: error,
        },
        'job attempt failed, retry scheduled',
      );
      throw error;
    }
    if (failure.error.code === 'INTERNAL') {
      logger.error({ event: 'job.failed', ...fields, err: error }, 'job handler threw');
    }
    return await fail(failure, true);
  } finally {
    clearTimeout(deadline);
    clearInterval(poll);
  }

  await testHooks.beforeSave(row.id);
  const at = now();
  const saved = await db.transaction(async (tx) => {
    const locked = await lockJob(tx, row);
    // 09 5.4-3 ②: 종료됐거나 취소 요청이 있으면 결과를 버린다. 취소는 아래에서 복구와 함께 끝낸다.
    if (locked?.status !== 'running') return { kind: 'finished' as const };
    if (locked.cancelRequestedAt !== null) return { kind: 'cancel' as const };
    const outcome = await spec.save(tx, locked, out, at);
    if (outcome.kind === 'target_changed') {
      await finishJobRow(tx, row.id, {
        status: 'canceled',
        now: at,
        error: failureOf('TARGET_STATE_CHANGED'),
        ...usageOf(),
      });
      return { kind: 'target_changed' as const };
    }
    await finishJobRow(tx, row.id, {
      status: 'succeeded',
      now: at,
      result: outcome.result,
      ...usageOf(),
    });
    const followUps: DispatchRef[] = [];
    for (const input of outcome.followUps ?? []) followUps.push(await createJobRow(tx, input));
    return { kind: 'saved' as const, outcome, followUps };
  });

  if (saved.kind === 'finished') return { skipped: 'finished' };
  if (saved.kind === 'cancel') {
    return fail({ status: 'canceled', error: failureOf('JOB_CANCELED') }, true);
  }
  if (saved.kind === 'target_changed') {
    logger.warn({ event: 'job.failed', ...fields, code: 'TARGET_STATE_CHANGED' }, 'target changed');
    await safePublish(async () => {
      await publishJobFailed(
        publish,
        {
          row,
          target: target ?? (await resolveJobTarget(db, row.ownerId, row)),
          status: 'canceled',
          error: failureOf('TARGET_STATE_CHANGED'),
          recovered: null,
        },
        at,
      );
    });
    return { status: 'canceled', code: 'TARGET_STATE_CHANGED' };
  }

  const { outcome, followUps } = saved;
  if (followUps.length > 0) {
    await dispatchJobs(followUps, { ...(queue === undefined ? {} : { queue }), logger });
  }
  await safePublish(async () => {
    if (outcome.entity !== null) {
      await publish(
        row.projectId,
        'entity.updated',
        { ...outcome.entity, cause: { kind: 'job', jobId: row.id } },
        at,
      );
    }
    await publish(
      row.projectId,
      'job.succeeded',
      {
        jobId: row.id,
        jobType: row.type,
        target: target ?? (await resolveJobTarget(db, row.ownerId, row)),
        result: outcome.published ?? {},
        durationMs: Math.max(0, at.getTime() - startedMs),
      },
      at,
    );
  });
  return outcome.result;
}
