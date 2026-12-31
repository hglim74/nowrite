import 'server-only';

// 검사 출력 스키마(10 5.1 일관성 검사, 5.3 입력 필터 L2).
import { z } from 'zod';

import { Confidence, Notes, Quote } from './common';

export const ConsistencyCode = z.enum([
  'setting_conflict',
  'character_trait_conflict',
  'dead_character',
  'location_conflict',
  'timeline_conflict',
  'injury_conflict',
  'relationship_conflict',
  'knowledge_conflict',
  'foreshadowing_error',
  'forbidden_element',
  'style_deviation',
]);
export const ForeshadowSubtype = z.enum([
  'missing_resolution',
  'unplanted_resolution',
  'already_resolved',
  'missing_plant',
]);
const Evidence = z.strictObject({
  source: z.enum(['document', 'story_state', 'episode', 'project']),
  ref: z.string().min(1).max(200),
  quote: z.string().min(1).max(200),
});
export const ConsistencyFindingOut = z.strictObject({
  code: ConsistencyCode,
  subtype: ForeshadowSubtype.nullable(),
  excerpt: z.string().min(1).max(200),
  evidence: Evidence,
  message: z.string().min(1).max(300),
  suggestion: z.string().max(300).nullable(),
});
export const PrecheckReview = z.strictObject({
  precheckId: z.string().regex(/^P-\d{2,}$/),
  decision: z.enum(['confirmed', 'dismissed']),
  excerpt: z.string().min(1).max(200).nullable(),
  message: z.string().min(1).max(300),
  suggestion: z.string().max(300).nullable(),
});
export const ConsistencyOutput = z.strictObject({
  findings: z.array(ConsistencyFindingOut),
  precheckReviews: z.array(PrecheckReview),
  notes: Notes,
});
export type ConsistencyOutput = z.infer<typeof ConsistencyOutput>;

export const InputFilterOutput = z.strictObject({
  findings: z
    .array(
      z.strictObject({
        field: z.enum(['title', 'keywords', 'forbiddenElements', 'ideaMemo']).nullable(),
        quote: Quote,
        kind: z.enum([
          'real_author',
          'existing_work',
          'existing_character',
          'real_person',
          'imitation_request',
        ]),
        name: z.string().min(1).max(100),
        confidence: Confidence,
      }),
    )
    .max(30),
  notes: Notes,
});
export type InputFilterOutput = z.infer<typeof InputFilterOutput>;
