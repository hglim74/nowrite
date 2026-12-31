// S-01 GET /api/projects/{projectId}/events(08 5장). 연결마다 blocking Redis 1개, 30분 뒤 서버가 닫는다(D-115).
import { createSseHandler } from '@/server/events/sse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = createSseHandler();
