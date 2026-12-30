// A-01 POST /api/auth/login(08 3.1, 01 5.4). 실패 제한 429의 `Retry-After`는 withRoute가 붙인다.
import { buildSessionCookie, getClientIp, login } from '@/server/domain/auth';
import { loginRequestSchema } from '@/server/domain/auth/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  { route: '/api/auth/login', auth: 'none', body: loginRequestSchema },
  async ({ request, body }) => {
    const { user, expiresAt, token } = await login({
      loginId: body.loginId,
      password: body.password,
      ip: getClientIp(request),
      userAgent: request.headers.get('user-agent'),
    });
    return json(
      200,
      { user: { id: user.id, loginId: user.loginId }, expiresAt: expiresAt.toISOString() },
      { headers: { 'Set-Cookie': buildSessionCookie(token, expiresAt) } },
    );
  },
);
