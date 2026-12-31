import 'server-only';

// 커밋 후 발행용 Redis Streams 이벤트 모듈(01 2.3-5·7.1, 08 5.2, D-24). SSE는 `server/events/sse.ts`, 페이로드 스키마는 `server/events/schemas.ts`다.
// 이벤트에는 본문·원고 텍스트를 넣지 않는다(01 7.5, 08 5.2). 클라이언트는 받은 뒤 API로 다시 읽는다.
import { logger } from './logger';
import { ensureRedisConnected, getRedis, type RedisLike } from './redis';

// 01 2.3-3·D-24의 `XADD ... MAXLEN ~ 1000`.
export const EVENT_STREAM_MAXLEN = 1000;
// 08 5.2 "이벤트는 최대 4KB". 봉투 JSON의 UTF-8 바이트 수로 센다.
export const EVENT_MAX_BYTES = 4096;
export const EVENT_ENVELOPE_VERSION = 1;

export interface EventEnvelope<T = unknown> {
  v: number;
  projectId: string;
  occurredAt: string;
  data: T;
}

export interface StreamEvent {
  id: string;
  type: string;
  envelope: EventEnvelope;
}

type XReadReply = [key: string, entries: [id: string, fields: string[]][]][] | null;

// 테스트에서 가짜 클라이언트를 주입할 수 있도록 필요한 명령만 둔다.
export interface EventRedisLike extends RedisLike {
  xadd(key: string, ...args: (string | number)[]): Promise<string | null>;
  xread(...args: (string | number)[]): Promise<XReadReply>;
}

export function eventStreamKey(projectId: string): string {
  return `nowrite:events:${projectId}`;
}

export interface PublishEventOptions {
  redis?: EventRedisLike;
  now?: Date;
}

export async function publishEvent(
  projectId: string,
  type: string,
  data: unknown,
  { redis = getRedis(), now = new Date() }: PublishEventOptions = {},
): Promise<string> {
  const envelope: EventEnvelope = {
    v: EVENT_ENVELOPE_VERSION,
    projectId,
    occurredAt: now.toISOString(),
    data,
  };
  const json = JSON.stringify(envelope);
  const bytes = Buffer.byteLength(json, 'utf8');
  if (bytes > EVENT_MAX_BYTES) {
    // 메시지에 페이로드를 넣지 않는다.
    throw new Error(`event ${type} exceeds ${String(EVENT_MAX_BYTES)} bytes (${String(bytes)})`);
  }

  await ensureRedisConnected(redis);
  const id = await redis.xadd(
    eventStreamKey(projectId),
    'MAXLEN',
    '~',
    EVENT_STREAM_MAXLEN,
    '*',
    'type',
    type,
    'envelope',
    json,
  );
  // NOMKSTREAM을 쓰지 않으므로 null은 오지 않는다.
  if (id === null) throw new Error(`XADD returned null for event ${type}`);

  logger.debug({ event: 'infra.event_published', projectId, type }, 'event published');
  return id;
}

export interface ReadEventsOptions {
  redis?: EventRedisLike;
  // 지정하면 XREAD BLOCK. 공유 command 클라이언트를 막지 않도록 SSE 핸들러는 createRedis('blocking')을 넘긴다.
  blockMs?: number;
  count?: number;
}

export async function readEvents(
  projectId: string,
  lastId: string,
  { redis = getRedis(), blockMs, count }: ReadEventsOptions = {},
): Promise<StreamEvent[]> {
  const args: (string | number)[] = [];
  if (count !== undefined) args.push('COUNT', count);
  if (blockMs !== undefined) args.push('BLOCK', blockMs);
  args.push('STREAMS', eventStreamKey(projectId), lastId);

  await ensureRedisConnected(redis);
  const reply = await redis.xread(...args);
  if (reply === null) return [];

  return reply.flatMap(([, entries]) => entries.map(([id, fields]) => parseEntry(id, fields)));
}

type XRangeReply = [id: string, fields: string[]][];

// S-01 재생 판정용(08 5.5-2). 가장 오래된·최신 Stream ID만 읽는다.
export interface StreamBoundsRedisLike extends RedisLike {
  xrange(key: string, start: string, end: string, count: 'COUNT', n: number): Promise<XRangeReply>;
  xrevrange(
    key: string,
    end: string,
    start: string,
    count: 'COUNT',
    n: number,
  ): Promise<XRangeReply>;
}

export interface StreamBounds {
  // 스트림이 비었거나 키가 없으면 둘 다 null.
  first: string | null;
  last: string | null;
}

export async function readStreamBounds(
  projectId: string,
  redis: StreamBoundsRedisLike,
): Promise<StreamBounds> {
  const key = eventStreamKey(projectId);
  await ensureRedisConnected(redis);
  const [oldest] = await redis.xrange(key, '-', '+', 'COUNT', 1);
  const [newest] = await redis.xrevrange(key, '+', '-', 'COUNT', 1);
  return { first: oldest?.[0] ?? null, last: newest?.[0] ?? null };
}

function parseEntry(id: string, fields: string[]): StreamEvent {
  const type = fieldValue(fields, 'type');
  const envelope = fieldValue(fields, 'envelope');
  // publishEvent만 쓰는 스트림이라 필드가 빠졌으면 불변식 위반이다.
  if (type === undefined || envelope === undefined) {
    throw new Error(`malformed event entry ${id}`);
  }
  return { id, type, envelope: JSON.parse(envelope) as EventEnvelope };
}

// XREAD 필드는 [name, value, name, value, ...] 평면 배열이다.
function fieldValue(fields: string[], name: string): string | undefined {
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === name) return fields[i + 1];
  }
  return undefined;
}
