import net from 'node:net';

import { Redis } from 'ioredis';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pingDb } from '@/db/client';

import { workerDbName } from '../../helpers/integration-global';
import {
  clearTestRedisKeys,
  createTestRedis,
  testRedisPrefix,
  testRedisUrl,
  testWorkerId,
} from '../../helpers/redis';
import { ownerUrlFor } from '../../helpers/test-env';

const dbName = workerDbName(testWorkerId());

async function withClient<T>(url: string, run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

describe('통합 테스트 DB 격리(14 2.2)', () => {
  it('T-007① D-179 DATABASE_URL → nowrite_app 계정으로 fork별 복제 DB에 접속', async () => {
    const row = await withClient(process.env.DATABASE_URL ?? '', async (client) => {
      const result = await client.query<{ user: string; db: string }>(
        'select current_user as user, current_database() as db',
      );
      return result.rows[0];
    });
    expect(row).toEqual({ user: 'nowrite_app', db: dbName });
  });

  it('T-007① D-303 복제 DB → vector·pg_trgm 확장과 마이그레이션 기록 1행 이상', async () => {
    const { extensions, migrations } = await withClient(ownerUrlFor(dbName), async (client) => {
      const ext = await client.query<{ extname: string }>('select extname from pg_extension');
      const mig = await client.query<{ count: string }>(
        'select count(*) as count from drizzle.__drizzle_migrations',
      );
      return { extensions: ext.rows.map((r) => r.extname), migrations: Number(mig.rows[0]?.count) };
    });
    expect(extensions).toEqual(expect.arrayContaining(['vector', 'pg_trgm']));
    expect(migrations).toBeGreaterThanOrEqual(1);
  });

  it('T-007① D-174 앱 계정 CREATE TABLE → 42501, owner 계정 TRUNCATE → 성공', async () => {
    await expect(
      withClient(process.env.DATABASE_URL ?? '', (client) =>
        client.query('create table public.t007_forbidden (id int)'),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await withClient(ownerUrlFor(dbName), async (client) => {
      await client.query('create table public.t007_probe (id serial primary key)');
      try {
        await client.query('insert into public.t007_probe default values');
        await client.query('truncate table public.t007_probe restart identity cascade');
        const { rows } = await client.query<{ count: string }>(
          'select count(*) as count from public.t007_probe',
        );
        expect(Number(rows[0]?.count)).toBe(0);
      } finally {
        await client.query('drop table public.t007_probe');
      }
    });
  });

  it('T-007① D-302 앱 코드 pingDb() → 복제 DB에 접속해 true', async () => {
    await expect(pingDb(5000)).resolves.toBe(true);
  });
});

describe('통합 테스트 Redis 접두(14 2.2-4)', () => {
  const prefixed = createTestRedis();
  const raw = new Redis(testRedisUrl(), { lazyConnect: true, maxRetriesPerRequest: 1 });

  beforeAll(async () => {
    await Promise.all([prefixed.connect(), raw.connect()]);
  });

  afterAll(() => {
    prefixed.disconnect();
    raw.disconnect();
  });

  it('T-007① D-304 createTestRedis로 쓴 키 → nowrite:test:<workerId>: 접두로 저장, 정리 후 0개', async () => {
    const prefix = testRedisPrefix();
    expect(prefix).toBe(`nowrite:test:${testWorkerId()}:`);

    await prefixed.set('isolation:probe', '1');
    await expect(raw.get(`${prefix}isolation:probe`)).resolves.toBe('1');

    await expect(clearTestRedisKeys(raw)).resolves.toBeGreaterThanOrEqual(1);
    await expect(raw.keys(`${prefix}*`)).resolves.toEqual([]);
  });

  it('T-007① D-304 keyPrefix 있는 클라이언트로 정리 → 오류', async () => {
    await expect(clearTestRedisKeys(prefixed)).rejects.toThrow('[test-redis]');
  });
});

describe('통합 테스트 네트워크 가드(14 9.3)', () => {
  it('T-007① D-301 외부 호스트 연결 → [network-guard] 예외', () => {
    expect(() => net.connect({ host: 'example.com', port: 80 })).toThrow(
      '[network-guard] 차단된 연결: example.com:80',
    );
  });
});
