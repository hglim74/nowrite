// 워커 자식 프로세스 헬퍼(14 2.3 자식 프로세스, T-111). `tsx worker/index.ts`를 띄우고 SIGKILL·SIGTERM을 보낸다.
// 워커 진입점은 BullMQ 기본 접두(`bull`)·하트비트 키를 그대로 쓰므로, fork끼리 섞이지 않게 fork 전용 Redis DB 번호
// (1~4, `VITEST_POOL_ID`)를 REDIS_URL로 넘기고 띄우기 전에 비운다(D-697). DATABASE_URL은 fork 복제 DB를 물려받는다.
import { type ChildProcess, spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import { Redis } from 'ioredis';

import { testRedisUrl, testWorkerId } from './redis';

// Next 밖 자식 프로세스에서 server-only를 빈 모듈로 푸는 로더 훅(01 3.3-5, D-698).
export const SERVER_ONLY_HOOK = resolve('scripts/register-server-only.mjs');

export const SPAWN_READY_TIMEOUT_MS = 20_000;

export type WorkerLogLine = Record<string, unknown> & { event?: string };

export interface WorkerExit {
  code: number | null;
  signal: NodeJS.Signals | null;
}

export interface SpawnedWorker {
  readonly child: ChildProcess;
  // 자식이 쓰는 fork 전용 Redis URL(하트비트·BullMQ 키 확인용)
  readonly redisUrl: string;
  // stdout JSON 로그 줄(받은 순서)
  readonly logs: WorkerLogLine[];
  readonly exited: Promise<WorkerExit>;
  waitForLog(event: string, timeoutMs?: number): Promise<WorkerLogLine>;
  kill(signal: 'SIGKILL' | 'SIGTERM' | 'SIGINT'): void;
  // 살아 있으면 SIGKILL하고 끝날 때까지 기다린다(afterEach 정리용).
  stop(): Promise<WorkerExit>;
}

export interface SpawnWorkerOptions {
  entry?: string;
  env?: Record<string, string>;
}

// fork 전용 Redis DB 번호. 0은 통합 테스트 공용(접두 키), 15는 FLUSHALL 카오스 전용이다(14 2.2-4).
export function spawnRedisUrl(workerId: string = testWorkerId()): string {
  const url = new URL(testRedisUrl());
  url.pathname = `/${workerId}`;
  return url.toString();
}

async function flushRedisDb(url: string): Promise<void> {
  const client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await client.connect();
    await client.flushdb();
  } finally {
    client.disconnect();
  }
}

export async function spawnWorker({
  entry = 'worker/index.ts',
  env = {},
}: SpawnWorkerOptions = {}): Promise<SpawnedWorker> {
  const redisUrl = spawnRedisUrl();
  await flushRedisDb(redisUrl);

  const child = spawn(process.execPath, ['--import', 'tsx', '--import', SERVER_ONLY_HOOK, entry], {
    env: { ...process.env, REDIS_URL: redisUrl, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const logs: WorkerLogLine[] = [];
  const listeners = new Set<(line: WorkerLogLine) => void>();
  createInterface({ input: child.stdout }).on('line', (text) => {
    let line: WorkerLogLine;
    try {
      line = JSON.parse(text) as WorkerLogLine;
    } catch {
      return;
    }
    logs.push(line);
    for (const listener of listeners) listener(line);
  });
  const exited = new Promise<WorkerExit>((resolve) => {
    child.once('exit', (code, signal) => {
      resolve({ code, signal });
    });
  });
  const alive = () => child.exitCode === null && child.signalCode === null;

  return {
    child,
    redisUrl,
    logs,
    exited,
    waitForLog(event, timeoutMs = SPAWN_READY_TIMEOUT_MS) {
      const found = logs.find((line) => line.event === event);
      if (found) return Promise.resolve(found);
      return new Promise<WorkerLogLine>((resolve, reject) => {
        const cleanup = () => {
          clearTimeout(timer);
          listeners.delete(onLine);
        };
        const onLine = (line: WorkerLogLine) => {
          if (line.event !== event) return;
          cleanup();
          resolve(line);
        };
        const timer = setTimeout(() => {
          cleanup();
          reject(new Error(`[spawn-worker] ${String(timeoutMs)}ms 안에 ${event} 로그가 없습니다`));
        }, timeoutMs);
        listeners.add(onLine);
        void exited.then(({ code, signal }) => {
          if (!listeners.has(onLine)) return;
          cleanup();
          reject(
            new Error(
              `[spawn-worker] ${event} 로그 전에 종료됐습니다(code=${String(code)}, signal=${String(signal)})`,
            ),
          );
        });
      });
    },
    kill(signal) {
      child.kill(signal);
    },
    async stop() {
      if (alive()) child.kill('SIGKILL');
      return exited;
    },
  };
}
