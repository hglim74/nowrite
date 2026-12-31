import 'server-only';

// 회차 조정안 출력 스키마(10 7.2). 05 FR-322 PlanRevisionOption에서 id(워커 부여)만 뺀 형식
import { z } from 'zod';

import { Notes } from './common';

const Range = z.strictObject({ from: z.number().int().min(1), to: z.number().int().min(1) });
const Ep = z.number().int().min(1).max(500);
const ForeshadowId = z.string().regex(/^F-\d{3,}$/);
export const PlanOptionOut = z.strictObject({
  title: z.string().min(1).max(40),
  summary: z.string().min(1).max(1000),
  arcs: z
    .array(
      z.strictObject({
        arc: z.number().int().min(1),
        name: z.string().min(1).max(30),
        before: Range.nullable(),
        after: Range.nullable(),
        change: z.enum([
          'unchanged_locked',
          'unchanged',
          'extended',
          'shortened',
          'merged',
          'removed',
          'added',
        ]),
        goal: z.string().max(200).nullable(),
        note: z.string().max(200).nullable(),
      }),
    )
    .min(1),
  removedEvents: z.array(
    z.strictObject({ arc: z.number().int(), text: z.string().min(1).max(200), episode: Ep }),
  ),
  movedEvents: z.array(
    z.strictObject({ text: z.string().min(1).max(200), fromEpisode: Ep, toEpisode: Ep }),
  ),
  addedEvents: z.array(
    z.strictObject({ arc: z.number().int(), text: z.string().min(1).max(200), episode: Ep }),
  ),
  foreshadowingActions: z.array(
    z.strictObject({
      id: ForeshadowId,
      action: z.enum(['reschedule', 'merge', 'drop', 'leave_unresolved']),
      plantEpisode: Ep.nullable(),
      resolveEpisode: Ep.nullable(),
      mergeWith: ForeshadowId.nullable(),
      note: z.string().max(200).nullable(),
    }),
  ),
  addedForeshadowing: z
    .array(
      z.strictObject({ content: z.string().min(1).max(200), plantEpisode: Ep, resolveEpisode: Ep }),
    )
    .max(10),
  endingImpact: z.string().min(1).max(500),
  pros: z.array(z.string().min(1).max(100)).min(1).max(5),
  cons: z.array(z.string().min(1).max(100)).min(1).max(5),
});
export const PlanRevisionOutput = z.strictObject({
  options: z.array(PlanOptionOut).min(1).max(3),
  notes: Notes,
});
export type PlanRevisionOutput = z.infer<typeof PlanRevisionOutput>;
