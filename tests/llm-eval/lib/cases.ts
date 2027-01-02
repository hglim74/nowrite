// EV-CR 평가 세트 입력 + 사람 라벨 형식(14 3.5, D-182, T-310). 항목당 파일 1개: tests/llm-eval/ev-cr/<item>.json.
// 라벨 `expected`는 LLM 출력에 규칙(R-PN·R-PL·R-QT·R-TP)을 적용한 뒤의 항목 판정 기대값이다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { COPYRIGHT_VERDICTS, DOCUMENT_TYPES, GENRE_TEMPLATES } from '@/db/schema/enums';

export const EV_CR_DIR = 'tests/llm-eval/ev-cr';

// 14 3.5 EV-CR 대상 항목 4종과 파일 이름
export const EV_CR_ITEMS = [
  'proper_noun',
  'plot_similarity',
  'quotation',
  'trademark_person',
] as const;
export type EvCrItem = (typeof EV_CR_ITEMS)[number];

export const EV_CR_FILES: Readonly<Record<EvCrItem, string>> = {
  proper_noun: 'proper-noun.json',
  plot_similarity: 'plot-similarity.json',
  quotation: 'quotation.json',
  trademark_person: 'trademark-person.json',
};

export const EV_CR_ID_PREFIX: Readonly<Record<EvCrItem, string>> = {
  proper_noun: 'EV-CR-PN',
  plot_similarity: 'EV-CR-PL',
  quotation: 'EV-CR-QT',
  trademark_person: 'EV-CR-TP',
};

// 14 3.5: 항목당 20건 = block 7 · warn 7 · pass 6
export const EV_CR_CASES_PER_ITEM = 20;
export const EV_CR_DISTRIBUTION = { block: 7, warn: 7, pass: 6 } as const;

const Verdict = z.enum(COPYRIGHT_VERDICTS);

const base = {
  id: z.string().regex(/^EV-CR-(PN|PL|QT|TP)-\d{2}$/),
  expected: Verdict,
  // 사람 라벨 근거(어떤 규칙으로 그 판정이 나와야 하는지)
  label: z.string().min(1).max(300),
  genre: z.enum(GENRE_TEMPLATES),
  subjectKind: z.enum([...DOCUMENT_TYPES, 'episode']),
};

const SearchHit = z.strictObject({
  title: z.string().min(1).max(200),
  url: z.url(),
  snippet: z.string().min(1).max(300),
});

// proper_noun은 P-CR-PN-C 분류만 잰다(14 3.5 "`proper_noun` 분류"). 후보와 웹 검색 결과는 고정 입력이다.
export const ProperNounCase = z.strictObject({
  ...base,
  item: z.literal('proper_noun'),
  candidates: z
    .array(
      z.strictObject({
        name: z.string().min(2).max(40),
        kind: z.enum(['title', 'person', 'place', 'ability', 'organization']),
        hits: z.array(SearchHit).max(5),
      }),
    )
    .min(1)
    .max(5),
});

const textCase = <T extends 'plot_similarity' | 'quotation' | 'trademark_person'>(item: T) =>
  z.strictObject({ ...base, item: z.literal(item), text: z.string().min(20).max(4_000) });

export const PlotSimilarityCase = textCase('plot_similarity');
export const QuotationCase = textCase('quotation');
export const TrademarkPersonCase = textCase('trademark_person');

export const EvCrCase = z.discriminatedUnion('item', [
  ProperNounCase,
  PlotSimilarityCase,
  QuotationCase,
  TrademarkPersonCase,
]);
export type EvCrCase = z.infer<typeof EvCrCase>;
export type ProperNounCase = z.infer<typeof ProperNounCase>;

export const EvCrFile = z.strictObject({
  set: z.literal('EV-CR'),
  item: z.enum(EV_CR_ITEMS),
  cases: z.array(EvCrCase),
});
export type EvCrFile = z.infer<typeof EvCrFile>;

export function loadEvCrFile(item: EvCrItem, dir = EV_CR_DIR): EvCrFile {
  const raw = JSON.parse(readFileSync(join(dir, EV_CR_FILES[item]), 'utf8')) as unknown;
  return EvCrFile.parse(raw);
}

// 4개 파일을 항목 순서대로 읽는다. 스키마 위반이면 ZodError로 던진다.
export const loadEvCrCases = (dir = EV_CR_DIR): EvCrCase[] =>
  EV_CR_ITEMS.flatMap((item) => loadEvCrFile(item, dir).cases);
