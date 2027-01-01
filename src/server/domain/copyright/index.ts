import 'server-only';

// copyright 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export { CheckIncompleteError } from './errors';
export { createFakeCopyrightItems, FakeCopyrightItem } from './fake-items';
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
  findBlockedContentHashes,
  findChainHead,
  findCopyrightReport,
  findLatestReportForVersion,
  insertCopyrightReport,
  type CopyrightFindingRow,
  type CopyrightReportRow,
  type StoredReport,
} from './report-repository';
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
  SubjectKind,
} from './types';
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
