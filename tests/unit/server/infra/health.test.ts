import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { GET } from '@/app/api/health/route';
import { checkHealth, getHealth, type HealthDeps, type HealthResult } from '@/server/infra/health';
import type * as HealthModule from '@/server/infra/health';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));
vi.mock('@/server/infra/health', async (importOriginal) => ({
  ...(await importOriginal<typeof HealthModule>()),
  getHealth: vi.fn(),
}));

const HEARTBEAT_AT = '2026-12-29T03:00:00.000Z';

const deps = (overrides: Partial<HealthDeps> = {}): HealthDeps => ({
  pingDb: vi.fn(() => Promise.resolve(true)),
  pingRedis: vi.fn(() => Promise.resolve(true)),
  readHeartbeat: vi.fn(() =>
    Promise.resolve(JSON.stringify({ at: HEARTBEAT_AT, version: '0.1.0', queues: {} })),
  ),
  ...overrides,
});

const errorBodySchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

const callRoute = async (result: HealthResult) => {
  vi.mocked(getHealth).mockResolvedValueOnce(result);
  return GET(new Request('http://localhost/api/health'), { params: Promise.resolve({}) });
};

describe('checkHealth(A-04, D-260)', () => {
  it('A-04 db·redis 정상 + 하트비트 있음 → status ok, worker ok', async () => {
    await expect(checkHealth(deps())).resolves.toEqual({
      db: true,
      redis: true,
      worker: 'ok',
      workerHeartbeatAt: HEARTBEAT_AT,
      status: 'ok',
    });
  });

  it('A-04 하트비트 없음 → 200 유지, status degraded, worker missing', async () => {
    const missing = await checkHealth(deps({ readHeartbeat: vi.fn(() => Promise.resolve(null)) }));
    const broken = await checkHealth(
      deps({ readHeartbeat: vi.fn(() => Promise.resolve('not-json')) }),
    );
    const failing = await checkHealth(
      deps({ readHeartbeat: vi.fn(() => Promise.reject(new Error('down'))) }),
    );

    for (const result of [missing, broken, failing]) {
      expect(result).toMatchObject({
        db: true,
        redis: true,
        worker: 'missing',
        status: 'degraded',
      });
      expect(result.workerHeartbeatAt).toBeNull();
    }

    const response = await callRoute(missing);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      status: 'degraded',
      db: true,
      redis: true,
      worker: 'missing',
      workerHeartbeatAt: null,
      version: expect.any(String) as unknown,
    });
  });

  it('A-04 Redis 실패 시 하트비트를 읽지 않음', async () => {
    const readHeartbeat = vi.fn(() => Promise.resolve(null));

    const result = await checkHealth(
      deps({ pingRedis: vi.fn(() => Promise.resolve(false)), readHeartbeat }),
    );

    expect(readHeartbeat).not.toHaveBeenCalled();
    expect(result).toMatchObject({ redis: false, worker: 'missing' });
  });
});

describe('GET /api/health(A-04, D-260)', () => {
  it('A-04 정상 → 200, version 포함, X-Request-Id·Cache-Control no-store', async () => {
    const response = await callRoute({
      db: true,
      redis: true,
      worker: 'ok',
      workerHeartbeatAt: HEARTBEAT_AT,
      status: 'ok',
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Request-Id')).not.toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({
      status: 'ok',
      db: true,
      redis: true,
      worker: 'ok',
      workerHeartbeatAt: HEARTBEAT_AT,
      version: expect.any(String) as unknown,
    });
  });

  it('EC-SYS-09 SERVICE_UNAVAILABLE Redis 실패 → 503 details.redis = false', async () => {
    const result = await checkHealth(deps({ pingRedis: vi.fn(() => Promise.resolve(false)) }));

    const response = await callRoute(result);

    expect(response.status).toBe(503);
    const { error } = errorBodySchema.parse(await response.json());
    expect(error.code).toBe('SERVICE_UNAVAILABLE');
    expect(error.details).toEqual({ db: true, redis: false });
    expect(error.requestId).toBe(response.headers.get('X-Request-Id'));
  });

  it('EC-SYS-13 SERVICE_UNAVAILABLE DB 실패 → 503 details.db = false', async () => {
    const result = await checkHealth(deps({ pingDb: vi.fn(() => Promise.resolve(false)) }));

    const response = await callRoute(result);

    expect(response.status).toBe(503);
    const { error } = errorBodySchema.parse(await response.json());
    expect(error.code).toBe('SERVICE_UNAVAILABLE');
    expect(error.details).toEqual({ db: false, redis: true });
    expect(error.requestId).toBe(response.headers.get('X-Request-Id'));
  });
});
