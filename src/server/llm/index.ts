import 'server-only';

// LLM 계층의 공개 진입점(09 12.1). 모듈 import만으로는 SDK 인스턴스를 만들지 않는다(D-302 관례).
import type { Env } from '@/server/config/env';
import { logger as appLogger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';

import { type AnthropicSdk, AnthropicLlmClient, createAnthropicSdk } from './anthropic-client';
import type { LlmClient } from './client';
import { FakeLlmClient, type FakeLlmClientOptions } from './fake-client';
import { parseEffortOverrides, routingTable } from './models';

export type LlmClientEnv = Pick<
  Env,
  | 'LLM_PROVIDER'
  | 'LLM_MODEL_GENERATION'
  | 'LLM_MODEL_REVIEW'
  | 'LLM_MODEL_LIGHT'
  | 'LLM_EFFORT_OVERRIDES'
  | 'LLM_GENERATION_CACHE_TTL'
  | 'LLM_REFUSAL_FALLBACK'
  | 'ANTHROPIC_API_KEY'
>;

export interface StartupLogger {
  info(obj: object, msg?: string): void;
}

export interface CreateLlmClientOptions {
  env: LlmClientEnv;
  clock?: Clock;
  logger?: StartupLogger;
  // anthropic 공급자용 SDK 주입(테스트). 없으면 env의 키로 만든다
  sdk?: AnthropicSdk;
  // fake 공급자용 픽스처 옵션(env·clock은 위 값을 쓴다)
  fake?: Omit<FakeLlmClientOptions, 'env' | 'clock'>;
}

// LLM_PROVIDER에 따라 클라이언트를 만든다. 재시도(withRetry)는 작업마다 마감·로거가 달라 호출부가 감싼다.
// 오버라이드 키를 검사하고(모르는 키면 throw, 09 8.2) 라우팅 표를 info로 1회 남긴다.
export function createLlmClient(options: CreateLlmClientOptions): LlmClient {
  const { env, clock } = options;
  parseEffortOverrides(env.LLM_EFFORT_OVERRIDES);

  const client: LlmClient =
    env.LLM_PROVIDER === 'anthropic'
      ? new AnthropicLlmClient({ sdk: options.sdk ?? createAnthropicSdk(env), env, clock })
      : new FakeLlmClient({ ...options.fake, env, clock });

  (options.logger ?? appLogger).info(
    { event: 'llm.routing_table', provider: env.LLM_PROVIDER, routes: routingTable(env) },
    'LLM 모델 라우팅 표',
  );
  return client;
}

export type * from './client';
export { GENERATION_TASKS, isGenerationTask, LLM_TASKS } from './client';
export { type ModelFamily, resolveRoute, type ResolvedRoute, routingTable } from './models';
export { type RetryDeps, withRetry } from './retry';
export {
  generateValidated,
  type GenerateValidatedOptions,
  type OutputParser,
  type OutputViolation,
  type ValidatedResult,
} from './structured';
export { UsageAccumulator, type UsageAccumulatorOptions } from './usage';
export { buildDocBundle, buildSystemA } from './caching';
export { FakeFixtureMissingError, FakeLlmClient, type FakeStep } from './fake-client';
export {
  COPYRIGHT_RULES_KO,
  DOCUMENT_LABELS,
  DOCUMENT_MAX_CHARS,
  DocumentInstructionVars,
  getPromptTemplate,
  header,
  INPUT_FILTER_FIELDS,
  INPUT_FILTER_PROMPT,
  InputFilterPromptVars,
  renderInputFilterInstruction,
  LIGHT_RULES_KO,
  OUTLINE_ITEM_MAX_CHARS,
  OUTLINE_PREV_ITEMS,
  OUTLINE_PREV_MAX_CHARS,
  OutlineInstructionVars,
  PLOT_SIMILARITY_PROMPT,
  PlotSimilarityPromptVars,
  QUOTATION_TRADEMARK_PROMPT,
  QuotationTrademarkPromptVars,
  PROMPT_REGISTRY,
  PROJECT_SETTINGS_VARIANTS,
  type ProjectSettingsVariant,
  ProjectSettingsVars,
  PROMPT_VERSION,
  PROPER_NOUN_CLASSIFY_PROMPT,
  PROPER_NOUN_EXTRACT_PROMPT,
  ProperNounClassifyPromptVars,
  ProperNounExtractPromptVars,
  renderPlotSimilarityInstruction,
  renderQuotationTrademarkInstruction,
  renderProperNounClassifyInstruction,
  renderProperNounExtractInstruction,
  renderWebSearchInstruction,
  WEB_SEARCH_PROMPT,
  WebSearchPromptVars,
  type PromptOutputKind,
  type PromptTemplate,
  PromptTemplateError,
  renderAdditionalInstruction,
  renderDocumentInstruction,
  renderOutlineInstruction,
  renderOutlineReviseBlock,
  renderAvoidBlock,
  renderProjectSettings,
  renderReviseBlock,
  renderTemplate,
  REVIEW_RULES_KO,
  sanitizeUserText,
  type SingleCallDocumentType,
  wrapUserInstruction,
  WRITER_ROLE_KO,
} from './prompts';
export {
  type ArcRange,
  arcDefaultsFor,
  GENRE_TEMPLATE_DEFS,
  type GenreTemplateDef,
  GenreTemplateSchema,
  getGenreTemplate,
  renderGenreDocumentGuidance,
  renderGenreEpisodeGuidance,
} from './genre-templates';
export {
  JSON_OUTPUT_SCHEMA_NAMES,
  OUTPUT_SCHEMA_DEFS,
  OUTPUT_SCHEMA_NAMES,
  OUTPUT_SCHEMAS,
  type OutputSchemaDef,
  type OutputSchemaName,
} from './output-schemas';
export {
  type BeatSection,
  type ParsedTextOutput,
  splitBeatSections,
  splitNotes,
  type SplitBeatSectionsResult,
  type SplitNotesResult,
  toBodyTextOutput,
  toDocumentTextOutput,
} from './parse/markers';
