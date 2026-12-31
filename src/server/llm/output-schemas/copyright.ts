import 'server-only';

// 저작권 심사 출력 스키마(10 5.2.1·5.2.3·5.2.4·5.2.5). P-CR-WS(5.2.2)는 도구 결과라 스키마가 없다.
import { z } from 'zod';

import { Notes, Quote, Reason } from './common';

export const ProperNounKind = z.enum(['title', 'person', 'place', 'ability', 'organization']);
export const ProperNounExtractOutput = z.strictObject({
  candidates: z
    .array(z.strictObject({ name: z.string().min(2).max(40), kind: ProperNounKind, quote: Quote }))
    .max(30),
  notes: Notes,
});
export type ProperNounExtractOutput = z.infer<typeof ProperNounExtractOutput>;

export const ProperNounClassifyOutput = z.strictObject({
  results: z.array(
    z.strictObject({
      candidateId: z.string().regex(/^N\d{2}$/),
      matchType: z.enum(['exact', 'partial', 'none']),
      sourceKind: z.enum([
        'work_title',
        'character',
        'place',
        'ability',
        'organization',
        'brand',
        'other',
      ]),
      distinctiveness: z.enum(['high', 'medium', 'low']),
      sources: z
        .array(
          z.strictObject({
            url: z.string().min(1).max(2000),
            work: z.string().max(200).nullable(),
            medium: z
              .enum([
                'novel',
                'web_novel',
                'webtoon',
                'comic',
                'film',
                'drama',
                'game',
                'animation',
                'brand',
                'other',
              ])
              .nullable(),
            description: z.string().max(300),
          }),
        )
        .max(5),
    }),
  ),
  notes: Notes,
});
export type ProperNounClassifyOutput = z.infer<typeof ProperNounClassifyOutput>;

export const PlotSimilarityOutput = z.strictObject({
  matches: z
    .array(
      z.strictObject({
        category: z.enum(['world_rule', 'cast_setup', 'plot_sequence', 'unique_device']),
        isConventional: z.boolean(),
        targetQuote: Quote,
        sourceType: z.enum(['llm_knowledge', 'self_corpus']),
        sourceWork: z
          .strictObject({
            title: z.string().min(1).max(200),
            creator: z.string().max(100).nullable(),
            platform: z.string().max(100).nullable(),
            year: z.number().int().min(1000).max(2100).nullable(),
          })
          .nullable(),
        selfCandidateId: z
          .string()
          .regex(/^S[1-5]$/)
          .nullable(),
        sourceElement: Reason, // 기존 작품의 해당 요소 설명 ≤300자
        reason: Reason,
      }),
    )
    .max(40),
  notes: Notes,
});
export type PlotSimilarityOutput = z.infer<typeof PlotSimilarityOutput>;

export const QuotationTrademarkOutput = z.strictObject({
  quotations: z
    .array(
      z.strictObject({
        kind: z.enum(['lyrics', 'poem', 'dialogue', 'prose']),
        quote: Quote,
        sourceWork: z.string().max(200).nullable(),
        creator: z.string().max(100).nullable(),
        verbatim: z.boolean(),
        lineCount: z.number().int().min(0).max(200),
        creatorDeathYear: z.number().int().min(0).max(2100).nullable(),
        reason: Reason,
      }),
    )
    .max(40),
  entities: z
    .array(
      z.strictObject({
        entityType: z.enum(['real_person', 'trademark']),
        name: z.string().min(1).max(100),
        quote: Quote,
        usage: z.enum([
          'character',
          'mention',
          'negative',
          'in_world_name',
          'product_defect',
          'background',
        ]),
        livingStatus: z.enum(['living', 'deceased', 'unknown']).nullable(),
        deathYear: z.number().int().min(0).max(2100).nullable(),
        reason: Reason,
      }),
    )
    .max(40),
  notes: Notes,
});
export type QuotationTrademarkOutput = z.infer<typeof QuotationTrademarkOutput>;
