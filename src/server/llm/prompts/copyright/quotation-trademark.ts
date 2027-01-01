import 'server-only';

// 인용·상표·실존 인물 공동 심사 프롬프트 P-CR-QT(10 5.2.5, 06 FR-450·451). system은 블록 A_review.
// 판정(R-QT-1~6·R-TP-1~8)과 정규화 길이는 서버 코드가 정하고, 모델은 분류 값만 낸다.
import { z } from 'zod';

import { QuotationTrademarkOutput } from '../../output-schemas/copyright';
import { header, renderTemplate, sanitizeUserText } from '../render';
import type { PromptTemplate } from '../types';

export const QuotationTrademarkPromptVars = z.strictObject({
  subjectKind: z.string().min(1),
  versionNo: z.int().min(1),
  chunkIndex: z.int().min(1),
  chunkCount: z.int().min(1),
  text: z.string(),
});
export type QuotationTrademarkPromptVars = z.infer<typeof QuotationTrademarkPromptVars>;

const QUOTATION_TRADEMARK_TPL = `[작업] 검사 대상 텍스트에서 ① 기존 저작물의 인용과 ② 실존 인물·실제 상표의 등장을 모두 찾아 JSON으로 출력한다.
[① quotations]
- kind: lyrics(노래 가사) | poem(시) | dialogue(영화·드라마·애니·게임·소설의 대사) | prose(산문 문장)
- quote: 인용된 부분을 대상 텍스트에서 그대로 복사
- verbatim: 원문 그대로이거나 조사·어미만 다르면 true, 의역·암시·제목만 언급이면 false
- lineCount: 가사·시가 차지하는 행 수(가사·시가 아니면 0)
- sourceWork, creator(작사가·시인·작가), creatorDeathYear(알면 정수, 모르면 null)
[② entities]
- entityType: real_person | trademark
- usage: character(작품 속 인물로 행동·대사가 있음) | mention(이름만 지나가며 언급) | negative(범죄·성적·비하·질병 등 명예를 떨어뜨리는 맥락) | in_world_name(가상 조직·제품·인물의 이름으로 씀) | product_defect(실제 상품·회사를 결함·사고·범죄와 연결) | background(일상 배경의 일반 상품 언급)
- livingStatus(실존 인물만: living | deceased | unknown, 상표는 null), deathYear(알면 정수)
작품 속에서 새로 지은 가상 인물·가상 브랜드는 내지 않는다.
{{targetHeader}}
{{text}}`;

export const renderQuotationTrademarkInstruction = (vars: QuotationTrademarkPromptVars): string =>
  renderTemplate(QUOTATION_TRADEMARK_TPL, {
    targetHeader: header(
      '검사 대상',
      `${vars.subjectKind}@v${String(vars.versionNo)} · 묶음 ${String(vars.chunkIndex)}/${String(vars.chunkCount)}`,
    ),
    text: sanitizeUserText(vars.text),
  });

export const QUOTATION_TRADEMARK_PROMPT: PromptTemplate<
  QuotationTrademarkPromptVars,
  QuotationTrademarkOutput
> = {
  id: 'P-CR-QT',
  code: 'copyright.quotation_trademark',
  task: 'copyright_review',
  outputKind: 'json',
  schema: QuotationTrademarkOutput,
  varsSchema: QuotationTrademarkPromptVars,
  render: renderQuotationTrademarkInstruction,
};
