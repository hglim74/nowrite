import net from 'node:net';

import { Redis, Cluster } from 'ioredis';
import pg, { Client, Pool } from 'pg';
import { describe, expect, it } from 'vitest';

describe('no-io', () => {
  it('T-007② D-179 단위 테스트에서 new pg.Pool() → [no-io] 예외', () => {
    expect(() => new pg.Pool()).toThrow('[no-io] 단위 테스트에서 pg.Pool 사용 금지');
    expect(() => new Pool()).toThrow('[no-io] 단위 테스트에서 pg.Pool 사용 금지');
  });

  it('T-007② new pg.Client()·new Redis()·new Cluster() → 예외', () => {
    expect(() => new Client()).toThrow('[no-io] 단위 테스트에서 pg.Client 사용 금지');
    expect(() => new Redis()).toThrow('[no-io] 단위 테스트에서 ioredis.Redis 사용 금지');
    expect(() => new Cluster([])).toThrow('[no-io] 단위 테스트에서 ioredis.Cluster 사용 금지');
  });

  it('T-007② D-301 net.connect 외부·localhost 모두 → 예외', () => {
    expect(() => net.connect({ host: 'example.com', port: 80 })).toThrow(
      '[network-guard] 차단된 연결: example.com:80',
    );
    expect(() => net.connect(5432, '127.0.0.1')).toThrow(
      '[network-guard] 차단된 연결: 127.0.0.1:5432',
    );
  });

  it('T-007② D-302 db·redis 모듈 import만으로는 생성자를 부르지 않음', async () => {
    await expect(import('@/db/client')).resolves.toHaveProperty('getPool');
    await expect(import('@/server/infra/redis')).resolves.toHaveProperty('getRedis');
  });
});
