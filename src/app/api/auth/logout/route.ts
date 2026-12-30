// A-02 POST /api/auth/logout(08 3.1). 세션이 이미 없어도 204라 auth 'none'이다(D-450).
import { buildClearedSessionCookie, logout, readSessionToken } from '@/server/domain/auth';
import { withRoute } from '@/server/http/route';

export const POST = withRoute({ route: '/api/auth/logout', auth: 'none' }, async ({ request }) => {
  await logout(readSessionToken(request));
  return new Response(null, {
    status: 204,
    headers: { 'Set-Cookie': buildClearedSessionCookie() },
  });
});
