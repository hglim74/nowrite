import { Writable } from 'node:stream';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HEARTBEAT_TTL_SECONDS, WORKER_HEARTBEAT_KEY } from '@/server/infra/heartbeat';
import { createLogger } from '@/server/infra/logger';
import { QUEUE_NAMES, type QueueName } from '@/server/jobs/queue';
import {
  type RuntimeDeps,
  type RuntimeWorkerOptions,
  startWorkerRuntime,
  type WorkerLike,
} from '@/server/jobs/runtime';

const createMemoryLogger = () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level: 'info', destination: stream });
  const lines = () =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines };
};

const createFakeWorker = (close: () => Promise<void> = () => Promise.resolve()) => ({
  waitUntilReady: vi.fn(() => Promise.resolve()),
  close: vi.fn(close),
  disconnect: vi.fn(() => Promise.resolve()),
  on: vi.fn(),
});

const createFakeQueue = () => ({
  getJobCounts: vi.fn(() => Promise.resolve({ active: 1, waiting: 3 })),
  close: vi.fn(() => Promise.resolve()),
});

const setup = (overrides: { close?: () => Promise<void>; set?: () => Promise<unknown> } = {}) => {
  const { logger, lines } = createMemoryLogger();
  const workers = new Map<QueueName, ReturnType<typeof createFakeWorker>>();
  const workerOptions = new Map<QueueName, RuntimeWorkerOptions>();
  const queues: ReturnType<typeof createFakeQueue>[] = [];
  const redis = {
    status: 'ready',
    connect: vi.fn(() => Promise.resolve()),
    set: vi.fn(overrides.set ?? (() => Promise.resolve('OK'))),
  };
  const deps: RuntimeDeps = {
    concurrency: { generation: 2, check: 4, maintenance: 2 },
    createWorker: (queue, _processor, opts): WorkerLike => {
      const worker = createFakeWorker(overrides.close);
      workers.set(queue, worker);
      workerOptions.set(queue, opts);
      return worker;
    },
    createQueue: () => {
      const queue = createFakeQueue();
      queues.push(queue);
      return queue;
    },
    heartbeatRedis: redis,
    logger,
    version: '0.1.0',
  };
  const events = (event: string) => lines().filter((line) => line.event === event);
  return { deps, workers, workerOptions, queues, redis, events };
};

describe('워커 런타임(01 5.3, 09 2.1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('T-006① 큐 3개마다 worker.started 로그가 정확히 1줄씩 3줄', async () => {
    const { deps, workers, events } = setup();
    const runtime = await startWorkerRuntime(deps);

    const started = events('worker.started');
    expect(started.map((line) => line.queue)).toEqual([...QUEUE_NAMES]);
    expect(started.map((line) => line.concurrency)).toEqual([2, 4, 2]);
    for (const worker of workers.values()) {
      expect(worker.waitUntilReady).toHaveBeenCalledTimes(1);
      expect(worker.on).toHaveBeenCalledWith('error', expect.any(Function));
    }
    await runtime.shutdown('SIGTERM');
  });

  it('T-006 Worker 옵션은 env 동시성·lockDuration 60000·stalledInterval 30000·maxStalledCount 1이다', async () => {
    const { deps, workerOptions } = setup();
    const runtime = await startWorkerRuntime(deps);

    expect(Object.fromEntries(workerOptions)).toEqual({
      generation: {
        concurrency: 2,
        lockDuration: 60_000,
        stalledInterval: 30_000,
        maxStalledCount: 1,
      },
      check: { concurrency: 4, lockDuration: 60_000, stalledInterval: 30_000, maxStalledCount: 1 },
      maintenance: {
        concurrency: 2,
        lockDuration: 60_000,
        stalledInterval: 30_000,
        maxStalledCount: 1,
      },
    });
    await runtime.shutdown('SIGTERM');
  });

  it('NFR-701 T-006② 하트비트는 시작 즉시 1회, 이후 15초마다 기록된다', async () => {
    vi.setSystemTime(new Date('2026-12-29T00:00:00.000Z'));
    const { deps, redis } = setup();
    const runtime = await startWorkerRuntime(deps);
    expect(redis.set).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(45_000);
    expect(redis.set).toHaveBeenCalledTimes(4);

    const [key, value, mode, ttl] = redis.set.mock.calls[0] as unknown as [
      string,
      string,
      string,
      number,
    ];
    expect(key).toBe(WORKER_HEARTBEAT_KEY);
    expect(mode).toBe('EX');
    expect(ttl).toBe(HEARTBEAT_TTL_SECONDS);
    expect(JSON.parse(value)).toEqual({
      at: '2026-12-29T00:00:00.000Z',
      version: '0.1.0',
      queues: {
        generation: { active: 1, waiting: 3 },
        check: { active: 1, waiting: 3 },
        maintenance: { active: 1, waiting: 3 },
      },
    });
    await runtime.shutdown('SIGTERM');
  });

  it('NFR-701 하트비트 쓰기 실패는 warn 로그만 남기고 다음 주기에 다시 쓴다', async () => {
    let calls = 0;
    const { deps, redis, events } = setup({
      set: () => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('redis down')) : Promise.resolve('OK');
      },
    });
    const runtime = await startWorkerRuntime(deps);

    const failed = events('worker.heartbeat_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]?.level).toBe(40);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(redis.set).toHaveBeenCalledTimes(2);
    expect(events('worker.heartbeat_failed')).toHaveLength(1);
    await runtime.shutdown('SIGTERM');
  });

  it('NFR-305 shutdown은 진행 중 작업 close를 기다린 뒤 끝난다', async () => {
    let finishJobs: () => void = () => undefined;
    const jobsDone = new Promise<void>((resolve) => {
      finishJobs = resolve;
    });
    const { deps, workers, queues, events } = setup({ close: () => jobsDone });
    const runtime = await startWorkerRuntime(deps);

    let finished = false;
    const shutdown = runtime.shutdown('SIGTERM').then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(events('worker.stopping')).toHaveLength(1);
    expect(finished).toBe(false);
    for (const worker of workers.values()) expect(worker.close).toHaveBeenCalledTimes(1);

    finishJobs();
    await shutdown;
    expect(events('worker.stopped')).toHaveLength(1);
    expect(events('worker.shutdown_timeout')).toHaveLength(0);
    for (const worker of workers.values()) expect(worker.disconnect).not.toHaveBeenCalled();
    for (const queue of queues) expect(queue.close).toHaveBeenCalledTimes(1);
  });

  it('NFR-305 30초 안에 close가 끝나지 않으면 shutdown_timeout 후 강제로 연결을 끊는다', async () => {
    const { deps, workers, queues, events } = setup({ close: () => new Promise(() => undefined) });
    const runtime = await startWorkerRuntime(deps);

    let finished = false;
    const shutdown = runtime.shutdown('SIGTERM').then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(29_999);
    expect(finished).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    await shutdown;
    const timeout = events('worker.shutdown_timeout');
    expect(timeout).toHaveLength(1);
    expect(timeout[0]?.level).toBe(40);
    expect(timeout[0]?.queues).toEqual([...QUEUE_NAMES]);
    for (const worker of workers.values()) expect(worker.disconnect).toHaveBeenCalledTimes(1);
    for (const queue of queues) expect(queue.close).toHaveBeenCalledTimes(1);
    expect(events('worker.stopped')).toHaveLength(1);
  });

  it('NFR-305 shutdown 뒤에는 하트비트를 더 쓰지 않고, 두 번 불러도 close는 한 번이다', async () => {
    const { deps, workers, redis, events } = setup();
    const runtime = await startWorkerRuntime(deps);

    await Promise.all([runtime.shutdown('SIGTERM'), runtime.shutdown('SIGINT')]);
    await runtime.shutdown('SIGTERM');
    for (const worker of workers.values()) expect(worker.close).toHaveBeenCalledTimes(1);
    expect(events('worker.stopping')).toHaveLength(1);
    expect(events('worker.stopped')).toHaveLength(1);

    const writes = redis.set.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(redis.set).toHaveBeenCalledTimes(writes);
  });
});
