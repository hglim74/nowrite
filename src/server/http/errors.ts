import 'server-only';

// 예외 → 공통 에러 응답(08 1.5, 01 7.3). 500에는 내부 메시지·스택을 넣지 않는다.
import type { ZodError } from 'zod';

import {
  DomainError,
  ERROR_CODES,
  ValidationError,
  type ErrorCode,
  type ErrorDetails,
} from '@/server/errors';

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: ErrorDetails;
    requestId: string;
  };
}

export interface ErrorResponse {
  status: number;
  body: ErrorBody;
}

export interface FieldError {
  field: string;
  code: string;
  message: string;
}

// zod 경로 → `charsPerEpisode.max`, `beats[2].purpose` 표기(08 1.5, 03 1.3-4)
export const formatFieldPath = (path: readonly PropertyKey[]): string =>
  path.reduce<string>((acc, key) => {
    if (typeof key === 'number') return `${acc}[${String(key)}]`;
    const name = String(key);
    return acc === '' ? name : `${acc}.${name}`;
  }, '');

export const fromZodError = (error: ZodError): ValidationError => {
  const fields: FieldError[] = error.issues.map((issue) => ({
    field: formatFieldPath(issue.path),
    code: issue.code,
    message: issue.message,
  }));
  return new ValidationError('VALIDATION_ERROR', { details: { fields }, cause: error });
};

export const toErrorResponse = (error: unknown, requestId: string): ErrorResponse => {
  if (error instanceof DomainError) {
    return {
      status: error.status,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined && { details: error.details }),
          requestId,
        },
      },
    };
  }
  const { status, message } = ERROR_CODES.INTERNAL_ERROR;
  return { status, body: { error: { code: 'INTERNAL_ERROR', message, requestId } } };
};

// 429 응답의 `Retry-After` 헤더(08 A-01). `details.retryAfterSec`가 양의 정수일 때만 붙인다.
export const errorHeaders = (error: unknown): Record<string, string> => {
  if (!(error instanceof DomainError) || error.status !== 429) return {};
  const retryAfterSec = error.details?.retryAfterSec;
  if (typeof retryAfterSec !== 'number' || !Number.isInteger(retryAfterSec) || retryAfterSec < 1) {
    return {};
  }
  return { 'Retry-After': String(retryAfterSec) };
};
