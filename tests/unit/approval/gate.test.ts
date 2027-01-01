// 승인 게이트(02 1.4 G-REPORT·G-REASON, 6.4, D-37). 문서 승인(TD-11)·회차 확정(TE-17) 공용 순수 함수.
import { describe, expect, it } from 'vitest';

import {
  evaluateApprovalGate,
  MAX_APPROVAL_REASON_CHARS,
  MIN_WARN_REASON_CHARS,
  normalizeApprovalReason,
} from '@/server/domain/approval/gate';

const pass = { verdict: 'pass' as const };
const warn = { verdict: 'warn' as const };
const block = { verdict: 'block' as const };

describe('evaluateApprovalGate(G-REPORT → G-REASON)', () => {
  it('상수: warn 사유 최소 10자, 최대 2,000자(02 6.4)', () => {
    expect(MIN_WARN_REASON_CHARS).toBe(10);
    expect(MAX_APPROVAL_REASON_CHARS).toBe(2_000);
  });

  it('AC-130-6 COPYRIGHT_REPORT_MISSING: 보고서가 없으면 pass로 보지 않고 거절한다', () => {
    expect(evaluateApprovalGate(null, '사유')).toEqual({ code: 'COPYRIGHT_REPORT_MISSING' });
  });

  it('COPYRIGHT_BLOCKED: 최신 판정 block은 사유와 무관하게 거절한다', () => {
    expect(evaluateApprovalGate(block, '가'.repeat(20))).toEqual({ code: 'COPYRIGHT_BLOCKED' });
  });

  it('AC-130-1 WARN_REASON_REQUIRED: warn + 사유 9자(trim 후) → details { minLength, actualLength }', () => {
    expect(evaluateApprovalGate(warn, `  ${'가'.repeat(9)}  `)).toEqual({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 9 },
    });
    expect(evaluateApprovalGate(warn, '확인함')).toEqual({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 3 },
    });
    expect(evaluateApprovalGate(warn, undefined)).toEqual({
      code: 'WARN_REASON_REQUIRED',
      details: { minLength: 10, actualLength: 0 },
    });
  });

  it('AC-130-2 warn + 사유 10자(코드 포인트, 이모지 포함) → 통과', () => {
    expect(evaluateApprovalGate(warn, '가'.repeat(10))).toBeNull();
    expect(evaluateApprovalGate(warn, '😀'.repeat(10))).toBeNull();
  });

  it('pass는 사유 없이 통과하고, 사유가 2,001자면 VALIDATION_ERROR(reason too_big)', () => {
    expect(evaluateApprovalGate(pass, undefined)).toBeNull();
    expect(evaluateApprovalGate(pass, 'a'.repeat(2_000))).toBeNull();
    expect(evaluateApprovalGate(pass, 'a'.repeat(2_001))).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { fields: [{ field: 'reason', code: 'too_big' }] },
    });
  });
});

describe('normalizeApprovalReason(07 5.17 reason)', () => {
  it('trim하고, 빈 문자열이면 null로 저장한다', () => {
    expect(normalizeApprovalReason('  확인함  ')).toBe('확인함');
    expect(normalizeApprovalReason('   ')).toBeNull();
    expect(normalizeApprovalReason(undefined)).toBeNull();
    expect(normalizeApprovalReason(null)).toBeNull();
  });
});
