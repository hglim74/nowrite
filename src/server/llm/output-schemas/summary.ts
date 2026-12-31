import 'server-only';

// 요약·상태 기록 출력 스키마(10 6.1 회차 요약·state_delta, 6.2 동일인 판정).
import { z } from 'zod';

import { Confidence, Notes } from './common';

// 저장 형식 04 FR-252로 변환 전의 LLM 출력
const Name = z.string().min(1).max(30);
export const StateDeltaOut = z.strictObject({
  characters: z
    .array(
      z.strictObject({
        name: Name,
        dictionaryRef: z
          .string()
          .regex(/^D\d+$/)
          .nullable(),
        isNew: z.boolean(),
        status: z.enum(['alive', 'dead', 'missing', 'unknown']).nullable(),
        location: z.string().max(50).nullable(),
        injuries: z.strictObject({
          added: z.array(z.string().max(50)).max(10),
          healed: z.array(z.string().max(50)).max(10),
        }),
        condition: z.string().max(50).nullable(),
        relationships: z
          .array(
            z.strictObject({ with: Name, label: z.string().max(30), change: z.string().max(100) }),
          )
          .max(10),
        evidenceExcerpt: z.string().min(1).max(200),
      }),
    )
    .max(30),
  facts: z
    .array(
      z.strictObject({
        op: z.enum(['add', 'update']),
        factId: z
          .string()
          .regex(/^K-\d{3,}$/)
          .nullable(),
        statement: z.string().min(1).max(300),
        category: z.enum(['world', 'plot', 'character', 'secret']),
        knownBy: z.array(z.string().min(1).max(30)).max(20),
      }),
    )
    .max(30),
  foreshadowing: z
    .array(
      z.strictObject({
        id: z.string().regex(/^F-\d{3,}$/),
        op: z.enum(['planted', 'hinted', 'resolved']),
        note: z.string().max(200),
      }),
    )
    .max(20),
  newTerms: z.array(
    z.strictObject({
      name: z.string().min(1).max(40),
      kind: z.enum(['person', 'place', 'organization', 'ability', 'item', 'event', 'other']),
      description: z.string().max(300),
    }),
  ),
  timeline: z.strictObject({
    inStoryTime: z.string().max(100).nullable(),
    elapsed: z.string().max(50).nullable(),
  }),
});
export const EpisodeSummaryOutput = z.strictObject({
  headline: z.string().min(1).max(80),
  summary: z.string().min(300).max(600),
  stateDelta: StateDeltaOut,
  notes: Notes,
});
export type EpisodeSummaryOutput = z.infer<typeof EpisodeSummaryOutput>;

export const SamePersonOutput = z.strictObject({
  decisions: z.array(
    z.strictObject({
      newRef: z.string().regex(/^X\d+$/),
      matchRef: z
        .string()
        .regex(/^C\d+$/)
        .nullable(),
      confidence: Confidence,
      reason: z.string().min(1).max(200),
    }),
  ),
  notes: Notes,
});
export type SamePersonOutput = z.infer<typeof SamePersonOutput>;
