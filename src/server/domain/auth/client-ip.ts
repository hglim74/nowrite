import 'server-only';

// 클라이언트 IP(D-452). Route Handler는 원격 주소를 모르므로 같은 호스트 리버스 프록시(01 8.3)가 붙인 헤더를 쓴다.
import { isIP } from 'node:net';

export const UNKNOWN_CLIENT_IP = 'unknown';

// X-Forwarded-For는 마지막 값만 믿는다. 앞쪽 값은 클라이언트가 위조할 수 있다.
export const getClientIp = (request: Pick<Request, 'headers'>): string => {
  const forwardedFor = request.headers.get('x-forwarded-for');
  if (forwardedFor !== null) {
    const last = forwardedFor.split(',').at(-1)?.trim();
    if (last) return last;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return UNKNOWN_CLIENT_IP;
};

// `sessions.ip`(inet)에 넣을 수 있는 값만 남긴다.
export const toInetOrNull = (ip: string): string | null => (isIP(ip) === 0 ? null : ip);
