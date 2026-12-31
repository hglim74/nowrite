// 작업 payload 스키마(09 1.2~1.13, T-109). 12종 각각 정상 1건과 대표 위반, 16KB 상한을 확인한다.
import { describe, expect, it } from 'vitest';

import { JOB_TYPES } from '@/db/schema/enums';
import {
  JOB_INSTRUCTION_MAX_CHARS,
  JOB_PAYLOAD_MAX_BYTES,
  jobModeOf,
  jobPayloadSchema,
  type JobPayload,
  payloadBytes,
} from '@/server/jobs/payloads';

const U = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const lengthSettings = { min: 4500, max: 5500, tolerance: 500, allowedMin: 4000, allowedMax: 6000 };

const VALID: Record<(typeof JOB_TYPES)[number], JobPayload> = {
  document_generation: {
    type: 'document_generation',
    documentId: U(1),
    docType: 'worldbuilding',
    mode: 'generate',
    instruction: null,
    basis: { project_brief: U(2) },
    baseVersionId: null,
    avoidReportId: null,
    planRevision: null,
  },
  beat_generation: {
    type: 'beat_generation',
    episodeId: U(1),
    episodeNumber: 1,
    instruction: '긴장감 있게',
    basis: { documents: { episode_outline: U(2) }, storyStateAsOf: 0 },
    requestedStatus: 'pending',
  },
  episode_generation: {
    type: 'episode_generation',
    episodeId: U(1),
    episodeNumber: 3,
    mode: 'beat',
    beatIndex: 1,
    beatsVersionId: U(2),
    baseVersionId: U(3),
    instruction: null,
    basis: { documents: {}, storyStateAsOf: 2 },
    lengthSettings,
    beatTargets: [1000, 1500],
    avoidReportId: null,
  },
  plan_revision: {
    type: 'plan_revision',
    planRevisionId: U(1),
    kind: 'extend',
    oldTotal: 100,
    newTotal: 120,
    lockedCount: 10,
    instruction: null,
    basis: { arc_structure: U(2), episode_outline: U(3) },
  },
  copyright_check: {
    type: 'copyright_check',
    target: { targetType: 'episode', targetId: U(1), versionId: U(2) },
    settingsSnapshot: {
      textWarnChars: 50,
      textBlockChars: 200,
      properNounMaxSearch: 20,
      searchCacheDays: 30,
      splitChars: 8000,
    },
    pairJobId: U(3),
  },
  consistency_check: {
    type: 'consistency_check',
    episodeId: U(1),
    episodeNumber: 2,
    versionId: U(2),
    beatsVersionId: U(3),
    storyStateAsOf: 1,
    pairJobId: U(4),
  },
  input_filter: {
    type: 'input_filter',
    projectId: U(1),
    settingsRevisionId: U(2),
    settingsRev: 1,
  },
  episode_summary: {
    type: 'episode_summary',
    episodeId: U(1),
    episodeNumber: 1,
    lockedVersionId: U(2),
    storyStateAsOf: 0,
  },
  state_extraction: {
    type: 'state_extraction',
    episodeId: U(1),
    episodeNumber: 1,
    summaryId: U(2),
    prevAsOf: 0,
  },
  text_index: { type: 'text_index', sourceType: 'document', sourceId: U(1), versionId: U(2) },
  embedding_index: {
    type: 'embedding_index',
    sourceType: 'episode',
    sourceId: U(1),
    versionId: U(2),
  },
  review_log_export: {
    type: 'review_log_export',
    exportId: U(1),
    format: 'csv',
    filters: {},
    includeContent: false,
  },
};

describe('작업 payload 스키마(09 1.13)', () => {
  it.each(JOB_TYPES.map((type) => [type]))('T-109 09 1.13 %s 정상 payload 통과', (type) => {
    expect(jobPayloadSchema.parse(VALID[type])).toEqual(VALID[type]);
  });

  it('T-109 09 1.13 모르는 type은 거부', () => {
    expect(jobPayloadSchema.safeParse({ ...VALID.text_index, type: 'unknown' }).success).toBe(
      false,
    );
  });

  it('T-109 09 1.13 strictObject: 원문 필드(content)를 덧붙이면 거부', () => {
    expect(jobPayloadSchema.safeParse({ ...VALID.episode_summary, content: '본문' }).success).toBe(
      false,
    );
  });

  it('T-109 09 1.13 instruction 4,000자 통과·4,001자 거부', () => {
    const ok = { ...VALID.beat_generation, instruction: '가'.repeat(JOB_INSTRUCTION_MAX_CHARS) };
    const over = { ...ok, instruction: '가'.repeat(JOB_INSTRUCTION_MAX_CHARS + 1) };
    expect(jobPayloadSchema.safeParse(ok).success).toBe(true);
    expect(jobPayloadSchema.safeParse(over).success).toBe(false);
  });

  it('T-109 09 1.13 직렬화 16KB 초과 payload 거부', () => {
    const big = {
      ...VALID.review_log_export,
      filters: { note: 'a'.repeat(JOB_PAYLOAD_MAX_BYTES) },
    };
    expect(payloadBytes(big)).toBeGreaterThan(JOB_PAYLOAD_MAX_BYTES);
    expect(jobPayloadSchema.safeParse(big).success).toBe(false);
  });

  it('T-109 09 1.4 beatTargets는 1~6개, episodeNumber는 1~500', () => {
    const base = VALID.episode_generation;
    expect(jobPayloadSchema.safeParse({ ...base, beatTargets: [] }).success).toBe(false);
    expect(jobPayloadSchema.safeParse({ ...base, beatTargets: Array(7).fill(1) }).success).toBe(
      false,
    );
    expect(jobPayloadSchema.safeParse({ ...base, episodeNumber: 0 }).success).toBe(false);
    expect(jobPayloadSchema.safeParse({ ...base, episodeNumber: 501 }).success).toBe(false);
  });

  it('T-109 08 1.9 D-157 JobSummary.mode는 document_generation·episode_generation의 payload.mode만', () => {
    expect(jobModeOf(VALID.document_generation)).toBe('generate');
    expect(jobModeOf(VALID.episode_generation)).toBe('beat');
    expect(jobModeOf(VALID.beat_generation)).toBeNull();
    expect(jobModeOf(null)).toBeNull();
    expect(jobModeOf({ type: 'episode_generation', mode: 'other' })).toBeNull();
  });
});
