import 'server-only';

// approval 도메인 공개 API(01 3.2·3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export {
  evaluateApprovalGate,
  MAX_APPROVAL_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  normalizeApprovalReason,
  reasonTooLong,
  type ApprovalGateFailure,
} from './gate';
export {
  listDocumentApprovalRows,
  recordDocumentApproval,
  type ApprovalRow,
  type ApprovalsCursor,
  type DocumentApprovalInput,
  type DocumentApprovalItem,
} from './repository';
