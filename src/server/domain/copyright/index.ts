import 'server-only';

// copyright 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export { CheckIncompleteError } from './errors';
export {
  applicabilityOf,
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
  findChainHead,
  findCopyrightReport,
  insertCopyrightReport,
  type CopyrightFindingRow,
  type CopyrightReportRow,
  type StoredReport,
} from './report-repository';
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
export { aggregateVerdict, itemVerdict, VERDICT_RANK, type ItemResult } from './verdict';
