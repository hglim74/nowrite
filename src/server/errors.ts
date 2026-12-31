import 'server-only';

// 도메인 에러 계층(01 7.3, 08 6.1). 도메인 서비스는 이 클래스를 throw하고 withRoute가 공통 에러 봉투로 바꾼다.
import {
  ERROR_CODES,
  type ErrorCode,
  type ErrorCodeWithStatus,
  type ErrorStatus,
  formatJobErrorMessage,
  JOB_ERROR_CODES,
  type JobErrorCode,
  type JobErrorMessageParams,
} from './errors/codes';

export {
  ERROR_CODES,
  type ErrorCode,
  type ErrorCodeWithStatus,
  type ErrorStatus,
  formatJobErrorMessage,
  JOB_ERROR_CODES,
  type JobErrorCode,
  type JobErrorMessageParams,
};

export type ErrorDetails = Record<string, unknown>;

export interface DomainErrorOptions {
  // 화면에 그대로 보여 줄 한국어 문장. 없으면 카탈로그 기본 문구(08 6.2)를 쓴다.
  message?: string;
  details?: ErrorDetails;
  cause?: unknown;
}

export abstract class DomainError extends Error {
  readonly code: ErrorCode;
  readonly status: ErrorStatus;
  readonly details?: ErrorDetails;

  protected constructor(code: ErrorCode, options: DomainErrorOptions = {}) {
    super(options.message ?? ERROR_CODES[code].message, { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.status = ERROR_CODES[code].status;
    if (options.details !== undefined) this.details = options.details;
  }
}

// 하위 클래스 생성자는 인자 타입을 자기 HTTP 상태의 코드로 좁히는 역할이라 규칙의 "쓸모없는 생성자"가 아니다(D-266).
/* eslint-disable @typescript-eslint/no-useless-constructor */
export class ValidationError extends DomainError {
  constructor(code: ErrorCodeWithStatus<400> = 'VALIDATION_ERROR', options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class UnauthenticatedError extends DomainError {
  constructor(code: ErrorCodeWithStatus<401> = 'UNAUTHENTICATED', options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class ForbiddenError extends DomainError {
  constructor(code: ErrorCodeWithStatus<403> = 'FORBIDDEN', options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class NotFoundError extends DomainError {
  constructor(code: ErrorCodeWithStatus<404>, options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class ConflictError extends DomainError {
  constructor(code: ErrorCodeWithStatus<409>, options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class GoneError extends DomainError {
  constructor(code: ErrorCodeWithStatus<410>, options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class PayloadTooLargeError extends DomainError {
  constructor(code: ErrorCodeWithStatus<413> = 'PAYLOAD_TOO_LARGE', options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class GateError extends DomainError {
  constructor(code: ErrorCodeWithStatus<422>, options?: DomainErrorOptions) {
    super(code, options);
  }
}

export class RateLimitError extends DomainError {
  constructor(
    code: ErrorCodeWithStatus<429> = 'TOO_MANY_LOGIN_ATTEMPTS',
    options?: DomainErrorOptions,
  ) {
    super(code, options);
  }
}

/* eslint-enable @typescript-eslint/no-useless-constructor */

// A-04 헬스체크 전용(08 6.1, D-260)
export class ServiceUnavailableError extends DomainError {
  constructor(options?: DomainErrorOptions) {
    super('SERVICE_UNAVAILABLE', options);
  }
}

// 외부 호출(LLM·웹 검색·임베딩) 에러(01 6.1-4, 09 5.1, D-388). HTTP 봉투와 무관하므로 DomainError를 상속하지 않는다.
// 어댑터가 원본 에러를 이 둘 중 하나로 바꿔 던지고, 워커는 NonRetryable을 BullMQ UnrecoverableError로 감싼다.
// reason 예: http_429, connection, timeout, stream_stalled, llm_output_invalid, refused
export interface ExternalErrorCause {
  status?: number;
  type?: string;
  retryAfterMs?: number;
  refusalCategory?: string | null;
  // 분류 전 원본 에러(SDK 에러 등). 로그·디버깅용이며 응답에 싣지 않는다.
  original?: unknown;
}

export interface ExternalErrorOptions extends ExternalErrorCause {
  message?: string;
  // jobs.error.details에 남길 값(예: 출력 검증 위반 최대 20건, 09 10.3)
  details?: ErrorDetails;
}

export abstract class ExternalError extends Error {
  abstract readonly retryable: boolean;
  readonly reason: string;
  declare readonly cause: ExternalErrorCause;
  readonly details?: ErrorDetails;

  protected constructor(reason: string, options: ExternalErrorOptions = {}) {
    const { message, details, ...cause } = options;
    super(message ?? `external call failed: ${reason}`, { cause });
    this.name = new.target.name;
    this.reason = reason;
    if (details !== undefined) this.details = details;
  }

  get status(): number | undefined {
    return this.cause.status;
  }

  get retryAfterMs(): number | undefined {
    return this.cause.retryAfterMs;
  }
}

export class RetryableExternalError extends ExternalError {
  readonly retryable = true;

  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- protected 생성자를 공개한다
  constructor(reason: string, options?: ExternalErrorOptions) {
    super(reason, options);
  }
}

export class NonRetryableExternalError extends ExternalError {
  readonly retryable = false;

  // eslint-disable-next-line @typescript-eslint/no-useless-constructor -- protected 생성자를 공개한다
  constructor(reason: string, options?: ExternalErrorOptions) {
    super(reason, options);
  }
}
