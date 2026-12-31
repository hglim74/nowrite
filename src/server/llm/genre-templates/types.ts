import 'server-only';

// 장르 템플릿 타입(10 8.1). 스키마 이름은 enums의 `GenreTemplate`(id 코드값 타입)과 겹치지 않게 짓는다(D-582).
import { z } from 'zod';

import { DOCUMENT_TYPES, GENRE_TEMPLATES } from '@/db/schema/enums';

export const GenreTemplateSchema = z.object({
  id: z.enum(GENRE_TEMPLATES),
  version: z.string().regex(/^[a-z_]+@\d+$/), // 예 'wuxia@1'
  label: z.string(), // 화면·프롬프트 라벨
  description: z.string().min(40).max(200), // 마법사 카드 2~3문장(03 FR-101)
  cardConventions: z.array(z.string()).length(3), // 카드 대표 관습 3개(03 FR-101)
  requiredSettings: z
    .array(z.object({ docType: z.enum(DOCUMENT_TYPES), section: z.string(), item: z.string() }))
    .min(5),
  conventionGuide: z.object({ use: z.array(z.string()).min(5), avoid: z.array(z.string()).min(5) }), // 관습·클리셰 가이드
  conventionalElements: z
    .array(z.object({ name: z.string(), description: z.string().max(60) }))
    .min(30), // 06 FR-430
  styleDefaults: z.object({
    pov: z.enum(['1인칭 주인공', '1인칭 관찰자', '3인칭 제한', '3인칭 전지']),
    tense: z.enum(['과거', '현재']),
    sentenceLength: z.tuple([z.number().int(), z.number().int()]),
    sentencesPerParagraph: z.tuple([z.number().int(), z.number().int()]),
    dialogueRatio: z.tuple([z.number().int(), z.number().int()]),
  }),
  arcDefaults: z
    .array(z.object({ name: z.string(), percent: z.number().int().min(5), goal: z.string() }))
    .min(3)
    .max(6), // percent 합 100
  documentGuidance: z.record(z.enum(DOCUMENT_TYPES), z.string().max(1500)), // P-DOC 작업 지시 끝에 붙음
  episodeGuidance: z.string().max(800), // P-BEAT·P-BODY 작업 지시 끝에 붙음
});

export type GenreTemplateDef = Readonly<z.infer<typeof GenreTemplateSchema>>;

// 템플릿 객체는 모듈 사이에서 공유하므로 중첩 배열·객체까지 얼린다.
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}
