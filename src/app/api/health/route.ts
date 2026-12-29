// A-04 GET /api/health(08 3.1, D-260). DB·Redis 중 하나라도 실패하면 503, 워커 하트비트 누락은 200 degraded다.
import { ServiceUnavailableError } from '@/server/errors';
import { json, withRoute } from '@/server/http/route';
import { getHealth } from '@/server/infra/health';
import { APP_VERSION } from '@/server/infra/version';

export const GET = withRoute({ route: '/api/health', auth: 'none' }, async () => {
  const { db, redis, worker, workerHeartbeatAt, status } = await getHealth();
  if (!db || !redis) {
    throw new ServiceUnavailableError({ details: { db, redis } });
  }
  return json(200, { status, db, redis, worker, workerHeartbeatAt, version: APP_VERSION });
});
