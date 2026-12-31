import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  ConflictError,
  DomainError,
  ERROR_CODES,
  ExternalError,
  ForbiddenError,
  formatJobErrorMessage,
  GateError,
  GoneError,
  JOB_ERROR_CODES,
  NonRetryableExternalError,
  NotFoundError,
  PayloadTooLargeError,
  RateLimitError,
  RetryableExternalError,
  ServiceUnavailableError,
  UnauthenticatedError,
  ValidationError,
} from '@/server/errors';
import { errorHeaders, formatFieldPath, fromZodError, toErrorResponse } from '@/server/http/errors';

import { extractCodes, parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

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

// 명세 표의 `코드`·`HTTP` 열을 [코드, 상태] 쌍으로 읽는다(D-369).
const readCodeStatusRows = (relPath: string, heading: string): [string, number][] =>
  parseMarkdownTable(readSpecSection(relPath, heading)).map(([code = '', status = '']) => [
    extractCodes(code)[0] ?? '',
    Number(status),
  ]);

// 08 6.1 클래스 열 → 해당 클래스로 만든 에러. (그 외)는 toErrorResponse의 기본 경로다.
const ERROR_BY_CLASS: Record<string, (code: string) => { code: string; status: number }> = {
  '`ValidationError`': (code) => new ValidationError(code as never),
  '`UnauthenticatedError`': (code) => new UnauthenticatedError(code as never),
  '`ForbiddenError`': (code) => new ForbiddenError(code as never),
  '`NotFoundError`': (code) => new NotFoundError(code as never),
  '`ConflictError`': (code) => new ConflictError(code as never),
  '`GoneError`': (code) => new GoneError(code as never),
  '`PayloadTooLargeError`': (code) => new PayloadTooLargeError(code as never),
  '`GateError`': (code) => new GateError(code as never),
  '`RateLimitError`': (code) => new RateLimitError(code as never),
  '(헬스체크 전용)': () => new ServiceUnavailableError(),
  '(그 외)': () => {
    const { status, body } = toErrorResponse(new Error('unexpected'), REQUEST_ID);
    return { code: body.error.code, status };
  },
};

describe('T-101 DoD-11 에러 코드 ↔ 08 6.1·6.3 명세 표', () => {
  it('T-101 DoD-11 ERROR_CODES는 08 6.1 표와 코드·HTTP 상태·순서가 1:1이다', () => {
    const spec = readCodeStatusRows('spec/design/08-api.md', '### 6.1');
    const code = Object.entries(ERROR_CODES).map(([name, { status }]) => [name, status]);
    expect(spec).toHaveLength(56);
    expect(code).toEqual(spec);
  });

  it('T-101 DoD-11 08 6.1 클래스 열과 DomainError 하위 클래스 상태가 일치한다', () => {
    const rows = parseMarkdownTable(readSpecSection('spec/design/08-api.md', '### 6.1'));
    for (const [codeCell = '', status = '', className = ''] of rows) {
      const code = extractCodes(codeCell)[0] ?? '';
      const make = ERROR_BY_CLASS[className];
      expect(make, `${code}: 알 수 없는 클래스 ${className}`).toBeDefined();
      const error = make?.(code);
      expect(error?.code, code).toBe(code);
      expect(error?.status, code).toBe(Number(status));
    }
  });

  it('T-101 DoD-11 JOB_ERROR_CODES는 08 6.3 표와 코드·순서가 1:1이다', () => {
    const spec = parseMarkdownTable(readSpecSection('spec/design/08-api.md', '### 6.3')).map(
      ([code = '']) => extractCodes(code)[0],
    );
    expect(spec).toHaveLength(12);
    expect(Object.keys(JOB_ERROR_CODES)).toEqual(spec);
  });

  // 본문의 "22개"는 PLAN_REVISION_NOT_LATEST(D-78)·EPISODE_VERSION_INCOMPATIBLE(D-659) 추가 전 수치이고 표는 24행이다(D-381, D-674).
  it('T-101 DoD-11 02 9.2 표의 코드 전부가 ERROR_CODES에 같은 HTTP 상태로 있다', () => {
    const spec = readCodeStatusRows('spec/02-state-machines.md', '### 9.2');
    expect(spec).toHaveLength(24);
    const statusByCode = new Map(Object.entries(ERROR_CODES).map(([c, { status }]) => [c, status]));
    for (const [code, status] of spec) {
      expect(statusByCode.get(code), code).toBe(status);
    }
  });

  it('T-101 DoD-11 JOB_ERROR_CODES 12개 문구 스냅샷(09 5.8)', () => {
    expect(Object.entries(JOB_ERROR_CODES).map(([code, { message }]) => `${code} ${message}`))
      .toMatchInlineSnapshot(`
      [
        "CONTEXT_TOO_LARGE 생성 맥락이 너무 큽니다. 비트 수나 등장인물을 줄여 다시 시도하세요.",
        "OUTPUT_SCHEMA_INVALID AI 응답 형식이 올바르지 않아 저장하지 못했습니다. 다시 시도하세요.",
        "LOCKED_RANGE_MODIFIED 확정 회차 범위의 구성을 유지하지 못했습니다. 다시 시도하거나 직접 편집하세요.",
        "CHECK_INCOMPLETE 검사를 끝내지 못했습니다({item}). 다시 검사하세요.",
        "STORY_STATE_TOO_LARGE 상태 기록이 너무 커졌습니다. 관리자 확인이 필요합니다.",
        "EXPORT_TOO_LARGE 기간 필터로 나눠 내보내세요.",
        "LLM_UNAVAILABLE AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.",
        "LLM_REFUSED AI가 이 요청을 처리하지 않았습니다. 지시를 바꿔 다시 시도하세요.",
        "JOB_TIMEOUT 작업 시간이 초과되었습니다. 다시 시도하세요.",
        "JOB_CANCELED 작업을 취소했습니다.",
        "TARGET_STATE_CHANGED 작업 중 대상이 바뀌어 결과를 저장하지 않았습니다.",
        "INTERNAL 알 수 없는 오류가 발생했습니다.",
      ]
    `);
  });

  it('T-101 DoD-11 모든 HTTP 에러 코드 message가 비어 있지 않은 한국어다', () => {
    for (const [code, { message }] of Object.entries(ERROR_CODES)) {
      expect(message, code).toMatch(/[가-힣]/);
    }
  });

  it('T-101 CHECK_INCOMPLETE formatJobErrorMessage는 {item}을 채우고, 없으면 괄호째 지운다', () => {
    expect(formatJobErrorMessage('CHECK_INCOMPLETE', { item: '웹 검색' })).toBe(
      '검사를 끝내지 못했습니다(웹 검색). 다시 검사하세요.',
    );
    expect(formatJobErrorMessage('CHECK_INCOMPLETE')).toBe(
      '검사를 끝내지 못했습니다. 다시 검사하세요.',
    );
  });

  it('T-101 JOB_TIMEOUT 자리표시자가 없는 코드는 원문을 그대로 돌려준다', () => {
    expect(formatJobErrorMessage('JOB_TIMEOUT', { item: '무시됨' })).toBe(
      JOB_ERROR_CODES.JOB_TIMEOUT.message,
    );
    expect(formatJobErrorMessage('INTERNAL')).toBe('알 수 없는 오류가 발생했습니다.');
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

describe('errorHeaders(08 A-01)', () => {
  it('TOO_MANY_LOGIN_ATTEMPTS details.retryAfterSec → Retry-After 헤더', () => {
    const error = new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', {
      details: { retryAfterSec: 120 },
    });
    expect(errorHeaders(error)).toEqual({ 'Retry-After': '120' });
  });

  it.each([
    ['retryAfterSec 없음', new RateLimitError()],
    [
      'retryAfterSec 0',
      new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', { details: { retryAfterSec: 0 } }),
    ],
    [
      'retryAfterSec 소수',
      new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', { details: { retryAfterSec: 1.5 } }),
    ],
    [
      'retryAfterSec 문자열',
      new RateLimitError('TOO_MANY_LOGIN_ATTEMPTS', { details: { retryAfterSec: '9' } }),
    ],
    [
      '429가 아닌 에러',
      new UnauthenticatedError('INVALID_CREDENTIALS', { details: { retryAfterSec: 5 } }),
    ],
    ['DomainError가 아님', new Error('boom')],
  ])('TOO_MANY_LOGIN_ATTEMPTS %s → 헤더 없음', (_name, error) => {
    expect(errorHeaders(error)).toEqual({});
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

describe('외부 호출 에러(01 6.1-4, 09 5.1, D-388)', () => {
  it('LLM_UNAVAILABLE RetryableExternalError는 reason과 cause(status·type·retryAfterMs)를 보존한다', () => {
    const original = new Error('overloaded');
    const error = new RetryableExternalError('http_529', {
      status: 529,
      type: 'overloaded_error',
      retryAfterMs: 15_000,
      original,
    });
    expect(error).toBeInstanceOf(ExternalError);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DomainError);
    expect(error.name).toBe('RetryableExternalError');
    expect(error.retryable).toBe(true);
    expect(error.reason).toBe('http_529');
    expect(error.status).toBe(529);
    expect(error.retryAfterMs).toBe(15_000);
    expect(error.cause).toEqual({
      status: 529,
      type: 'overloaded_error',
      retryAfterMs: 15_000,
      original,
    });
    expect(error.message).toBe('external call failed: http_529');
  });

  it('LLM_REFUSED NonRetryableExternalError(refused)는 거절 범주를 cause에 싣는다', () => {
    const error = new NonRetryableExternalError('refused', { refusalCategory: 'cyber' });
    expect(error.retryable).toBe(false);
    expect(error.name).toBe('NonRetryableExternalError');
    expect(error.cause).toEqual({ refusalCategory: 'cyber' });
    expect(error.status).toBeUndefined();
    expect(error.details).toBeUndefined();
  });

  it('OUTPUT_SCHEMA_INVALID llm_output_invalid는 위반 목록을 cause가 아닌 details에 싣는다(09 10.3)', () => {
    const violations = [{ kind: 'schema', path: 'beats[0]' }];
    const error = new NonRetryableExternalError('llm_output_invalid', {
      message: '출력 검증 3회 실패',
      details: { violations },
    });
    expect(error.message).toBe('출력 검증 3회 실패');
    expect(error.details).toEqual({ violations });
    expect(error.cause).toEqual({});
  });

  it('NFR-301 연결 오류처럼 status가 없는 일시 오류도 만들 수 있다', () => {
    const error = new RetryableExternalError('connection');
    expect(error.status).toBeUndefined();
    expect(error.retryAfterMs).toBeUndefined();
    expect(error.cause).toEqual({});
  });
});
