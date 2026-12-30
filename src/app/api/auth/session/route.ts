// A-03 GET /api/auth/session(08 3.1). 세션 조회는 withRoute 해석기가 한 번만 한다(D-451).
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute({ route: '/api/auth/session' }, ({ session }) =>
  Promise.resolve(
    json(200, {
      user: { id: session.ownerId, loginId: session.loginId },
      expiresAt: session.expiresAt.toISOString(),
    }),
  ),
);
