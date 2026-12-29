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
