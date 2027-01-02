import 'server-only';

// copyright 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export { CheckIncompleteError } from './errors';
export {
  applicabilityOf,
  COPYRIGHT_ITEM_LABELS,
  createCopyrightItemRegistry,
  isItemApplicable,
  type CopyrightItemRegistry,
} from './registry';
export {
  buildReport,
  computeReportHash,
  EXTERNAL_PLAGIARISM_NOT_CHECKED,
  truncateExcerpt,
  type BuildReportInput,
  type FindingValues,
  type ReportDraft,
  type ReportValues,
} from './report';
export {
  AVOID_BLOCK_MAX_FINDINGS,
  type AvoidBlockFinding,
  type AvoidBlockSource,
  findAvoidBlockSource,
  findBlockedContentHashes,
  findBlockedReportIdForHash,
  findChainHead,
  findCopyrightReport,
  findLatestReportForVersion,
  insertCopyrightReport,
  type CopyrightFindingRow,
  type CopyrightReportRow,
  type StoredReport,
} from './report-repository';
export {
  getCopyrightReportDetail,
  listCopyrightReportRows,
  listCopyrightReports,
  loadCopyrightReportDetail,
  type CopyrightFindingView,
  type CopyrightReportDetail,
  type CopyrightReportList,
  type CopyrightReportListItem,
  type CopyrightReportView,
  type ReportApproval,
  type ReportTargetRef,
} from './report-query';
export {
  failureCauseOf,
  runCopyrightItems,
  type CheckStage,
  type CheckStageProgress,
  type RunCopyrightItemsOptions,
} from './run-check';
export type {
  CopyrightCheckItem,
  CopyrightTarget,
  FindingDraft,
  ItemOutcome,
  ItemRunContext,
  ItemRunOutput,
  ProjectInputField,
  ProperNounCandidate,
  ProperNounDictionaryEntry,
  ProperNounKind,
  SubjectKind,
} from './types';
export {
  extractedCandidates,
  firstSpanOf,
  normalizeProperNoun,
  planProperNounSearch,
  PROPER_NOUN_EXTRACT_MAX,
  PROPER_NOUN_KIND_PRIORITY,
  properNounQuery,
  sortCandidates,
  toCandidates,
  type RawProperNoun,
  type SearchPlan,
} from './proper-noun/candidates';
export {
  buildProperNounOutcome,
  judgeCandidate,
  SNIPPET_MAX,
  verifySources,
  type CandidateJudgement,
  type CheckedName,
  type ClassifiedSource,
  type Distinctiveness,
  type JudgedProperNoun,
  type MatchType,
  type NotSearchedName,
  type ProperNounClassification,
  type ProperNounOutcome,
  type ProperNounRule,
  type SourceKind,
  type VerifiedSource,
} from './proper-noun/judge';
export {
  findCachedSearches,
  saveSearchCache,
  searchCacheKeyOf,
  type SaveSearchCacheInput,
  type SearchCacheKey,
} from './proper-noun/cache-repository';
export { splitForLlm } from './chunk';
export {
  buildPlotSimilarityOutcome,
  judgeWork,
  mergePlotMatches,
  PLOT_CATEGORIES,
  PLOT_CATEGORY_LABELS,
  plotSimilaritySummary,
  workKeyOf,
  type BuildPlotOutcomeOptions,
  type PlotCategory,
  type PlotMatch,
  type PlotRule,
  type PlotSimilarityOutcome,
  type PlotSourceWork,
  type PlotWork,
  type SelfCorpusRef,
  type WorkJudgement,
} from './plot-similarity/judge';
export {
  buildEntityOutcome,
  buildQuotationOutcome,
  entitySummary,
  HISTORICAL_PERSON_YEARS,
  isHistoricalPerson,
  judgeEntity,
  judgeQuotation,
  kstYearOf,
  mergeEntities,
  mergeQuotations,
  normalizedQuoteLength,
  QUOTE_PROTECTION_YEARS,
  quotationSummary,
  VERSE_BLOCK_CHARS,
  type BuildQuoteOutcomeOptions,
  type Entity,
  type EntityJudgement,
  type EntityRule,
  type EntityType,
  type EntityUsage,
  type ItemOutcomeOf,
  type LivingStatus,
  type Quotation,
  type QuotationJudgement,
  type QuotationKind,
  type QuotationRule,
  type QuoteThresholds,
} from './quotation-trademark/judge';
export {
  findSelfCorpusCandidates,
  SELF_CORPUS_MAX_CANDIDATES,
  selfCorpusLabel,
  type FindSelfCorpusInput,
  type SelfCorpusCandidate,
} from './plot-similarity/self-corpus-repository';
export { NORMALIZER_VERSION, normalizeForSimilarity, type NormalizedText } from './normalize';
export {
  buildTextShingles,
  replaceTextIndex,
  type ReplaceTextIndexInput,
} from './text-index-repository';
export {
  computeShingles,
  computeTextSimilarity,
  isComparableSource,
  judgeTextMatch,
  SHINGLE_CHARS,
  type CorpusSourceText,
  type JudgedTextMatch,
  type Shingle,
  type ShingleHit,
  type TextCorpus,
  type TextSimilarityInput,
  type TextSimilarityResult,
  type TextThresholds,
} from './text-similarity';
export {
  createSqlTextCorpus,
  findPendingTextIndexSourceIds,
  loadCorpusSnapshot,
} from './text-corpus-repository';
export {
  createTextSimilarityItem,
  h2SectionAt,
  TEXT_INDEX_POLL_MS,
  TEXT_INDEX_WAIT_MS,
  toTextFinding,
  type TextSimilarityExtra,
  type TextSimilarityItemDeps,
} from './text-similarity-item';
export {
  createCopyrightSettingsService,
  getCopyrightSettingsService,
  type CopyrightSettingsHistoryEntry,
  type CopyrightSettingsService,
  type CopyrightSettingsServiceDeps,
  type CopyrightSettingsView,
  type UpdatedCopyrightSettings,
} from './settings';
export { aggregateVerdict, itemVerdict, VERDICT_RANK, type ItemResult } from './verdict';
export { createInputFilterItem } from './input-filter/item';
export {
  detectL1,
  L1_MAX_FINDINGS,
  L1_MAX_HINTS,
  L1_TARGET_MAX_CHARS,
  type L1Finding,
  type L1PatternHint,
  type L1PatternId,
  type L1Result,
} from './input-filter/l1';
export {
  buildLexiconIndex,
  getLexiconIndex,
  lexiconViolations,
  normalizeLexiconText,
  type LexiconIndex,
  type LexiconTerm,
} from './input-filter/lexicon';
export { Lexicon, LEXICON_MIN_ENTRIES, LexiconEntry } from './input-filter/lexicon.schema';
export { previewInputFilter } from './input-filter/preview';
export { previewProjectInputFilter } from './input-filter/preview-service';
export { buildProjectInputTarget, projectInputOutcomes } from './input-filter/project-input';
export {
  findProjectInputFindings,
  loadProjectInputsByRev,
  loadProjectInputSource,
  type ProjectInputSource,
} from './input-filter/repository';
export {
  buildInputFilterResult,
  detectL1Inputs,
  inputFilterSummary,
  l2Findings,
  mergeFindings,
  nonEmptyInputs,
  PROJECT_INPUT_FIELDS,
  projectInputFields,
  toInputFilterDraft,
  type BuildInputFilterResultInput,
  type FieldHint,
  type InputFilterInput,
  type L2FindingItem,
} from './input-filter/result';
