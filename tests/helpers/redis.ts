// 통합 테스트용 Redis 키 접두(14 2.2-4, D-180·D-304). 환경 변수가 아니라 workerId로 계산한다.
// 같은 Redis를 쓰는 fork끼리 키가 섞이지 않도록 `nowrite:test:<workerId>:` 아래에만 쓴다.
import { Redis } from 'ioredis';

import { loadTestEnv } from './test-env';

// VITEST_POOL_ID는 1..maxWorkers다. 메인 프로세스처럼 값이 없으면 1로 본다.
export const testWorkerId = (): string => process.env.VITEST_POOL_ID ?? '1';

export const testRedisPrefix = (workerId: string = testWorkerId()): string =>
  `nowrite:test:${workerId}:`;

export function testRedisUrl(): string {
  const url = loadTestEnv().REDIS_URL;
  if (url === undefined) throw new Error('[test-redis] 필수 환경 변수가 없습니다: REDIS_URL');
  return url;
}

// keyPrefix가 붙은 클라이언트. 테스트 코드는 접두 없이 키를 쓴다.
export function createTestRedis(workerId: string = testWorkerId()): Redis {
  return new Redis(testRedisUrl(), {
    keyPrefix: testRedisPrefix(workerId),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectionName: `nowrite:test:${workerId}`,
  });
}

// keyPrefix는 SCAN의 MATCH에 붙지 않으므로 접두 없는 클라이언트를 받는다. 지운 키 수를 돌려준다.
export async function clearTestRedisKeys(
  client: Redis,
  workerId: string = testWorkerId(),
): Promise<number> {
  if (client.options.keyPrefix) {
    throw new Error('[test-redis] clearTestRedisKeys에는 keyPrefix 없는 클라이언트를 넘기세요');
  }
  let cursor = '0';
  let deleted = 0;
  do {
    const [next, keys] = await client.scan(
      cursor,
      'MATCH',
      `${testRedisPrefix(workerId)}*`,
      'COUNT',
      500,
    );
    cursor = next;
    if (keys.length > 0) deleted += await client.del(...keys);
  } while (cursor !== '0');
  return deleted;
}
