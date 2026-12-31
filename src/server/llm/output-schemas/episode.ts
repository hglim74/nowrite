import 'server-only';

// 회차 출력 스키마(10 4.1 비트 JSON, 4.2 본문 텍스트).
import { z } from 'zod';

import { Notes } from './common';

// 04 FR-210, D-60과 같은 필드·범위. index는 서버가 1..k로 부여
const ForeshadowId = z.string().regex(/^F-\d{3,}$/);
export const BeatOut = z.strictObject({
  title: z.string().max(40),
  purpose: z.string().min(1).max(200),
  characters: z.array(z.string().min(1).max(30)).min(1).max(10),
  summary: z.string().min(1).max(500),
  location: z.string().max(50),
  timeHint: z.string().max(50),
  targetChars: z.number().int().min(300).max(10_000),
  foreshadowing: z.strictObject({
    plant: z.array(ForeshadowId).max(10),
    resolve: z.array(ForeshadowId).max(10),
  }),
});
export const BeatsOutput = z.strictObject({ beats: z.array(BeatOut).min(3).max(6), notes: Notes });
export type BeatsOutput = z.infer<typeof BeatsOutput>;

// parse/markers.ts 결과(본문 생성·분량 재조정 공통)
export const BodyTextOutput = z.strictObject({
  segments: z
    .array(z.strictObject({ beatIndex: z.number().int().min(1), text: z.string().min(1) }))
    .min(1)
    .max(10),
  notes: z.array(z.string().max(150)).max(5),
});
export type BodyTextOutput = z.infer<typeof BodyTextOutput>;
