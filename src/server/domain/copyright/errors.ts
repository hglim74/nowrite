import 'server-only';

// 저작권 검사 실패(06 FR-402, D-86). 작업 오류 코드 job:CHECK_INCOMPLETE로 끝나고 보고서를 만들지 않는다.
import type { JobErrorCause } from '@/db/schema/json-types';
import type { CopyrightItemCode } from '@/db/schema/enums';

export class CheckIncompleteError extends Error {
  readonly code = 'CHECK_INCOMPLETE' as const;
  // jobs.error.item. 항목을 특정할 수 없으면(항목 수 불일치) null
  readonly item: CopyrightItemCode | null;
  // jobs.error.cause. 집계 전 검증 실패(누락·중복)는 null
  readonly failureCause: JobErrorCause | null;

  constructor(
    item: CopyrightItemCode | null,
    failureCause: JobErrorCause | null = null,
    message = `copyright check incomplete: ${item ?? 'items'}`,
  ) {
    super(message);
    this.name = 'CheckIncompleteError';
    this.item = item;
    this.failureCause = failureCause;
  }
}
