// SSE 이벤트 페이로드 스키마(08 5.2·5.3·5.4, 11 9.1). 웹·워커·클라이언트(`use-project-events.ts`)가 공유하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4, D-702).
import { z } from 'zod';

import {
  COPYRIGHT_ITEM_CODES,
  COPYRIGHT_VERDICTS,
  DOCUMENT_TYPES,
  JOB_TYPES,
  type JobType,
} from '@/db/schema/enums';

export const EVENT_ENVELOPE_VERSION = 1;

// 01 2.3-5·08 5.3 확정 목록.
export const EVENT_TYPES = [
  'job.started',
  'job.progress',
  'job.succeeded',
  'job.failed',
  'entity.updated',
  'resync',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const JOB_EVENT_TYPES = [
  'job.started',
  'job.progress',
  'job.succeeded',
  'job.failed',
] as const satisfies readonly EventType[];

// 08 5.4 표. 작업 종류별 단계 순서다. `JobStage`는 값의 합집합이다.
export const JOB_STAGES_BY_TYPE = {
  document_generation: ['preparing', 'input_filter', 'generating', 'validating', 'saving'],
  beat_generation: ['preparing', 'input_filter', 'generating', 'validating', 'saving'],
  episode_generation: ['preparing', 'input_filter', 'generating', 'length_adjusting', 'saving'],
  copyright_check: ['preparing', 'checking', 'aggregating', 'saving'],
  consistency_check: ['preparing', 'checking', 'saving'],
  plan_revision: ['preparing', 'generating', 'validating', 'saving'],
  input_filter: ['checking', 'saving'],
  episode_summary: ['summarizing', 'saving'],
  state_extraction: ['merging', 'saving'],
  text_index: ['indexing'],
  embedding_index: ['indexing'],
  review_log_export: ['verifying_chain', 'collecting', 'writing', 'saving'],
} as const satisfies Record<JobType, readonly string[]>;

export const JOB_STAGES = [
  'preparing',
  'input_filter',
  'generating',
  'validating',
  'length_adjusting',
  'checking',
  'aggregating',
  'summarizing',
  'merging',
  'indexing',
  'verifying_chain',
  'collecting',
  'writing',
  'saving',
] as const;
export type JobStage = (typeof JOB_STAGES)[number];

export const JobTypeSchema = z.enum(JOB_TYPES);
export const DocumentTypeSchema = z.enum(DOCUMENT_TYPES);
export const JobStageSchema = z.enum(JOB_STAGES);

// 08 1.9 TargetRef
export const TargetRefSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project'), id: z.uuid() }),
  z.object({ type: z.literal('document'), id: z.uuid(), docType: DocumentTypeSchema }),
  z.object({ type: z.literal('document_version'), id: z.uuid(), docType: DocumentTypeSchema }),
  z.object({ type: z.literal('episode'), id: z.uuid(), episodeNumber: z.int() }),
  z.object({ type: z.literal('episode_version'), id: z.uuid(), episodeNumber: z.int() }),
  z.object({ type: z.literal('plan_revision'), id: z.uuid() }),
]);

// 08 5.3 EntityUpdated.entityType. JobFailed.recovered.entityType도 같은 값을 쓴다(D-702).
export const ENTITY_TYPES = [
  'project',
  'document',
  'episode',
  'plan_revision',
  'story_state',
  'copyright_settings',
  'review_log_export',
] as const;
export const EntityTypeSchema = z.enum(ENTITY_TYPES);
export type EntityType = (typeof ENTITY_TYPES)[number];

const JobEventBase = z.object({ jobId: z.uuid(), jobType: JobTypeSchema, target: TargetRefSchema });

export const JobStartedSchema = JobEventBase.extend({ attempt: z.int().min(1) });

export const JobProgressSchema = JobEventBase.extend({
  stage: JobStageSchema,
  percent: z.number().min(0).max(100).nullable(),
  done: z.int().optional(),
  total: z.int().optional(),
  outputChars: z.int().optional(),
  item: z.enum(COPYRIGHT_ITEM_CODES).optional(),
  attempt: z.int().min(1),
});

export const JobSucceededSchema = JobEventBase.extend({
  result: z.object({
    versionId: z.uuid().optional(),
    reportId: z.uuid().optional(),
    revisionId: z.uuid().optional(),
    exportId: z.uuid().optional(),
    verdict: z.enum(COPYRIGHT_VERDICTS).optional(),
    warning: z
      .enum([
        'basis_outdated',
        'blocked_content_unchanged',
        'length_out_of_range',
        'outline_missing',
      ])
      .optional(),
    skipped: z.enum(['superseded']).optional(),
  }),
  durationMs: z.int(),
});

export const JobFailedSchema = JobEventBase.extend({
  status: z.enum(['failed', 'canceled']),
  error: z.object({ code: z.string(), message: z.string() }),
  recovered: z.object({ entityType: EntityTypeSchema, status: z.string() }).nullable(),
});

export const EntityUpdatedSchema = z.object({
  entityType: EntityTypeSchema,
  entityId: z.uuid(),
  docType: DocumentTypeSchema.optional(),
  episodeNumber: z.int().optional(),
  status: z.string().optional(),
  prevStatus: z.string().optional(),
  transition: z.string().optional(),
  cause: z
    .object({
      kind: z.enum(['user', 'job', 'propagation', 'plan_revision', 'project_settings']),
      sourceType: DocumentTypeSchema.optional(),
      revisionId: z.uuid().optional(),
      jobId: z.uuid().optional(),
    })
    .optional(),
});

export const RESYNC_REASONS = [
  'stream_trimmed',
  'invalid_last_event_id',
  'server_restart',
] as const;
export const ResyncSchema = z.object({ reason: z.enum(RESYNC_REASONS) });

export const EVENT_DATA_SCHEMAS = {
  'job.started': JobStartedSchema,
  'job.progress': JobProgressSchema,
  'job.succeeded': JobSucceededSchema,
  'job.failed': JobFailedSchema,
  'entity.updated': EntityUpdatedSchema,
  resync: ResyncSchema,
} as const satisfies Record<EventType, z.ZodType>;

export type EventData<T extends EventType> = z.output<(typeof EVENT_DATA_SCHEMAS)[T]>;

// 08 5.2 봉투. `v`는 따로 확인해 모르는 버전을 무시한다(11 9.1).
export const EventEnvelopeSchema = z.object({
  v: z.int(),
  projectId: z.uuid(),
  occurredAt: z.iso.datetime(),
  data: z.unknown(),
});

export type ParsedEvent = {
  [T in EventType]: { type: T; projectId: string; occurredAt: string; data: EventData<T> };
}[EventType];

const isEventType = (value: string): value is EventType =>
  (EVENT_TYPES as readonly string[]).includes(value);

// SSE 프레임의 `event:`·`data:`를 해석한다. 모르는 이벤트·버전·형식이면 null(무시, 08 5.2).
export function parseEventFrame(type: string, data: string): ParsedEvent | null {
  if (!isEventType(type)) return null;
  let json: unknown;
  try {
    json = JSON.parse(data);
  } catch {
    return null;
  }
  const envelope = EventEnvelopeSchema.safeParse(json);
  if (!envelope.success || envelope.data.v !== EVENT_ENVELOPE_VERSION) return null;
  const payload = EVENT_DATA_SCHEMAS[type].safeParse(envelope.data.data);
  if (!payload.success) return null;
  return {
    type,
    projectId: envelope.data.projectId,
    occurredAt: envelope.data.occurredAt,
    data: payload.data,
  } as ParsedEvent;
}

// Redis Stream ID `{ms}-{seq}`(08 5.2). 형식이 아니면 null.
const STREAM_ID_PATTERN = /^(?<ms>\d{1,20})-(?<seq>\d{1,20})$/;

export function parseStreamId(value: string): [bigint, bigint] | null {
  const groups = STREAM_ID_PATTERN.exec(value)?.groups;
  if (groups?.ms === undefined || groups.seq === undefined) return null;
  return [BigInt(groups.ms), BigInt(groups.seq)];
}

export const isStreamId = (value: string): boolean => parseStreamId(value) !== null;

// 숫자 쌍으로 비교한다(문자열 비교는 자릿수가 다르면 틀린다, 11 9.1). 둘 다 형식이 맞아야 한다.
export function compareStreamIds(a: string, b: string): number {
  const left = parseStreamId(a);
  const right = parseStreamId(b);
  if (left === null || right === null) throw new Error('invalid stream id');
  if (left[0] !== right[0]) return left[0] < right[0] ? -1 : 1;
  if (left[1] !== right[1]) return left[1] < right[1] ? -1 : 1;
  return 0;
}
