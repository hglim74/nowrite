// T-111 테스트 헬퍼 예제(14 2.3·2.5). 인프로세스 드레인·단계 실행·자식 프로세스 방식을 하나씩 보여 준다.
// 이후 도메인 작업의 통합 테스트는 이 파일처럼 seedOwner로 소유자를 만들고 헬퍼로 워커를 돌린다.
import { Redis } from 'ioredis';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { projects } from '@/db/schema';
import { WORKER_HEARTBEAT_KEY } from '@/server/infra/heartbeat';
import { createJobRow, dispatchJobs, finishJobRow, markJobRunning } from '@/server/jobs/queue';
import type { QueuePort } from '@/server/jobs/queue-port';
import type { JobHandlers } from '@/server/jobs/registry';
import { testHooks } from '@/server/jobs/test-hooks';

import { type SeededOwner, seedOwner } from '../../helpers/factories';
import { disposeSharedTestHooks } from '../../helpers/hooks';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { type SpawnedWorker, spawnWorker } from '../../helpers/spawn-worker';
import { createTestQueuePort, drainJobs, runJobStep } from '../../helpers/worker';

const db = () => getDb();
let owner: SeededOwner;
let projectId: string;
let queue: QueuePort;
let spawned: SpawnedWorker | undefined;

// 저장 단계 순서를 기록하는 J10 text_index 핸들러. 09 5.4-2 시작 규칙 → 저장 직전 훅 → 종료 순서를 따른다.
const saved: string[] = [];
const handlers: JobHandlers = {
  async text_index({ job }) {
    const { jobId } = job.data;
    const running = await markJobRunning(db(), jobId, new Date());
    if (running === null) return null;
    await testHooks.beforeSave(jobId);
    saved.push(jobId);
    await finishJobRow(db(), jobId, {
      status: 'succeeded',
      now: new Date(),
      result: { notes: [] },
    });
    return jobId;
  },
};

const createTextIndexJob = async (): Promise<string> => {
  const sourceId = uuidv7();
  const ref = await db().transaction((tx) =>
    createJobRow(tx, {
      ownerId: owner.user.id,
      projectId,
      now: new Date(),
      type: 'text_index',
      target: { type: 'document_version', id: sourceId },
      payload: { type: 'text_index', sourceType: 'document', sourceId, versionId: sourceId },
    }),
  );
  return ref.jobId;
};

beforeAll(async () => {
  owner = await seedOwner();
  projectId = uuidv7();
  // seedProject는 T-203이 더한다. 그 전까지는 작업 행의 FK를 채울 최소 행만 넣는다.
  await db()
    .insert(projects)
    .values({
      id: projectId,
      ownerId: owner.user.id,
      title: '예제',
      genreTemplate: 'fantasy',
      keywords: ['키워드'],
      copyrightTextWarnChars: 50,
      copyrightTextBlockChars: 200,
    });
  queue = createTestQueuePort();
});

afterEach(async () => {
  saved.length = 0;
  disposeSharedTestHooks();
  await spawned?.stop();
  spawned = undefined;
});

afterAll(async () => {
  await queue.close();
  owner.auth.dispose();
});

describe('테스트 팩토리(14 2.5)', () => {
  it('T-111 D-183 seedOwner → 소유자 1명과 유효한 세션 쿠키', async () => {
    expect(owner.cookie).toBe(`nowrite_session=${owner.token}`);
    expect(owner.expiresAt.getTime()).toBeGreaterThan(owner.auth.clock.now());
    expect(await owner.auth.service.getSessionUser(owner.token)).toMatchObject({
      ownerId: owner.user.id,
      loginId: 'owner',
    });
  });
});

describe('워커 실행 헬퍼(14 2.3)', () => {
  it('T-111 D-697 drainJobs: J10 2건 dispatch → 인프로세스 Worker가 둘 다 succeeded로 끝내고 큐가 빔', async () => {
    const jobIds = [await createTextIndexJob(), await createTextIndexJob()];
    await dispatchJobs(
      jobIds.map((jobId) => ({ jobId, type: 'text_index', targetType: 'document_version' })),
      { queue, logger: createMemoryLogger().logger },
    );

    const { jobs } = await drainJobs({ until: { type: 'text_index', jobIds }, handlers });

    expect(jobs.map((row) => row.status)).toEqual(['succeeded', 'succeeded']);
    expect([...saved].sort()).toEqual([...jobIds].sort());
  });

  it('T-111 D-697 runJobStep(pauseAt before_save): 두 작업을 저장 직전에 멈추고 B → A로 풀면 저장 순서가 B, A', async () => {
    const a = await createTextIndexJob();
    const b = await createTextIndexJob();

    const stepA = await runJobStep(a, { pauseAt: 'before_save', handlers });
    const stepB = await runJobStep(b, { pauseAt: 'before_save', handlers });
    await Promise.all([stepA.reached, stepB.reached]);
    expect(saved).toEqual([]);

    await expect(stepB.resume()).resolves.toBe(b);
    await expect(stepA.resume()).resolves.toBe(a);
    expect(saved).toEqual([b, a]);
  });

  it('T-111 D-697 spawnWorker: tsx worker/index.ts 기동 → 하트비트 기록, SIGTERM → worker.stopped 후 exit 0', async () => {
    spawned = await spawnWorker();
    await spawned.waitForLog('worker.started');

    const redis = new Redis(spawned.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
      await redis.connect();
      // 하트비트 첫 기록은 Worker 시작 로그 뒤에 온다.
      await expect.poll(() => redis.exists(WORKER_HEARTBEAT_KEY), { timeout: 10_000 }).toBe(1);
    } finally {
      redis.disconnect();
    }

    spawned.kill('SIGTERM');
    await spawned.waitForLog('worker.stopped');
    expect(await spawned.exited).toEqual({ code: 0, signal: null });
  }, 60_000);

  it('T-111 D-697 spawnWorker: SIGKILL → 종료 로그 없이 signal SIGKILL로 끝남', async () => {
    spawned = await spawnWorker();
    await spawned.waitForLog('worker.started');

    spawned.kill('SIGKILL');
    expect(await spawned.exited).toEqual({ code: null, signal: 'SIGKILL' });
    expect(spawned.logs.some((line) => line.event === 'worker.stopping')).toBe(false);
  }, 60_000);
});
