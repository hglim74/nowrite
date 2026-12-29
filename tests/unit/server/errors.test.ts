import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  ConflictError,
  DomainError,
  ERROR_CODES,
  ForbiddenError,
  GateError,
  GoneError,
  NotFoundError,
  PayloadTooLargeError,
  RateLimitError,
  ServiceUnavailableError,
  UnauthenticatedError,
  ValidationError,
} from '@/server/errors';
import { formatFieldPath, fromZodError, toErrorResponse } from '@/server/http/errors';

const REQUEST_ID = '0194d6a0-0000-7000-8000-000000000000';

describe('에러 코드 카탈로그(08 6.1)', () => {
  it('08 6.1 ERROR_CODES 코드·상태 집합이 명세 표 56행과 같다', () => {
    const table = Object.entries(ERROR_CODES).map(
      ([code, { status }]) => `${String(status)} ${code}`,
    );
    expect(table).toHaveLength(56);
    expect(table).toMatchInlineSnapshot(`
      [
        "400 VALIDATION_ERROR",
        "401 UNAUTHENTICATED",
        "401 INVALID_CREDENTIALS",
        "403 FORBIDDEN",
        "404 PROJECT_NOT_FOUND",
        "404 DOCUMENT_NOT_FOUND",
        "404 DOCUMENT_VERSION_NOT_FOUND",
        "404 EPISODE_NOT_FOUND",
        "404 EPISODE_VERSION_NOT_FOUND",
        "404 EPISODE_SUMMARY_NOT_FOUND",
        "404 STORY_STATE_NOT_FOUND",
        "404 DICTIONARY_ENTRY_NOT_FOUND",
        "404 PLAN_REVISION_NOT_FOUND",
        "404 COPYRIGHT_REPORT_NOT_FOUND",
        "404 EXPORT_NOT_FOUND",
        "404 JOB_NOT_FOUND",
        "409 PROJECT_ARCHIVED",
        "409 PROJECT_HAS_ACTIVE_JOBS",
        "409 DOCUMENT_INVALID_TRANSITION",
        "409 EPISODE_INVALID_TRANSITION",
        "409 PLAN_REVISION_INVALID_TRANSITION",
        "409 JOB_ALREADY_RUNNING",
        "409 EPISODE_JOB_RUNNING",
        "409 PLAN_REVISION_IN_PROGRESS",
        "409 PLAN_REVISION_NOT_LATEST",
        "409 STORY_STATE_ALREADY_UPDATED",
        "409 VERSION_CONFLICT",
        "409 JOB_NOT_CANCELABLE",
        "409 EXPORT_NOT_READY",
        "409 IDEMPOTENCY_IN_PROGRESS",
        "410 EXPORT_EXPIRED",
        "413 PAYLOAD_TOO_LARGE",
        "422 DOCUMENT_DEPENDENCY_NOT_APPROVED",
        "422 DOCUMENT_BASIS_OUTDATED",
        "422 RECONFIRM_NOT_ALLOWED",
        "422 CONTENT_EMPTY",
        "422 BLOCKED_CONTENT_UNCHANGED",
        "422 COPYRIGHT_REPORT_MISSING",
        "422 COPYRIGHT_BLOCKED",
        "422 WARN_REASON_REQUIRED",
        "422 WRITING_GATE_CLOSED",
        "422 EPISODE_ORDER_VIOLATION",
        "422 STORY_STATE_NOT_READY",
        "422 BEATS_INVALID",
        "422 EPISODE_VERSION_INCOMPATIBLE",
        "422 TOTAL_UNCHANGED",
        "422 TOTAL_BELOW_LOCKED_COUNT",
        "422 TOTAL_EPISODES_CHANGE_NOT_ALLOWED",
        "422 PLAN_REVISION_PREREQUISITE",
        "422 PLAN_REVISION_OUTDATED",
        "422 EXPORT_TOO_LARGE",
        "422 IDEMPOTENCY_KEY_REUSED",
        "422 INPUT_FILTER_REPORT_INVALID",
        "429 TOO_MANY_LOGIN_ATTEMPTS",
        "500 INTERNAL_ERROR",
        "503 SERVICE_UNAVAILABLE",
      ]
    `);
  });

  it('08 6.2 VERSION_CONFLICT·INVALID_CREDENTIALS는 화면 문구 기본값을 쓴다', () => {
    expect(ERROR_CODES.VERSION_CONFLICT.message).toBe(
      '다른 곳에서 새 버전이 저장되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요.',
    );
    expect(ERROR_CODES.INVALID_CREDENTIALS.message).toBe(
      '아이디 또는 비밀번호가 올바르지 않습니다.',
    );
  });

  it('EC-SYS-13 INTERNAL_ERROR 기본 문구', () => {
    expect(ERROR_CODES.INTERNAL_ERROR.message).toBe('요청을 처리하지 못했습니다. 다시 시도하세요.');
  });
});

describe('도메인 에러 → HTTP 봉투(01 7.3, 08 1.5)', () => {
  it.each([
    ['VALIDATION_ERROR', new ValidationError(), 400],
    ['UNAUTHENTICATED', new UnauthenticatedError(), 401],
    ['INVALID_CREDENTIALS', new UnauthenticatedError('INVALID_CREDENTIALS'), 401],
    ['FORBIDDEN', new ForbiddenError(), 403],
    ['PROJECT_NOT_FOUND', new NotFoundError('PROJECT_NOT_FOUND'), 404],
    ['JOB_ALREADY_RUNNING', new ConflictError('JOB_ALREADY_RUNNING'), 409],
    ['EXPORT_EXPIRED', new GoneError('EXPORT_EXPIRED'), 410],
    ['PAYLOAD_TOO_LARGE', new PayloadTooLargeError(), 413],
    ['COPYRIGHT_BLOCKED', new GateError('COPYRIGHT_BLOCKED'), 422],
    ['TOO_MANY_LOGIN_ATTEMPTS', new RateLimitError(), 429],
    ['SERVICE_UNAVAILABLE', new ServiceUnavailableError(), 503],
  ] as const)('%s 클래스별 상태 매핑', (code, error, status) => {
    expect(error).toBeInstanceOf(DomainError);
    const response = toErrorResponse(error, REQUEST_ID);
    expect(response.status).toBe(status);
    expect(response.body.error.code).toBe(code);
    expect(response.body.error.message).toBe(ERROR_CODES[code].message);
    expect(response.body.error.requestId).toBe(REQUEST_ID);
  });

  it('COPYRIGHT_BLOCKED GateError → 422 봉투에 message·details를 그대로 싣는다', () => {
    const error = new GateError('COPYRIGHT_BLOCKED', {
      message: '저작권 판정이 차단이라 승인할 수 없습니다.',
      details: { reportId: 'r1' },
    });
    expect(error.name).toBe('GateError');
    expect(toErrorResponse(error, REQUEST_ID)).toEqual({
      status: 422,
      body: {
        error: {
          code: 'COPYRIGHT_BLOCKED',
          message: '저작권 판정이 차단이라 승인할 수 없습니다.',
          details: { reportId: 'r1' },
          requestId: REQUEST_ID,
        },
      },
    });
  });

  it('COPYRIGHT_BLOCKED 하위 클래스는 자기 HTTP 상태의 코드만 받는다(D-266)', () => {
    // @ts-expect-error 404 코드는 GateError(422)에 넘길 수 없다
    expect(new GateError('PROJECT_NOT_FOUND').status).toBe(404);
    // @ts-expect-error 422 코드는 NotFoundError(404)에 넘길 수 없다
    expect(new NotFoundError('COPYRIGHT_BLOCKED').status).toBe(422);
  });

  it('SERVICE_UNAVAILABLE details { db, redis }를 싣는다', () => {
    const response = toErrorResponse(
      new ServiceUnavailableError({ details: { db: false, redis: true } }),
      REQUEST_ID,
    );
    expect(response.body.error.details).toEqual({ db: false, redis: true });
  });

  it('PROJECT_NOT_FOUND details가 없으면 봉투에 details 키가 없다', () => {
    const response = toErrorResponse(new NotFoundError('PROJECT_NOT_FOUND'), REQUEST_ID);
    expect(response.body.error).not.toHaveProperty('details');
  });

  it('EC-SYS-13 INTERNAL_ERROR 예상 못 한 예외 → 500, 내부 메시지 미포함', () => {
    const response = toErrorResponse(new Error('connect ECONNREFUSED 10.0.0.5:5432'), REQUEST_ID);
    expect(response).toEqual({
      status: 500,
      body: {
        error: {
          code: 'INTERNAL_ERROR',
          message: '요청을 처리하지 못했습니다. 다시 시도하세요.',
          requestId: REQUEST_ID,
        },
      },
    });
    expect(JSON.stringify(response)).not.toMatch(/ECONNREFUSED|at /);
  });

  it('INTERNAL_ERROR Error가 아닌 throw 값도 500으로 바꾼다', () => {
    expect(toErrorResponse('boom', REQUEST_ID).status).toBe(500);
    expect(toErrorResponse(undefined, REQUEST_ID).body.error.code).toBe('INTERNAL_ERROR');
  });
});

describe('zod → VALIDATION_ERROR(08 1.5)', () => {
  it('VALIDATION_ERROR zod 경로 → details.fields 경로 표기', () => {
    const schema = z.strictObject({
      charsPerEpisode: z.strictObject({ max: z.number().int().positive() }),
      beats: z.array(z.strictObject({ purpose: z.string().min(1) })),
    });
    const parsed = schema.safeParse({
      charsPerEpisode: { max: -1 },
      beats: [{ purpose: 'a' }, { purpose: 'b' }, { purpose: '' }],
    });
    if (parsed.success) throw new Error('검증이 실패해야 한다');

    const error = fromZodError(parsed.error);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.status).toBe(400);
    const fields = (error.details as { fields: { field: string; code: string }[] }).fields;
    expect(fields.map(({ field, code }) => ({ field, code }))).toEqual([
      { field: 'charsPerEpisode.max', code: 'too_small' },
      { field: 'beats[2].purpose', code: 'too_small' },
    ]);
    expect(toErrorResponse(error, REQUEST_ID).status).toBe(400);
  });

  it('VALIDATION_ERROR 최상위 오류는 빈 경로, 배열 최상위는 [n]으로 표기한다', () => {
    expect(formatFieldPath([])).toBe('');
    expect(formatFieldPath([0, 'title'])).toBe('[0].title');
    expect(formatFieldPath(['a', 1, 2, 'b'])).toBe('a[1][2].b');
  });
});
