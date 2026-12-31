import 'server-only';

// S-01 SSE 핸들러(08 5.1·5.2·5.5, 01 2.3-3·4, D-24·D-115). 프로젝트 스트림 `nowrite:events:{projectId}`를
// 연결마다 blocking 전용 Redis 클라이언트 1개로 XREAD BLOCK한다. 시간 값은 테스트가 주입한다(14 2.4, D-180).
import { z } from 'zod';

import { type Db, getDb } from '@/db/client';
import { getOwnedOrThrow } from '@/db/owner-scope';
import { projects } from '@/db/schema';
import { type RouteHandler, withRoute } from '@/server/http/route';
import {
  type EventEnvelope,
  type EventRedisLike,
  readEvents,
  readStreamBounds,
  type StreamBoundsRedisLike,
} from '@/server/infra/events';
import { logger as defaultLogger, type Logger } from '@/server/infra/logger';
import { createRedis, getRedis } from '@/server/infra/redis';
import { type Clock, systemClock } from '@/server/lib/clock';

import {
  compareStreamIds,
  EVENT_ENVELOPE_VERSION,
  isStreamId,
  type RESYNC_REASONS,
  ResyncSchema,
} from './schemas';

export const SSE_RETRY_MS = 3000;
export const SSE_PING_MS = 15_000;
export const SSE_MAX_CONNECTION_MS = 30 * 60_000;
// 한 번의 XREAD에서 읽는 최대 이벤트 수. 재생이 길어도 나눠 보낸다.
const READ_COUNT = 100;

export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;

// 연결마다 새로 만들고 닫을 때 disconnect한다(01 2.3-4).
export type BlockingEventRedis = EventRedisLike & { disconnect(): void };

export interface SseHandlerDeps {
  // 연결 최대 시간. 세션 남은 시간이 더 짧으면 그쪽을 쓴다(08 5.1, D-115).
  maxConnectionMs?: number;
  // XREAD BLOCK 시간이자 `: ping` 간격.
  pingMs?: number;
  db?: Db;
  // 재생 판정(XRANGE·XREVRANGE)용 공유 명령 클라이언트.
  redis?: StreamBoundsRedisLike;
  createBlockingRedis?: () => BlockingEventRedis;
  clock?: Clock;
  logger?: Logger;
}

type ResyncReason = (typeof RESYNC_REASONS)[number];

interface StartPoint {
  lastId: string;
  resync: ResyncReason | null;
}

const paramsSchema = z.strictObject({ projectId: z.uuid() });
// 수동 재연결용(08 5.1). 형식 검사는 400이 아니라 resync로 처리하므로 문자열만 받는다.
const querySchema = z.object({ lastEventId: z.string().optional() });

const EMPTY_STREAM_ID = '0-0';

// 08 5.5-2. 잘린 ID·잘못된 형식·스트림보다 앞선 ID(Redis 초기화)는 resync 후 현재 끝에서 이어 간다.
// `$` 대신 현재 마지막 ID를 써서 BLOCK 사이에 들어온 이벤트를 놓치지 않는다.
async function resolveStart(
  projectId: string,
  lastEventId: string | null,
  redis: StreamBoundsRedisLike,
): Promise<StartPoint> {
  const bounds = await readStreamBounds(projectId, redis);
  const tail = bounds.last ?? EMPTY_STREAM_ID;
  if (lastEventId === null) return { lastId: tail, resync: null };
  if (!isStreamId(lastEventId)) return { lastId: tail, resync: 'invalid_last_event_id' };
  if (bounds.first !== null && compareStreamIds(lastEventId, bounds.first) < 0) {
    return { lastId: tail, resync: 'stream_trimmed' };
  }
  const ahead =
    bounds.last === null
      ? lastEventId !== EMPTY_STREAM_ID
      : compareStreamIds(lastEventId, bounds.last) > 0;
  if (ahead) return { lastId: tail, resync: 'server_restart' };
  return { lastId: lastEventId, resync: null };
}

export function formatSseFrame(id: string, type: string, envelope: EventEnvelope): string {
  return `id: ${id}\nevent: ${type}\ndata: ${JSON.stringify(envelope)}\n\n`;
}

export function createSseHandler({
  maxConnectionMs = SSE_MAX_CONNECTION_MS,
  pingMs = SSE_PING_MS,
  db,
  redis,
  createBlockingRedis = () => createRedis('blocking'),
  clock = systemClock,
  logger = defaultLogger,
}: SseHandlerDeps = {}): RouteHandler {
  return withRoute(
    { route: '/api/projects/[projectId]/events', params: paramsSchema, query: querySchema },
    async ({ request, params, query, ownerId, session }) => {
      const { projectId } = params;
      // 보관 프로젝트도 구독할 수 있다(읽기, 08 5.1). 없거나 남의 프로젝트면 스트림을 열지 않고 404.
      await getOwnedOrThrow(db ?? getDb(), ownerId, projects, projectId, 'PROJECT_NOT_FOUND');

      const lastEventId = request.headers.get('Last-Event-ID') ?? query.lastEventId ?? null;
      const start = await resolveStart(projectId, lastEventId, redis ?? getRedis());
      const lifetimeMs = Math.max(
        0,
        Math.min(maxConnectionMs, session.expiresAt.getTime() - clock.now()),
      );

      const encoder = new TextEncoder();
      const reader = createBlockingRedis();
      let closed = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let close: () => void = () => undefined;

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          close = () => {
            if (closed) return;
            closed = true;
            clearTimeout(timer);
            request.signal.removeEventListener('abort', close);
            // 대기 중인 XREAD BLOCK이 reject되며 루프가 끝난다.
            reader.disconnect();
            // 브라우저가 먼저 끊었으면(cancel) 이미 닫힌 상태다.
            try {
              controller.close();
            } catch {
              // 무시
            }
          };
          const send = (text: string) => {
            if (!closed) controller.enqueue(encoder.encode(text));
          };

          // 30분(또는 세션 만료)이 지나면 서버가 닫아 재연결 때 세션을 다시 확인하게 한다(EC-SYS-12).
          timer = setTimeout(close, lifetimeMs);
          request.signal.addEventListener('abort', close);

          send(`retry: ${String(SSE_RETRY_MS)}\n\n`);
          if (start.resync !== null) {
            const envelope: EventEnvelope = {
              v: EVENT_ENVELOPE_VERSION,
              projectId,
              occurredAt: new Date(clock.now()).toISOString(),
              data: ResyncSchema.parse({ reason: start.resync }),
            };
            send(formatSseFrame(start.lastId, 'resync', envelope));
          }

          void (async () => {
            let lastId = start.lastId;
            try {
              while (!closed) {
                const events = await readEvents(projectId, lastId, {
                  redis: reader,
                  blockMs: pingMs,
                  count: READ_COUNT,
                });
                if (events.length === 0) {
                  send(': ping\n\n');
                  continue;
                }
                for (const event of events) {
                  send(formatSseFrame(event.id, event.type, event.envelope));
                  lastId = event.id;
                }
              }
            } catch (error) {
              // 닫으면서 끊은 연결의 reject는 정상이다. 그 밖의 Redis 오류는 연결을 닫고 브라우저 재연결에 맡긴다.
              if (!closed) {
                logger.warn(
                  { event: 'infra.redis_error', projectId, err: error },
                  'sse stream read failed',
                );
              }
            } finally {
              close();
            }
          })();
        },
        cancel() {
          close();
        },
      });

      return new Response(body, { status: 200, headers: SSE_HEADERS });
    },
  );
}
