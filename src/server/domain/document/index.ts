import 'server-only';

// document 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export {
  assertDocumentGraph,
  canReconfirm,
  computeSettingsChangeTargets,
  computeStaleTargets,
  currentBasis,
  DependencyCycleError,
  DIRECT_DEPENDENCIES,
  DOCUMENT_TOPOLOGICAL_ORDER,
  EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE,
  isBasisCurrent,
  outdatedBasis,
  selectEpisodesToReset,
  transitiveDependents,
  unapprovedDependencies,
  type DocumentGraph,
  type DocumentStatusMap,
  type OutdatedBasisEntry,
  type StaleTarget,
} from './dependencies';
export { applyProjectSettingsChanged } from './settings-change';
export {
  initialDocumentStates,
  MAX_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  transitionDocument,
  type DocumentEffect,
  type DocumentEvent,
  type DocumentEventType,
  type DocumentGuardContext,
  type DocumentStateSnapshot,
  type DocumentTransition,
  type DocumentTransitionResult,
  type GuardFailure,
} from './state-machine';
export {
  evaluateWritingGate,
  type WritingGate,
  type WritingGateBlockingDocument,
  type WritingGateDocumentInput,
} from './writing-gate';
export {
  buildDocumentBoard,
  getDocumentBoard,
  nextActionOf,
  type BoardProject,
  type DerivedVerdict,
  type DocumentBoard,
  type DocumentNextAction,
  type DocumentSummary,
  type StaleInfo,
} from './board';
export {
  analyzeDocument,
  parseDocument,
  validateDocumentStructure,
  type DocumentParsed,
  type StructureCheckProject,
} from './structure';
export {
  createDocumentVersionService,
  decodeVersionsCursor,
  documentContentHash,
  encodeVersionsCursor,
  getDocumentVersion,
  getDocumentVersionService,
  listDocumentVersions,
  loadDocumentSummary,
  revertDocument,
  saveDocumentContent,
  type DocumentVersionItem,
  type DocumentVersionList,
  type DocumentVersionService,
  type DocumentVersionServiceDeps,
  type DocumentVersionView,
  type LoadDocumentSummary,
  type SavedDocumentVersion,
} from './version-service';
export {
  createDocumentGenerationService,
  getDocumentGenerationService,
  requestDocumentGeneration,
  type DocumentGenerationService,
  type DocumentGenerationServiceDeps,
  type RequestedDocumentGeneration,
} from './generation-service';
export { getDocumentDiffContext, type DocumentDiffContext } from './diff-context';
export {
  checkOutlinePart,
  foreshadowingRowsFor,
  lastOutlineItems,
  mergeOutlineParts,
  OUTLINE_SECTION_TITLE,
  OUTLINE_SPLIT_MAX_EPISODES,
  outlineArcPlanOf,
  outlineItemsInRange,
  planOutlineSplits,
  type EpisodeRange,
  type OutlineArcPlan,
} from './outline-split';
export {
  loadDocumentGenerationSource,
  onDocumentGenerationFailed,
  saveDocumentGenerationResult,
  type DocumentGenerationPayload,
  type DocumentGenerationSaveResult,
  type DocumentGenerationSource,
  type GenerationRecovered,
  type GenerationResultInput,
  type GenerationSourceVersion,
} from './generation';
export {
  buildDocumentCheckTarget,
  type CheckSearchSettings,
  COPYRIGHT_SELF_SIMILARITY_MIN,
  COPYRIGHT_SPLIT_CHARS,
  createDocumentCheckService,
  getDocumentCheckService,
  onDocumentCheckFailed,
  reconfirmDocument,
  saveDocumentCheckResult,
  submitDocument,
  type CopyrightCheckPayload,
  type DocumentCheckEntityUpdate,
  type DocumentCheckSaveResult,
  type DocumentCheckService,
  type DocumentCheckServiceDeps,
  type SubmittedDocumentCheck,
} from './copyright-check';
export {
  loadProperNounDictionary,
  PROPER_NOUN_DICTIONARY_MAX_CHARS,
  properNounSeedsOf,
} from './proper-noun-seeds';
export {
  approveDocument,
  createDocumentApprovalService,
  decodeApprovalsCursor,
  encodeApprovalsCursor,
  getDocumentApprovalService,
  listDocumentApprovals,
  loadApprovalImpact,
  requestDocumentChanges,
  type ApprovalView,
  type ApprovedDocument,
  type DocumentApprovalList,
  type DocumentApprovalService,
  type DocumentApprovalServiceDeps,
  type DocumentChangesRequested,
} from './approval-service';
export { computeApprovalImpact, type ApprovalImpact } from './approval-impact';
export {
  DICTIONARY_SOURCE_TYPES,
  extractDictionaryEntries,
  isDictionarySource,
  normalizeDictionaryKey,
  type DictionarySourceType,
  type ExtractedDictionaryEntry,
} from './dictionary';
export {
  decodeDictionaryCursor,
  dictionaryMatchRank,
  encodeDictionaryCursor,
  replaceDictionaryEntries,
  searchDictionary,
  searchProjectDictionary,
  type DictionaryItem,
  type DictionaryMatchRank,
  type DictionarySearchResult,
} from './dictionary-service';
export {
  isApprovedDocumentVersion,
  loadDocumentIndexSource,
  loadDocumentTextSource,
  lockIndexSource,
  replaceDocumentChunks,
  type DocumentIndexRef,
  type DocumentIndexSource,
  type DocumentTextSource,
  type EmbeddedChunk,
  type ReplaceDocumentChunksResult,
} from './embedding-index';
export {
  APPROVE_DISABLED_MESSAGES,
  computeDocumentActions,
  DOCUMENT_ACTIONS,
  type DisabledReason,
  type DocumentAction,
  type DocumentActions,
  type DocumentActionsInput,
} from './editor-actions';
export {
  getDocumentEditor,
  loadDocumentEditor,
  loadReportSummary,
  type DocumentEditorData,
  type EditorProject,
  type ReportSummary,
} from './editor';
