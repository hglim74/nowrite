import 'server-only';

// 출력 스키마 진입점(10 1.1·1.2). 프롬프트 코드 → 스키마 표와 스키마 이름 → 스키마 표를 내보낸다.
// P-CR-WS(copyright.web_search)는 도구 결과라 스키마가 없어 빠진다.
import type { z } from 'zod';

import { DOCUMENT_TYPES } from '@/db/schema/enums';

import type { PromptOutputKind } from '../prompts/types';
import type { OutputViolation } from '../structured';
import { ConsistencyOutput, InputFilterOutput } from './check';
import {
  PlotSimilarityOutput,
  ProperNounClassifyOutput,
  ProperNounExtractOutput,
  QuotationTrademarkOutput,
} from './copyright';
import { DocumentTextOutput } from './document';
import { BeatsOutput, BodyTextOutput } from './episode';
import { PlanRevisionOutput } from './plan';
import { EpisodeSummaryOutput, SamePersonOutput } from './summary';

export * from './check';
export * from './common';
export * from './copyright';
export * from './document';
export * from './episode';
export * from './plan';
export * from './summary';

export interface OutputSchemaDef {
  outputKind: PromptOutputKind;
  schema: z.ZodType;
}

// 스키마 이름 → 정의(10장 zod 블록 12종). 텍스트 출력은 마커 파서 결과를 검증한다
export const OUTPUT_SCHEMA_DEFS = {
  DocumentTextOutput: { outputKind: 'text', schema: DocumentTextOutput },
  BeatsOutput: { outputKind: 'json', schema: BeatsOutput },
  BodyTextOutput: { outputKind: 'text', schema: BodyTextOutput },
  ConsistencyOutput: { outputKind: 'json', schema: ConsistencyOutput },
  ProperNounExtractOutput: { outputKind: 'json', schema: ProperNounExtractOutput },
  ProperNounClassifyOutput: { outputKind: 'json', schema: ProperNounClassifyOutput },
  PlotSimilarityOutput: { outputKind: 'json', schema: PlotSimilarityOutput },
  QuotationTrademarkOutput: { outputKind: 'json', schema: QuotationTrademarkOutput },
  InputFilterOutput: { outputKind: 'json', schema: InputFilterOutput },
  EpisodeSummaryOutput: { outputKind: 'json', schema: EpisodeSummaryOutput },
  SamePersonOutput: { outputKind: 'json', schema: SamePersonOutput },
  PlanRevisionOutput: { outputKind: 'json', schema: PlanRevisionOutput },
} as const satisfies Record<string, OutputSchemaDef>;

export type OutputSchemaName = keyof typeof OUTPUT_SCHEMA_DEFS;

export const OUTPUT_SCHEMA_NAMES = Object.keys(OUTPUT_SCHEMA_DEFS) as OutputSchemaName[];

export const JSON_OUTPUT_SCHEMA_NAMES = OUTPUT_SCHEMA_NAMES.filter(
  (name) => OUTPUT_SCHEMA_DEFS[name].outputKind === 'json',
);

// 프롬프트 코드 이름(10 1.2 표) → 출력 스키마 이름. P-DOC-01~06은 document.{docType}으로 펼친다
export const OUTPUT_SCHEMAS: Readonly<Record<string, OutputSchemaName>> = Object.freeze({
  ...Object.fromEntries(
    DOCUMENT_TYPES.map((docType) => [`document.${docType}`, 'DocumentTextOutput'] as const),
  ),
  'document.revise': 'DocumentTextOutput',
  'document.rebuild_arc': 'DocumentTextOutput',
  'document.rebuild_outline': 'DocumentTextOutput',
  'episode.beats': 'BeatsOutput',
  'episode.body': 'BodyTextOutput',
  'episode.length': 'BodyTextOutput',
  'plan.revision': 'PlanRevisionOutput',
  'copyright.proper_noun_extract': 'ProperNounExtractOutput',
  'copyright.proper_noun_classify': 'ProperNounClassifyOutput',
  'copyright.plot_similarity': 'PlotSimilarityOutput',
  'copyright.quotation_trademark': 'QuotationTrademarkOutput',
  'check.consistency': 'ConsistencyOutput',
  'check.input_filter': 'InputFilterOutput',
  'summary.episode': 'EpisodeSummaryOutput',
  'summary.same_person': 'SamePersonOutput',
} satisfies Record<string, OutputSchemaName>);

// zod 검증 실패 → 재요청 문구용 위반 목록(10 1.5, 09 10.3). path는 `beats.0.title`처럼 점으로 잇고 최상위 위반이면 뺀다.
export function zodIssuesToViolations(issues: readonly z.core.$ZodIssue[]): OutputViolation[] {
  return issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return path === ''
      ? { code: 'schema', message: issue.message }
      : { code: 'schema', path, message: `${path}: ${issue.message}` };
  });
}
