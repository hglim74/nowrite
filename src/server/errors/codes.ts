import 'server-only';

// 에러 코드 카탈로그(08 6.1·6.3). 명세 표와 1:1이며 tests/unit/server/errors.test.ts가 스냅샷으로 확인한다.
// HTTP 코드 message는 08 6.2 기본 문구, 없으면 상태별 기본 문구다. FR별 문구는 도메인이 throw 시 넘긴다(D-266).
// 작업 오류 코드 message는 09 5.8 사용자 문구다(D-367·D-368).

const DEFAULT_MESSAGES = {
  400: '입력값이 올바르지 않습니다.',
  401: '로그인이 필요합니다.',
  403: '이 요청을 처리할 권한이 없습니다.',
  404: '대상을 찾을 수 없습니다.',
  409: '현재 상태에서는 이 요청을 처리할 수 없습니다. 새로 고친 뒤 다시 시도하세요.',
  410: '만료되어 더 이상 사용할 수 없습니다.',
  413: '요청 본문이 너무 큽니다.',
  422: '진행 조건을 충족하지 않아 요청을 처리할 수 없습니다.',
  429: '요청이 너무 많습니다. 잠시 후 다시 시도하세요.',
  // 13 EC-SYS-13
  500: '요청을 처리하지 못했습니다. 다시 시도하세요.',
  503: '서비스에 연결할 수 없습니다.',
} as const;

export type ErrorStatus = keyof typeof DEFAULT_MESSAGES;

const entry = <S extends ErrorStatus>(status: S, message: string = DEFAULT_MESSAGES[status]) => ({
  status,
  message,
});

export const ERROR_CODES = {
  VALIDATION_ERROR: entry(400),
  UNAUTHENTICATED: entry(401),
  INVALID_CREDENTIALS: entry(401, '아이디 또는 비밀번호가 올바르지 않습니다.'),
  FORBIDDEN: entry(403),
  PROJECT_NOT_FOUND: entry(404, '프로젝트를 찾을 수 없습니다.'),
  DOCUMENT_NOT_FOUND: entry(404, '기획 문서를 찾을 수 없습니다.'),
  DOCUMENT_VERSION_NOT_FOUND: entry(404, '문서 버전을 찾을 수 없습니다.'),
  EPISODE_NOT_FOUND: entry(404, '회차를 찾을 수 없습니다.'),
  EPISODE_VERSION_NOT_FOUND: entry(404, '회차 버전을 찾을 수 없습니다.'),
  EPISODE_SUMMARY_NOT_FOUND: entry(404, '회차 요약을 찾을 수 없습니다.'),
  STORY_STATE_NOT_FOUND: entry(404, '이야기 상태 기록을 찾을 수 없습니다.'),
  DICTIONARY_ENTRY_NOT_FOUND: entry(404, '사전 항목을 찾을 수 없습니다.'),
  PLAN_REVISION_NOT_FOUND: entry(404, '총 회차 조정을 찾을 수 없습니다.'),
  COPYRIGHT_REPORT_NOT_FOUND: entry(404, '저작권 보고서를 찾을 수 없습니다.'),
  EXPORT_NOT_FOUND: entry(404, '내보내기를 찾을 수 없습니다.'),
  JOB_NOT_FOUND: entry(404, '작업을 찾을 수 없습니다.'),
  PROJECT_ARCHIVED: entry(409),
  PROJECT_HAS_ACTIVE_JOBS: entry(409),
  DOCUMENT_INVALID_TRANSITION: entry(409),
  EPISODE_INVALID_TRANSITION: entry(409),
  PLAN_REVISION_INVALID_TRANSITION: entry(409),
  JOB_ALREADY_RUNNING: entry(409),
  EPISODE_JOB_RUNNING: entry(409),
  PLAN_REVISION_IN_PROGRESS: entry(409),
  PLAN_REVISION_NOT_LATEST: entry(409),
  STORY_STATE_ALREADY_UPDATED: entry(409),
  VERSION_CONFLICT: entry(
    409,
    '다른 곳에서 새 버전이 저장되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요.',
  ),
  JOB_NOT_CANCELABLE: entry(409, '이미 끝난 작업이라 취소할 수 없습니다.'),
  EXPORT_NOT_READY: entry(409, '내보내기 파일을 만드는 중입니다. 잠시 후 다시 시도하세요.'),
  IDEMPOTENCY_IN_PROGRESS: entry(409, '이전 요청을 처리하는 중입니다.'),
  EXPORT_EXPIRED: entry(410),
  PAYLOAD_TOO_LARGE: entry(413),
  DOCUMENT_DEPENDENCY_NOT_APPROVED: entry(422),
  DOCUMENT_BASIS_OUTDATED: entry(422),
  RECONFIRM_NOT_ALLOWED: entry(422),
  CONTENT_EMPTY: entry(422),
  BLOCKED_CONTENT_UNCHANGED: entry(422),
  COPYRIGHT_REPORT_MISSING: entry(422),
  COPYRIGHT_BLOCKED: entry(422),
  WARN_REASON_REQUIRED: entry(422),
  WRITING_GATE_CLOSED: entry(422),
  EPISODE_ORDER_VIOLATION: entry(422),
  STORY_STATE_NOT_READY: entry(422),
  BEATS_INVALID: entry(422),
  EPISODE_VERSION_INCOMPATIBLE: entry(422),
  TOTAL_UNCHANGED: entry(422),
  TOTAL_BELOW_LOCKED_COUNT: entry(422),
  TOTAL_EPISODES_CHANGE_NOT_ALLOWED: entry(422),
  PLAN_REVISION_PREREQUISITE: entry(422),
  PLAN_REVISION_OUTDATED: entry(422),
  EXPORT_TOO_LARGE: entry(422, '보고서가 10,000건을 넘습니다. 기간이나 대상을 좁혀 내보내세요.'),
  IDEMPOTENCY_KEY_REUSED: entry(422, '같은 요청 키로 다른 요청을 보낼 수 없습니다.'),
  INPUT_FILTER_REPORT_INVALID: entry(422),
  TOO_MANY_LOGIN_ATTEMPTS: entry(429),
  INTERNAL_ERROR: entry(500),
  SERVICE_UNAVAILABLE: entry(503),
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

// HTTP 상태가 S인 코드만 남긴다. 도메인 에러 하위 클래스 생성자의 인자 타입을 좁히는 데 쓴다.
export type ErrorCodeWithStatus<S extends ErrorStatus> = {
  [C in ErrorCode]: (typeof ERROR_CODES)[C]['status'] extends S ? C : never;
}[ErrorCode];

// 작업 오류 코드(08 6.3). HTTP 응답이 아니라 jobs.error.code·SSE job.failed로만 나타난다.
// 순서는 08 6.3 표, 문구는 09 5.8 "사용자 문구" 열(LOCKED_RANGE_MODIFIED는 05 FR-341)이다.
export const JOB_ERROR_CODES = {
  CONTEXT_TOO_LARGE: {
    message: '생성 맥락이 너무 큽니다. 비트 수나 등장인물을 줄여 다시 시도하세요.',
  },
  OUTPUT_SCHEMA_INVALID: {
    message: 'AI 응답 형식이 올바르지 않아 저장하지 못했습니다. 다시 시도하세요.',
  },
  LOCKED_RANGE_MODIFIED: {
    message: '확정 회차 범위의 구성을 유지하지 못했습니다. 다시 시도하거나 직접 편집하세요.',
  },
  CHECK_INCOMPLETE: { message: '검사를 끝내지 못했습니다({item}). 다시 검사하세요.' },
  STORY_STATE_TOO_LARGE: { message: '상태 기록이 너무 커졌습니다. 관리자 확인이 필요합니다.' },
  EXPORT_TOO_LARGE: { message: '기간 필터로 나눠 내보내세요.' },
  LLM_UNAVAILABLE: { message: 'AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.' },
  LLM_REFUSED: { message: 'AI가 이 요청을 처리하지 않았습니다. 지시를 바꿔 다시 시도하세요.' },
  JOB_TIMEOUT: { message: '작업 시간이 초과되었습니다. 다시 시도하세요.' },
  JOB_CANCELED: { message: '작업을 취소했습니다.' },
  TARGET_STATE_CHANGED: { message: '작업 중 대상이 바뀌어 결과를 저장하지 않았습니다.' },
  INTERNAL: { message: '알 수 없는 오류가 발생했습니다.' },
} as const satisfies Record<string, { message: string }>;

export type JobErrorCode = keyof typeof JOB_ERROR_CODES;

export interface JobErrorMessageParams {
  // CHECK_INCOMPLETE의 실패 항목 이름(09 5.8)
  item?: string;
}

// 작업 오류 문구의 {item} 자리표시자를 채운다. item이 없으면 괄호째 지운다.
export function formatJobErrorMessage(
  code: JobErrorCode,
  params: JobErrorMessageParams = {},
): string {
  const template: string = JOB_ERROR_CODES[code].message;
  const { item } = params;
  if (item === undefined || item === '') return template.replace('({item})', '');
  return template.replace('{item}', item);
}
