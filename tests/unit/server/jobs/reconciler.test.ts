// reconciler의 I/O 없는 부분(09 5.3 마감, 시작·정지). DB·큐 동작은 tests/integration/chaos가 본다.
import { describe, expect, it } from 'vitest';

import type { Db } from '@/db/client';
import {
  DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC,
  EPISODE_OUTLINE_MAX_TIMEOUT_SEC,
  JOB_TIMEOUT_SEC,
} from '@/server/jobs/queue-config';
import type { QueuePort } from '@/server/jobs/queue-port';
import { reconcileTimeoutSecOf, startReconciler } from '@/server/jobs/reconciler';

import { FakeClock } from '../../../helpers/fake-clock';
import { createMemoryLogger } from '../../../helpers/memory-logger';

describe('reconcileTimeoutSecOf(09 5.3, D-694)', () => {
  it('T-109 JOB_TIMEOUT: 고정 마감 종류는 JOB_TIMEOUT_SEC 값을 쓴다', () => {
    expect(
      reconcileTimeoutSecOf({ type: 'episode_generation', targetType: 'episode', payload: {} }),
    ).toBe(JOB_TIMEOUT_SEC.episode_generation);
    expect(
      reconcileTimeoutSecOf({
        type: 'document_generation',
        targetType: 'document',
        payload: { docType: 'worldbuilding' },
      }),
    ).toBe(JOB_TIMEOUT_SEC.document_generation);
    expect(
      reconcileTimeoutSecOf({ type: 'copyright_check', targetType: 'episode', payload: {} }),
    ).toBe(JOB_TIMEOUT_SEC.copyright_check);
  });

  it('T-109 JOB_TIMEOUT: 가변 마감(⑤ 생성·문서 J5)은 상한을 쓴다', () => {
    expect(
      reconcileTimeoutSecOf({
        type: 'document_generation',
        targetType: 'document',
        payload: { docType: 'episode_outline' },
      }),
    ).toBe(EPISODE_OUTLINE_MAX_TIMEOUT_SEC);
    expect(
      reconcileTimeoutSecOf({ type: 'copyright_check', targetType: 'document', payload: {} }),
    ).toBe(DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC);
  });
});

describe('startReconciler', () => {
  it('T-109 NFR-305: 첫 주기 전에 stop()하면 DB·큐를 건드리지 않고 대기를 풀고 끝난다', async () => {
    const clock = new FakeClock();
    const untouched = new Proxy(
      {},
      {
        get: () => {
          throw new Error('unexpected access');
        },
      },
    );
    const reconciler = startReconciler({
      db: untouched as unknown as Db,
      queue: untouched as QueuePort,
      clock,
      logger: createMemoryLogger().logger,
      publish: () => Promise.reject(new Error('unexpected publish')),
      intervalMs: 60_000,
    });
    expect(clock.sleeps).toEqual([60_000]);
    await reconciler.stop();
    await reconciler.stop();
    expect(clock.pendingCount).toBe(0);
  });
});
