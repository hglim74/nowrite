import 'server-only';

// 08 5.3 스키마를 검사한 뒤 XADD하는 발행 래퍼(08 8.1, D-263). 원시 XADD/XREAD는 infra/events.ts다.
// 커밋 후에만 부른다(02 1.2-4). 발행 실패는 호출자가 warn으로 남기고 무시한다(08 5.3, DB가 진실 원천).
import { publishEvent, type PublishEventOptions } from '@/server/infra/events';

import { EVENT_DATA_SCHEMAS, type EventData, type EventType } from './schemas';

export type PublishProjectEvent = <T extends EventType>(
  projectId: string,
  type: T,
  data: EventData<T>,
  now: Date,
) => Promise<unknown>;

// 스키마 위반은 발행자 버그이므로 XADD 전에 ZodError로 실패한다(08 8.4).
export async function publishProjectEvent<T extends EventType>(
  projectId: string,
  type: T,
  data: EventData<T>,
  options: PublishEventOptions = {},
): Promise<string> {
  const parsed = EVENT_DATA_SCHEMAS[type].parse(data);
  return publishEvent(projectId, type, parsed, options);
}

export const createProjectEventPublisher =
  (options: Omit<PublishEventOptions, 'now'> = {}): PublishProjectEvent =>
  (projectId, type, data, now) =>
    publishProjectEvent(projectId, type, data, { ...options, now });
