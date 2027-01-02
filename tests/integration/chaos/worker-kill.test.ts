// 워커 SIGKILL 복구(12 4.2 NFR-303, 13 EC-SYS-06, 14 5.3, T-109). 실제 BullMQ Worker를 자식 프로세스로 띄워
// J3를 running으로 만든 뒤 SIGKILL하고, 재기동한 워커의 reconciler(이 프로세스, FakeClock)가 행을 끝내는지 본다(D-695).
import { type ChildProcess, spawn } from 'node:child_process';

import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import {
  copyrightFindings,
  copyrightReports,
  episodes,
  episodeVersions,
  jobs,
  projects,
  users,
} from '@/db/schema';
import { createDocumentCheckService, loadDocumentSummary } from '@/server/domain/document';
import { publishEvent, readEvents } from '@/server/infra/events';
import { createRedis } from '@/server/infra/redis';
import { createJobRow, dispatchJobs } from '@/server/jobs/queue';
import { JOB_RECOVERIES } from '@/server/jobs/handlers/recoveries';
import { DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC, JOB_TIMEOUT_SEC } from '@/server/jobs/queue-config';
import { createBullQueuePort, type QueuePort } from '@/server/jobs/queue-port';
import { type ReconcileResult, type Reconciler, startReconciler } from '@/server/jobs/reconciler';

import { addVersion, docRow } from '../../helpers/documents';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { createTestRedis, testRedisPrefix } from '../../helpers/redis';
import { SERVER_ONLY_HOOK } from '../../helpers/spawn-worker';

const INTERVAL_MS = 60_000;
const BULL_PREFIX = `${testRedisPrefix()}bull`;

const db = () => getDb();
const eventsRedis = createTestRedis();
let queue: QueuePort;
let child: ChildProcess | undefined;
let reconciler: Reconciler | undefined;
let ownerId: string;

const waitFor = async <T>(probe: () => Promise<T | null>, timeoutMs = 20_000): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const jobRow = async (id: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, id));
  if (row === undefined) throw new Error('job row missing');
  return row;
};

// hang-worker로 그 큐의 작업을 running으로 만든 뒤 SIGKILL한다. running 행을 돌려준다.
async function runThenKill(jobId: string, queueName: 'generation' | 'check') {
  child = spawn(
    process.execPath,
    [
      '--import',
      'tsx',
      '--import',
      SERVER_ONLY_HOOK,
      'tests/fixtures/jobs/hang-worker.ts',
      BULL_PREFIX,
      queueName,
    ],
    { env: process.env, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  const running = await waitFor(async () => {
    const row = await jobRow(jobId);
    return row.status === 'running' ? row : null;
  });
  const killed = child;
  const exited = new Promise((resolve) => killed.once('exit', resolve));
  killed.kill('SIGKILL');
  await exited;
  return running;
}

beforeAll(async () => {
  ownerId = uuidv7();
  await db().insert(users).values({ id: ownerId, loginId: 'chaos-kill', passwordHash: 'x' });
  queue = createBullQueuePort(createRedis('bullmq'), { prefix: BULL_PREFIX });
});

afterEach(async () => {
  await reconciler?.stop();
  reconciler = undefined;
  if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  child = undefined;
});

afterAll(async () => {
  await queue.close();
  eventsRedis.disconnect();
});

describe('reconciler 타임아웃(09 5.3)', () => {
  it('NFR-303 GWT-EC-SYS-06 JOB_TIMEOUT: J3 실행 중 워커 SIGKILL → (타임아웃 + 180초) 안에 failed(JOB_TIMEOUT), 결과 중복 저장 0', async () => {
    const projectId = uuidv7();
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
    const episodeId = uuidv7();
    await db().insert(episodes).values({ id: episodeId, ownerId, projectId, number: 1 });

    const ref = await db().transaction((tx) =>
      createJobRow(tx, {
        ownerId,
        projectId,
        now: new Date(),
        type: 'episode_generation',
        target: { type: 'episode', id: episodeId },
        payload: {
          type: 'episode_generation',
          episodeId,
          episodeNumber: 1,
          mode: 'full',
          beatIndex: null,
          beatsVersionId: uuidv7(),
          baseVersionId: null,
          instruction: null,
          basis: { documents: {}, storyStateAsOf: 0 },
          lengthSettings: {
            min: 5000,
            max: 6000,
            tolerance: 500,
            allowedMin: 4500,
            allowedMax: 6500,
          },
          beatTargets: [1000],
          avoidReportId: null,
        },
      }),
    );
    await dispatchJobs([ref], { queue, logger: createMemoryLogger().logger });

    const running = await runThenKill(ref.jobId, 'generation');

    // 재기동한 워커의 reconciler. 시계는 SIGKILL 시각에서 시작한다.
    const clock = new FakeClock(Date.now());
    const killedAt = clock.now();
    const cycles: ((result: ReconcileResult) => void)[] = [];
    reconciler = startReconciler({
      db: db(),
      queue,
      clock,
      logger: createMemoryLogger().logger,
      publish: (pid, type, data, at) =>
        publishEvent(pid, type, data, { redis: eventsRedis, now: at }),
      intervalMs: INTERVAL_MS,
      onCycle: (result) => cycles.shift()?.(result),
    });
    const nextCycle = async () => {
      const done = new Promise<ReconcileResult>((resolve) => cycles.push(resolve));
      await clock.advance(INTERVAL_MS);
      return done;
    };

    const deadlineMs = (JOB_TIMEOUT_SEC.episode_generation + 180) * 1000;
    let timedOut: string[] = [];
    while (timedOut.length === 0 && clock.now() - killedAt < deadlineMs) {
      ({ timedOut } = await nextCycle());
    }

    expect(timedOut).toEqual([ref.jobId]);
    expect(clock.now() - (running.startedAt?.getTime() ?? 0)).toBeLessThanOrEqual(deadlineMs);
    const finished = await jobRow(ref.jobId);
    expect(finished).toMatchObject({ status: 'failed', error: { code: 'JOB_TIMEOUT' } });
    expect(finished.finishedAt?.getTime()).toBe(clock.now());
    expect(await db().$count(episodeVersions, eq(episodeVersions.episodeId, episodeId))).toBe(0);

    const events = await readEvents(projectId, '0', { redis: eventsRedis });
    expect(events.map((event) => event.type)).toEqual(['job.failed']);
    expect(events[0]?.envelope.data).toMatchObject({
      jobId: ref.jobId,
      status: 'failed',
      error: { code: 'JOB_TIMEOUT' },
      recovered: null,
    });

    // 다음 주기는 끝난 행을 다시 건드리지 않는다.
    expect((await nextCycle()).timedOut).toEqual([]);
  }, 60_000);

  it('R-EX-CR-1 R-EX-CR-4 JOB_TIMEOUT TD-10: 문서 J5 실행 중 워커 SIGKILL → 마감 + 180초 안에 failed, 보고서·finding 0, 문서 draft 복귀', async () => {
    const setupClock = new FakeClock(Date.now());
    const { projectId } = await seedProject({
      ownerId,
      input: { title: '워커종료검사' },
      service: createTestProjectService(setupClock, createMemoryQueue()),
    });
    await addVersion(
      ownerId,
      projectId,
      'project_brief',
      '# 작품 기획서\n\n## 로그라인\n검사 중 멈춘다.',
      {
        now: new Date(setupClock.now()),
      },
    );
    const checkService = createDocumentCheckService({
      db: db(),
      queue,
      clock: setupClock,
      logger: createMemoryLogger().logger,
      publish: () => Promise.resolve(),
      loadSummary: loadDocumentSummary,
      properNounMaxSearch: 30,
      searchCacheDays: 30,
    });
    const { jobId } = await checkService.submit(ownerId, projectId, 'project_brief');
    expect((await docRow(projectId, 'project_brief')).status).toBe('copyright_check');
    const before = {
      reports: await db().$count(copyrightReports),
      findings: await db().$count(copyrightFindings),
    };

    await runThenKill(jobId, 'check');

    const clock = new FakeClock(Date.now());
    const killedAt = clock.now();
    const cycles: ((result: ReconcileResult) => void)[] = [];
    reconciler = startReconciler({
      db: db(),
      queue,
      clock,
      logger: createMemoryLogger().logger,
      publish: (pid, type, data, at) =>
        publishEvent(pid, type, data, { redis: eventsRedis, now: at }),
      recoveries: JOB_RECOVERIES,
      intervalMs: INTERVAL_MS,
      onCycle: (result) => cycles.shift()?.(result),
    });
    const deadlineMs = (DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC + 180) * 1000;
    let timedOut: string[] = [];
    while (timedOut.length === 0 && clock.now() - killedAt < deadlineMs) {
      const done = new Promise<ReconcileResult>((resolve) => cycles.push(resolve));
      await clock.advance(INTERVAL_MS);
      ({ timedOut } = await done);
    }

    expect(timedOut).toEqual([jobId]);
    expect(await jobRow(jobId)).toMatchObject({ status: 'failed', error: { code: 'JOB_TIMEOUT' } });
    expect({
      reports: await db().$count(copyrightReports),
      findings: await db().$count(copyrightFindings),
    }).toEqual(before);
    const doc = await docRow(projectId, 'project_brief');
    expect([doc.checkEntry, doc.status]).toEqual(['draft', 'draft']);
  }, 60_000);
});
