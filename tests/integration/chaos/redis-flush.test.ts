// Redis 유실 복구(12 4.2 NFR-304, 13 EC-SYS-08·09, 14 5.3, T-109). 실제 BullMQ 큐에 넣은 queued 작업의 키를
// 지운 뒤(fork 접두 안의 FLUSHALL, D-695) reconciler(FakeClock)가 120초 안에 같은 jobId로 다시 넣는지 본다.
import { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { documents, jobs, projects, users } from '@/db/schema';
import { createRedis } from '@/server/infra/redis';
import { createJobRow, type DispatchRef, dispatchJobs } from '@/server/jobs/queue';
import { createBullQueuePort, type QueuePort } from '@/server/jobs/queue-port';
import { type ReconcileResult, type Reconciler, startReconciler } from '@/server/jobs/reconciler';

import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { clearTestRedisKeys, testRedisPrefix, testRedisUrl } from '../../helpers/redis';

const INTERVAL_MS = 60_000;
const RECOVERY_DEADLINE_MS = 120_000;
const BULL_PREFIX = `${testRedisPrefix()}bull`;

const db = () => getDb();
const rawRedis = new Redis(testRedisUrl(), { lazyConnect: true, maxRetriesPerRequest: 1 });
let queue: QueuePort;
let clock: FakeClock;
let reconciler: Reconciler | undefined;
let ownerId: string;
let projectId: string;

// 문서는 프로젝트당 종류별 1개라(07 5.5) 종류를 받는다.
const newDocumentJob = async (
  docType: 'worldbuilding' | 'characters' = 'worldbuilding',
): Promise<DispatchRef> => {
  const documentId = uuidv7();
  await db().insert(documents).values({ id: documentId, ownerId, projectId, type: docType });
  return db().transaction((tx) =>
    createJobRow(tx, {
      ownerId,
      projectId,
      now: new Date(clock.now()),
      type: 'document_generation',
      target: { type: 'document', id: documentId },
      payload: {
        type: 'document_generation',
        documentId,
        docType,
        mode: 'generate',
        instruction: null,
        basis: {},
        baseVersionId: null,
        avoidReportId: null,
        planRevision: null,
      },
    }),
  );
};

const startWithClock = () => {
  const cycles: ((result: ReconcileResult) => void)[] = [];
  reconciler = startReconciler({
    db: db(),
    queue,
    clock,
    logger: createMemoryLogger().logger,
    publish: () => Promise.reject(new Error('unexpected publish')),
    intervalMs: INTERVAL_MS,
    onCycle: (result) => cycles.shift()?.(result),
  });
  return async () => {
    const done = new Promise<ReconcileResult>((resolve) => cycles.push(resolve));
    await clock.advance(INTERVAL_MS);
    return done;
  };
};

beforeAll(async () => {
  ownerId = uuidv7();
  await db().insert(users).values({ id: ownerId, loginId: 'chaos-flush', passwordHash: 'x' });
  await rawRedis.connect();
  queue = createBullQueuePort(createRedis('bullmq'), { prefix: BULL_PREFIX });
});

beforeEach(async () => {
  await db().delete(jobs);
  clock = new FakeClock(Date.UTC(2027, 0, 1));
  projectId = uuidv7();
  await db()
    .insert(projects)
    .values({
      id: projectId,
      ownerId,
      title: '제목',
      genreTemplate: 'fantasy',
      keywords: ['키워드'],
      copyrightTextWarnChars: 50,
      copyrightTextBlockChars: 200,
    });
});

afterEach(async () => {
  await reconciler?.stop();
  reconciler = undefined;
  await clearTestRedisKeys(rawRedis);
});

afterAll(async () => {
  await queue.close();
  rawRedis.disconnect();
});

describe('reconciler 재등록(09 5.9)', () => {
  it('NFR-304 GWT-EC-SYS-08: queued 작업 등록 후 Redis FLUSHALL → 120초 안에 같은 jobId로 재등록', async () => {
    const ref = await newDocumentJob();
    await dispatchJobs([ref], { queue, logger: createMemoryLogger().logger });
    expect(await queue.has('generation', ref.jobId)).toBe(true);

    expect(await clearTestRedisKeys(rawRedis)).toBeGreaterThan(0);
    expect(await queue.has('generation', ref.jobId)).toBe(false);
    const flushedAt = clock.now();

    const nextCycle = startWithClock();
    const redispatched: string[] = [];
    while (clock.now() - flushedAt < RECOVERY_DEADLINE_MS) {
      redispatched.push(...(await nextCycle()).redispatched);
    }

    expect(redispatched).toEqual([ref.jobId]);
    expect(await queue.has('generation', ref.jobId)).toBe(true);
    // 이미 큐에 있으면 다시 넣지 않는다.
    expect((await nextCycle()).redispatched).toEqual([]);
  });

  it('NFR-304 EC-SYS-09: 커밋 후 queue.add 실패 → 120초 안에 재등록, Redis에 남은 작업은 건드리지 않는다', async () => {
    const lost = await newDocumentJob();
    const kept = await newDocumentJob('characters');
    const failingQueue: QueuePort = {
      ...queue,
      add: () => Promise.reject(new Error('redis down')),
    };
    await dispatchJobs([lost], { queue: failingQueue, logger: createMemoryLogger().logger });
    await dispatchJobs([kept], { queue, logger: createMemoryLogger().logger });
    expect(await queue.has('generation', lost.jobId)).toBe(false);

    const nextCycle = startWithClock();
    const redispatched: string[] = [];
    const startedAt = clock.now();
    while (clock.now() - startedAt < RECOVERY_DEADLINE_MS) {
      redispatched.push(...(await nextCycle()).redispatched);
    }

    expect(redispatched).toEqual([lost.jobId]);
    expect(await queue.has('generation', lost.jobId)).toBe(true);
  });
});
