import 'server-only';

// 승인 게이트(02 1.4 G-REPORT·G-REASON, 6.1·6.4, D-37). 문서 승인(TD-11)과 회차 확정(TE-17)이 함께 쓰는 순수 함수다.
// DB 트리거 approvals_gate_check(07 9.4)가 같은 규칙을 한 번 더 강제한다(D-95).
import type { CopyrightVerdict } from '@/db/schema/enums';
import type { ErrorCode } from '@/server/errors';

// 사유 최대 길이(02 6.4)와 warn 판정 승인 사유의 trim 후 최소 길이(G-REASON, D-37).
export const MAX_APPROVAL_REASON_CHARS = 2_000;
export const MIN_WARN_REASON_CHARS = 10;

export interface ApprovalGateFailure {
  code: ErrorCode;
  details?: Record<string, unknown>;
}

// 글자 수는 코드 포인트다(DB char_length와 같음).
const lengthOf = (value: string) => Array.from(value).length;

// 저장 값: trim 후 빈 문자열이면 null(07 5.17 reason).
export const normalizeApprovalReason = (reason: string | null | undefined): string | null => {
  const trimmed = reason?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

// 400 VALIDATION_ERROR details는 HTTP 계층과 같은 `{ fields }` 형태(08 1.5).
export const reasonTooLong = (): ApprovalGateFailure => ({
  code: 'VALIDATION_ERROR',
  details: {
    fields: [
      {
        field: 'reason',
        code: 'too_big',
        message: `${String(MAX_APPROVAL_REASON_CHARS)}자를 넘을 수 없습니다.`,
      },
    ],
  },
});

// G-REPORT → G-REASON. 통과하면 null. `latestReport`는 현재 버전 대상 최신 보고서다.
// 보고서가 없을 때 "pass로 본다" 분기를 두지 않는다(R-EX-CR-2).
export const evaluateApprovalGate = (
  latestReport: { verdict: CopyrightVerdict } | null,
  reason: string | null | undefined,
): ApprovalGateFailure | null => {
  if (latestReport === null) return { code: 'COPYRIGHT_REPORT_MISSING' };
  if (latestReport.verdict === 'block') return { code: 'COPYRIGHT_BLOCKED' };
  const actualLength = lengthOf(reason?.trim() ?? '');
  if (latestReport.verdict === 'warn' && actualLength < MIN_WARN_REASON_CHARS) {
    return {
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: MIN_WARN_REASON_CHARS, actualLength },
    };
  }
  if (reason != null && lengthOf(reason) > MAX_APPROVAL_REASON_CHARS) return reasonTooLong();
  return null;
};
