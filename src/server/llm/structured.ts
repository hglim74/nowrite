import 'server-only';

// 출력 검증과 재요청(09 10.3, 10 1.5, D-391). 파서는 Result<T, OutputViolation[]>를 돌려주는 순수 함수이고,
// generateValidated가 최대 3번(첫 호출 + 재요청 2회) 호출한다. client는 withRetry로 감싼 것을 넘긴다.
import type { Result } from '@/lib/result';
import { NonRetryableExternalError } from '@/server/errors';

import type { LlmClient, LlmContentBlock, LlmMessage, LlmRequest, LlmResult } from './client';

export type OutputViolationCode = 'truncated' | 'json_invalid' | 'schema' | 'domain';

export interface OutputViolation {
  code: OutputViolationCode;
  path?: string;
  message: string;
}

export type OutputParser<T> = (result: LlmResult<T>) => Result<T, OutputViolation[]>;

// 첫 호출 + 재요청 2회(09 5.1)
export const OUTPUT_MAX_ATTEMPTS = 3;
// 재요청 문구에 넣는 위반 수·글자 수(10 1.5)
export const RETRY_PROMPT_MAX_VIOLATIONS = 5;
export const RETRY_PROMPT_MAX_CHARS = 1_000;
// jobs.error.details에 남기는 위반 수, debug 로그에 남기는 응답 앞부분 글자 수(09 10.3)
export const FAILURE_DETAIL_MAX_VIOLATIONS = 20;
export const FAILURE_DEBUG_HEAD_CHARS = 2_000;

export const RETRY_PROMPT_HEADER =
  '직전 응답이 다음 규칙을 어겼습니다. 규칙을 지켜 전체를 다시 출력하세요:';

export const TRUNCATED_VIOLATION: OutputViolation = {
  code: 'truncated',
  message: '응답이 최대 출력 길이에서 잘렸습니다. 분량을 지켜 전체를 다시 출력하세요.',
};

export interface StructuredLogger {
  debug(obj: object, msg?: string): void;
}

export interface GenerateValidatedOptions {
  logger?: StructuredLogger;
  // 검증 성공·실패와 무관하게 응답마다 부른다(UsageAccumulator.record 연결용)
  onResult?: (result: LlmResult) => void;
}

export interface ValidatedResult<T> {
  value: T;
  result: LlmResult<T>;
  // 검증까지 거친 호출 수(1~3). 일시 오류 재시도는 세지 않는다
  attempts: number;
}

// 위반 최대 5건, `- {message}` 줄 합계 1,000자 이하로 재요청 문구를 만든다(10 1.5).
export function buildRetryPrompt(violations: readonly OutputViolation[]): string {
  const lines: string[] = [];
  let remaining = RETRY_PROMPT_MAX_CHARS;
  for (const v of violations.slice(0, RETRY_PROMPT_MAX_VIOLATIONS)) {
    if (remaining <= 0) break;
    const message = v.message.slice(0, remaining);
    remaining -= message.length;
    lines.push(`- ${message}`);
  }
  return [RETRY_PROMPT_HEADER, ...lines].join('\n');
}

// 원래 messages 뒤에 재요청 user 블록 1개를 덧붙인다. 마지막 메시지가 user면 그 content 끝에 붙여
// 같은 역할이 연달아 오지 않게 한다. 원래 배열·객체는 바꾸지 않고, 직전 응답 원문은 넣지 않는다.
export function appendRetryBlock(
  messages: readonly LlmMessage[],
  violations: readonly OutputViolation[],
): LlmMessage[] {
  const block: LlmContentBlock = { text: buildRetryPrompt(violations) };
  const last = messages.at(-1);
  if (last?.role === 'user') {
    return [...messages.slice(0, -1), { role: 'user', content: [...last.content, block] }];
  }
  return [...messages, { role: 'user', content: [block] }];
}

const validate = <T>(
  result: LlmResult<T>,
  parse: OutputParser<T>,
): Result<T, OutputViolation[]> => {
  if (result.stopReason === 'max_tokens') return { ok: false, error: [TRUNCATED_VIOLATION] };
  const parsed = parse(result);
  // 빈 위반 목록으로 실패하면 재요청 문구가 비므로 domain 위반 1건으로 채운다
  if (!parsed.ok && parsed.error.length === 0) {
    return { ok: false, error: [{ code: 'domain', message: '출력 형식이 올바르지 않습니다.' }] };
  }
  return parsed;
};

// 출력 검증을 통과할 때까지 최대 3번 호출한다. system(캐시 블록)은 바꾸지 않는다.
// 3번 모두 실패하면 NonRetryableExternalError('llm_output_invalid')를 던지고, 작업별 최종 실패 코드 매핑은 핸들러가 한다.
export async function generateValidated<T>(
  client: LlmClient,
  req: LlmRequest<T>,
  parse: OutputParser<T>,
  options: GenerateValidatedOptions = {},
): Promise<ValidatedResult<T>> {
  let current = req;
  for (let attempt = 1; ; attempt++) {
    const result = await client.generate(current);
    options.onResult?.(result);
    const checked = validate(result, parse);
    if (checked.ok) return { value: checked.value, result, attempts: attempt };

    if (attempt >= OUTPUT_MAX_ATTEMPTS) {
      const violations = checked.error.slice(0, FAILURE_DETAIL_MAX_VIOLATIONS);
      // 응답 원문은 jobs에 저장하지 않고 debug 로그에만 남긴다(09 10.3)
      options.logger?.debug(
        {
          event: 'llm.output_invalid',
          jobId: req.meta.jobId,
          task: req.task,
          responseHead: result.text.slice(0, FAILURE_DEBUG_HEAD_CHARS),
          violations,
        },
        'llm output invalid',
      );
      throw new NonRetryableExternalError('llm_output_invalid', { details: { violations } });
    }

    current = {
      ...req,
      messages: appendRetryBlock(req.messages, checked.error),
      meta: { ...req.meta, attempt: req.meta.attempt + attempt, purpose: 'retry_output' },
    };
  }
}
