// E2E globalSetup(14 7.1, D-306). webServer가 뜬 뒤 테스트 전에 1회 돈다.
// 서버는 DB에 지연 연결하므로(D-302) 이 시점에 템플릿을 다시 만들고 `nowrite_e2e`를 복제해도 끊길 연결이 없다.
import { Redis } from 'ioredis';
import { Client } from 'pg';
import { uuidv7 } from 'uuidv7';

import { hashPassword } from '../../src/server/domain/auth/password';
import { cloneDatabase, prepareTemplate } from '../helpers/integration-global';
import { appUrlFor } from '../helpers/test-env';
import { E2E_DB, E2E_OWNER_LOGIN_ID, E2E_OWNER_PASSWORD, e2eRedisUrl } from './e2e-env';

// 로그인 E2E 소유자를 시드한다. 인증 서비스는 import 시 서버 env를 검증하므로 쓰지 않고,
// CLI `owner:create`와 같은 argon2id 해시(hashPassword)를 앱 계정으로 넣는다(D-645).
async function seedOwner(): Promise<void> {
  const client = new Client({ connectionString: appUrlFor(E2E_DB) });
  await client.connect();
  try {
    await client.query(
      `insert into users (id, login_id, password_hash) values ($1, $2, $3)
         on conflict (login_id) do nothing`,
      [uuidv7(), E2E_OWNER_LOGIN_ID, await hashPassword(E2E_OWNER_PASSWORD)],
    );
  } finally {
    await client.end();
  }
}

// 지난 실행의 로그인 실패 카운터(`nowrite:login-fail:*`, TTL 15분)가 남으면 로그인 E2E가 429로 막힌다.
async function clearLoginFailKeys(): Promise<void> {
  const redis = new Redis(e2eRedisUrl(), { lazyConnect: true, maxRetriesPerRequest: 1 });
  await redis.connect();
  try {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', 'nowrite:login-fail:*', 'COUNT', 500);
      cursor = next;
      if (keys.length > 0) await redis.del(...keys);
    } while (cursor !== '0');
  } finally {
    redis.disconnect();
  }
}

export default async function globalSetup(): Promise<void> {
  await prepareTemplate();
  await cloneDatabase(E2E_DB);
  await seedOwner();
  await clearLoginFailKeys();
}
