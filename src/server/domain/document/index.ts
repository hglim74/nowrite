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
  selectEpisodesToReset,
  transitiveDependents,
  unapprovedDependencies,
  type DocumentGraph,
  type DocumentStatusMap,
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
export { getDocumentDiffContext, type DocumentDiffContext } from './diff-context';
export {
  buildDocumentCheckTarget,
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
