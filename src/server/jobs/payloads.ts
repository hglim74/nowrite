import 'server-only';

// 작업 종류별 payload 스키마(09 1.2~1.13, D-692). 등록(createJobRow)과 워커 시작 때 모두 이 스키마로 검증한다.
// payload에는 원문 텍스트를 넣지 않고 ID와 등록 시 고정값만 넣는다. 직렬화 상한 16KB(09 1.13).
import { z } from 'zod';

import { DOCUMENT_TYPES, EXPORT_FORMATS, type JobType } from '@/db/schema/enums';

export const JOB_PAYLOAD_MAX_BYTES = 16_384;
export const JOB_INSTRUCTION_MAX_CHARS = 4000;

const documentType = z.enum(DOCUMENT_TYPES);
const instruction = z.string().max(JOB_INSTRUCTION_MAX_CHARS).nullable();
const episodeNumber = z.int().min(1).max(500);
// n−1 회차 기준 상태 기록. 1화는 0이다.
const asOf = z.int().min(0).max(500);
const range = z.strictObject({ from: z.int().min(1), to: z.int().min(0) });

// 6종 문서의 승인 버전 ID 맵(근거 스냅샷).
const documentBasis = z.partialRecord(documentType, z.uuid());

const lengthSettings = z.strictObject({
  min: z.int().min(0),
  max: z.int().min(0),
  tolerance: z.int().min(0),
  allowedMin: z.int().min(0),
  allowedMax: z.int().min(0),
});

const textSourceRef = z.strictObject({
  sourceType: z.enum(['document', 'episode']),
  sourceId: z.uuid(),
  versionId: z.uuid(),
});

// J1 document_generation(09 1.2)
const documentGeneration = z.strictObject({
  type: z.literal('document_generation'),
  documentId: z.uuid(),
  docType: documentType,
  mode: z.enum(['generate', 'revise']),
  instruction,
  basis: z.union([documentBasis, z.strictObject({ project_settings_rev: z.int().min(1) })]),
  baseVersionId: z.uuid().nullable(),
  avoidReportId: z.uuid().nullable(),
  planRevision: z
    .strictObject({
      planRevisionId: z.uuid(),
      lockedCount: z.int().min(0),
      remainingRange: range,
      selectedOptionId: z.string().min(1).max(100),
    })
    .nullable(),
});

// J2 beat_generation(09 1.3)
const beatGeneration = z.strictObject({
  type: z.literal('beat_generation'),
  episodeId: z.uuid(),
  episodeNumber,
  instruction,
  basis: z.strictObject({ documents: documentBasis, storyStateAsOf: asOf }),
  requestedStatus: z.enum(['pending', 'beats_draft', 'beats_approved']),
});

// J3 episode_generation(09 1.4)
const episodeGeneration = z.strictObject({
  type: z.literal('episode_generation'),
  episodeId: z.uuid(),
  episodeNumber,
  mode: z.enum(['full', 'beat']),
  beatIndex: z.int().min(0).nullable(),
  beatsVersionId: z.uuid(),
  baseVersionId: z.uuid().nullable(),
  instruction,
  basis: z.strictObject({ documents: documentBasis, storyStateAsOf: asOf }),
  lengthSettings,
  beatTargets: z.array(z.int().min(0)).min(1).max(6),
  avoidReportId: z.uuid().nullable(),
});

// J4 plan_revision(09 1.5)
const planRevision = z.strictObject({
  type: z.literal('plan_revision'),
  planRevisionId: z.uuid(),
  kind: z.enum(['extend', 'shrink']),
  oldTotal: z.int().min(1),
  newTotal: z.int().min(1),
  lockedCount: z.int().min(0),
  instruction,
  basis: z.strictObject({ arc_structure: z.uuid(), episode_outline: z.uuid() }),
});

// J5 copyright_check(09 1.6). settingsSnapshot은 등록 트랜잭션에서 고정한다(06 FR-402).
const copyrightCheck = z.strictObject({
  type: z.literal('copyright_check'),
  target: z.strictObject({
    targetType: z.enum(['document', 'episode']),
    targetId: z.uuid(),
    versionId: z.uuid(),
  }),
  settingsSnapshot: z.strictObject({
    textWarnChars: z.int().min(1),
    textBlockChars: z.int().min(1),
    properNounMaxSearch: z.int().min(0),
    searchCacheDays: z.int().min(0),
    splitChars: z.int().min(1),
  }),
  pairJobId: z.uuid().nullable(),
});

// J6 consistency_check(09 1.7)
const consistencyCheck = z.strictObject({
  type: z.literal('consistency_check'),
  episodeId: z.uuid(),
  episodeNumber,
  versionId: z.uuid(),
  beatsVersionId: z.uuid(),
  storyStateAsOf: asOf,
  pairJobId: z.uuid(),
});

// J7 input_filter(09 1.8)
const inputFilter = z.strictObject({
  type: z.literal('input_filter'),
  projectId: z.uuid(),
  settingsRevisionId: z.uuid(),
  settingsRev: z.int().min(1),
});

// J8 episode_summary(09 1.9)
const episodeSummary = z.strictObject({
  type: z.literal('episode_summary'),
  episodeId: z.uuid(),
  episodeNumber,
  lockedVersionId: z.uuid(),
  storyStateAsOf: asOf,
});

// J9 state_extraction(09 1.10)
const stateExtraction = z.strictObject({
  type: z.literal('state_extraction'),
  episodeId: z.uuid(),
  episodeNumber,
  summaryId: z.uuid(),
  prevAsOf: asOf,
});

// J10·J11(09 1.11)
const textIndex = textSourceRef.extend({ type: z.literal('text_index') });
const embeddingIndex = textSourceRef.extend({ type: z.literal('embedding_index') });

// J12 review_log_export(09 1.12). filters 형식은 C-08 `CopyrightReportFilters`(T-602)가 정한다(D-692).
const reviewLogExport = z.strictObject({
  type: z.literal('review_log_export'),
  exportId: z.uuid(),
  format: z.enum(EXPORT_FORMATS),
  filters: z.record(z.string(), z.unknown()),
  includeContent: z.boolean(),
});

const payloadSchemas = [
  documentGeneration,
  beatGeneration,
  episodeGeneration,
  planRevision,
  copyrightCheck,
  consistencyCheck,
  inputFilter,
  episodeSummary,
  stateExtraction,
  textIndex,
  embeddingIndex,
  reviewLogExport,
] as const;

export const jobPayloadSchema = z
  .discriminatedUnion('type', payloadSchemas)
  .refine((payload) => payloadBytes(payload) <= JOB_PAYLOAD_MAX_BYTES, {
    error: `payload는 ${String(JOB_PAYLOAD_MAX_BYTES)}바이트를 넘을 수 없습니다.`,
  });

export type JobPayload = z.infer<typeof jobPayloadSchema>;
export type JobPayloadOf<T extends JobType> = Extract<JobPayload, { type: T }>;

export function payloadBytes(payload: unknown): number {
  return Buffer.byteLength(JSON.stringify(payload), 'utf8');
}

// payload.mode(document_generation·episode_generation)만 JobSummary.mode로 드러낸다(08 1.9, D-157).
export type JobMode = 'generate' | 'revise' | 'full' | 'beat';

export function jobModeOf(payload: unknown): JobMode | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { type, mode } = payload as { type?: unknown; mode?: unknown };
  if (type !== 'document_generation' && type !== 'episode_generation') return null;
  return mode === 'generate' || mode === 'revise' || mode === 'full' || mode === 'beat'
    ? mode
    : null;
}
