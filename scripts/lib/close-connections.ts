// CLI 종료 전에 DB 풀과 Redis 연결을 닫아 프로세스가 남지 않게 한다.
import { getPool } from '@/db/client';
import { getRedis } from '@/server/infra/redis';

export async function closeConnections(): Promise<void> {
  getRedis().disconnect();
  await getPool().end();
}
