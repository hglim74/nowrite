import 'server-only';

// 프롬프트 버전과 레지스트리(10 1.1·1.2, 09 9.4). 템플릿·공통 블록·출력 스키마를 바꾸는 커밋은 PROMPT_VERSION을 올린다(10 10.1).
import { INPUT_FILTER_PROMPT } from './check/input-filter';
import { PLOT_SIMILARITY_PROMPT } from './copyright/plot-similarity';
import { PROPER_NOUN_PROMPTS } from './copyright/proper-noun';
import { QUOTATION_TRADEMARK_PROMPT } from './copyright/quotation-trademark';
import { DOCUMENT_PROMPTS, OUTLINE_PROMPT } from './document/templates';
import { PromptTemplateError } from './render';
import type { PromptTemplate } from './types';

// 'YYYYMMDD.n'. 같은 날 두 번째 변경이면 n을 올린다(D-589).
export const PROMPT_VERSION = '20270102.5';

// 코드 이름 → 템플릿. 작업별 템플릿은 그 작업을 맡은 작업이 등록한다(D-586).
export const PROMPT_REGISTRY: ReadonlyMap<string, PromptTemplate> = new Map<string, PromptTemplate>(
  [
    ...DOCUMENT_PROMPTS,
    OUTLINE_PROMPT,
    INPUT_FILTER_PROMPT,
    ...PROPER_NOUN_PROMPTS,
    PLOT_SIMILARITY_PROMPT,
    QUOTATION_TRADEMARK_PROMPT,
  ].map((template) => [template.code, template as PromptTemplate]),
);

// 등록되지 않은 코드면 프로그래머 오류(10 1.2 `INTERNAL`).
export function getPromptTemplate(code: string): PromptTemplate {
  const template = PROMPT_REGISTRY.get(code);
  if (template === undefined) {
    throw new PromptTemplateError(`등록되지 않은 프롬프트 템플릿입니다: ${code}`);
  }
  return template;
}

export {
  header,
  PromptTemplateError,
  renderTemplate,
  sanitizeUserText,
  type TemplateValue,
  type TemplateVars,
  wrapUserInstruction,
} from './render';
export type { PromptOutputKind, PromptTemplate } from './types';
export {
  INPUT_FILTER_FIELDS,
  INPUT_FILTER_PROMPT,
  InputFilterPromptVars,
  renderInputFilterInstruction,
} from './check/input-filter';
export {
  PLOT_SIMILARITY_PROMPT,
  PlotSimilarityPromptVars,
  renderPlotSimilarityInstruction,
} from './copyright/plot-similarity';
export {
  PROPER_NOUN_CLASSIFY_PROMPT,
  PROPER_NOUN_EXTRACT_PROMPT,
  PROPER_NOUN_PROMPTS,
  ProperNounClassifyPromptVars,
  ProperNounExtractPromptVars,
  renderProperNounClassifyInstruction,
  renderProperNounExtractInstruction,
  renderWebSearchInstruction,
  WEB_SEARCH_PROMPT,
  WebSearchPromptVars,
} from './copyright/proper-noun';
export {
  QUOTATION_TRADEMARK_PROMPT,
  QuotationTrademarkPromptVars,
  renderQuotationTrademarkInstruction,
} from './copyright/quotation-trademark';
export {
  DOCUMENT_LABELS,
  DOCUMENT_MAX_CHARS,
  DocumentInstructionVars,
  OUTLINE_ITEM_MAX_CHARS,
  OUTLINE_PREV_ITEMS,
  OUTLINE_PREV_MAX_CHARS,
  OutlineInstructionVars,
  renderAdditionalInstruction,
  renderDocumentInstruction,
  renderOutlineInstruction,
  renderOutlineReviseBlock,
  renderReviseBlock,
  type SingleCallDocumentType,
} from './document/templates';
export { AvoidBlockVars, renderAvoidBlock } from './shared/avoid-block.ko';
export { COPYRIGHT_RULES_KO } from './shared/copyright-rules.ko';
export { LIGHT_RULES_KO } from './shared/light-rules.ko';
export { REVIEW_RULES_KO } from './shared/review-rules.ko';
export { WRITER_ROLE_KO } from './shared/writer-role.ko';
export {
  PROJECT_SETTINGS_VARIANTS,
  ProjectSettingsVars,
  type ProjectSettingsVariant,
  renderProjectSettings,
} from './shared/project-settings';
