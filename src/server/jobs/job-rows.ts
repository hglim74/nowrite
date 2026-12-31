import 'server-only';

// jobs 행 생성·상태 전이 헬퍼(07 5.24, 09 2.3·5.4·5.5). 시각은 앱 Clock 값을 받는다(D-180).
// 조회는 소유자 범위 헬퍼를 쓰고, 워커 쪽 전이는 id 조건 UPDATE … RETURNING 한 문장으로 끝낸다.
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { jobs } from '@/db/schema';
import type { JobTargetType, JobType } from '@/db/schema/enums';
import type { JobError, JobResult, JobUsage } from '@/db/schema/json-types';
import { ConflictError, ValidationError } from '@/server/errors';

import { jobPayloadSchema, type JobPayload } from './payloads';
import { ACTIVE_JOB_STATUSES, QUEUE_OF } from './queue-config';

export type JobRow = typeof jobs.$inferSelect;

// 커밋 후 dispatchJobs에 넘길 최소 정보(우선순위 계산에 대상 종류가 필요하다, D-692).
export interface DispatchRef {
  jobId: string;
  type: JobType;
  targetType: JobTargetType;
}

export interface CreateJobRowInput {
  ownerId: string;
  projectId: string;
  type: JobType;
  target: { type: JobTargetType; id: string };
  payload: JobPayload;
  parentJobId?: string;
  now: Date;
  // 테스트에서 고정 ID를 쓸 때만 넘긴다.
  id?: string;
}

const ACTIVE_TARGET_UNIQUE = 'jobs_active_target_uq';

// pg 오류는 DrizzleQueryError.cause에 들어 있다.
function pgConstraintOf(error: unknown): { code?: string; constraint?: string } {
  let current: unknown = error;
  for (let depth = 0; depth < 3 && typeof current === 'object' && current !== null; depth += 1) {
    const { code, constraint } = current as { code?: unknown; constraint?: unknown };
    if (typeof code === 'string') {
      return { code, constraint: typeof constraint === 'string' ? constraint : undefined };
    }
    current = (current as { cause?: unknown }).cause;
  }
  return {};
}

// 트랜잭션 안: jobs INSERT(status = queued). 같은 대상 활성 작업이 있으면 409 JOB_ALREADY_RUNNING(D-96).
export async function createJobRow(tx: Tx, input: CreateJobRowInput): Promise<DispatchRef> {
  const parsed = jobPayloadSchema.safeParse(input.payload);
  // payload는 서버가 만든 값이라 형식 오류는 프로그래머 오류다. 원문은 details에 넣지 않는다.
  if (!parsed.success || parsed.data.type !== input.type) {
    throw new ValidationError('VALIDATION_ERROR', {
      message: '작업 payload가 올바르지 않습니다.',
      details: { fields: [{ field: 'payload', code: 'invalid_payload', message: input.type }] },
    });
  }
  const id = input.id ?? uuidv7();
  // 부분 유일 인덱스 위반이 바깥 트랜잭션을 깨지 않도록 SAVEPOINT 안에서 넣는다.
  try {
    await tx.transaction(async (sp) => {
      await sp.insert(jobs).values({
        id,
        ownerId: input.ownerId,
        projectId: input.projectId,
        type: input.type,
        queue: QUEUE_OF[input.type],
        status: 'queued',
        targetType: input.target.type,
        targetId: input.target.id,
        parentJobId: input.parentJobId ?? null,
        payload: parsed.data,
        createdAt: input.now,
        updatedAt: input.now,
      });
    });
  } catch (error) {
    const { code, constraint } = pgConstraintOf(error);
    if (code === '23505' && constraint === ACTIVE_TARGET_UNIQUE) {
      throw new ConflictError('JOB_ALREADY_RUNNING', { cause: error });
    }
    throw error;
  }
  return { jobId: id, type: input.type, targetType: input.target.type };
}

// 09 5.4-2 시작 규칙. 이미 종료된 행이면 null(핸들러는 아무것도 하지 않고 끝낸다).
export async function markJobRunning(db: DbOrTx, jobId: string, now: Date): Promise<JobRow | null> {
  const [row] = await db
    .update(jobs)
    .set({
      status: 'running',
      startedAt: sql`coalesce(${jobs.startedAt}, ${now.toISOString()}::timestamptz)`,
      attemptsMade: sql`${jobs.attemptsMade} + 1`,
      updatedAt: now,
    })
    .where(and(eq(jobs.id, jobId), inArray(jobs.status, [...ACTIVE_JOB_STATUSES])))
    .returning();
  return row ?? null;
}

export type FinalJobStatus = 'succeeded' | 'failed' | 'canceled';

export interface FinishJobInput {
  status: FinalJobStatus;
  now: Date;
  result?: JobResult | null;
  error?: JobError | null;
  usage?: JobUsage | null;
}

// 활성 행만 종료 상태로 바꾼다. 이미 종료됐으면 null(결과는 많아야 1번 저장, 09 5.4-3).
export async function finishJobRow(
  db: DbOrTx,
  jobId: string,
  input: FinishJobInput,
): Promise<JobRow | null> {
  const values: Partial<typeof jobs.$inferInsert> = {
    status: input.status,
    finishedAt: input.now,
    updatedAt: input.now,
  };
  if (input.result !== undefined) values.result = input.result;
  if (input.error !== undefined) values.error = input.error;
  if (input.usage !== undefined) values.usage = input.usage;
  const [row] = await db
    .update(jobs)
    .set(values)
    .where(and(eq(jobs.id, jobId), inArray(jobs.status, [...ACTIVE_JOB_STATUSES])))
    .returning();
  return row ?? null;
}

// 09 5.5 취소 요청. 처음 요청한 시각을 유지한다(멱등).
export async function markCancelRequested(
  db: DbOrTx,
  jobIds: string[],
  now: Date,
): Promise<JobRow[]> {
  if (jobIds.length === 0) return [];
  return db
    .update(jobs)
    .set({ cancelRequestedAt: now, updatedAt: now })
    .where(
      and(
        inArray(jobs.id, jobIds),
        inArray(jobs.status, [...ACTIVE_JOB_STATUSES]),
        isNull(jobs.cancelRequestedAt),
      ),
    )
    .returning();
}
