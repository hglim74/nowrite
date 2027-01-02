# 08. API·SSE 설계

> 이 문서는 브라우저 ↔ 웹 서버(Next.js Route Handler), 웹 서버 ↔ 워커(SSE 이벤트 경로) 사이의 계약을 확정한다.
> 상태 전이·가드는 `02-state-machines`, 기능 규칙은 `03`~`06` FR 문서, 테이블·enum은 `07-data-model`을 따른다. 여기서는 그 규칙을 **HTTP 메서드·경로·요청/응답 스키마·상태 코드·에러 코드·SSE 이벤트**로 옮긴다.
> 의존 문서: `01-architecture`(Step 2), `02-state-machines`(Step 3), `03-fr-project-documents`(Step 4), `04-fr-episodes`(Step 5), `05-fr-plan-revision`(Step 6), `06-fr-copyright`(Step 7), `07-data-model`(Step 8).
> 이 문서에서 새로 정한 기본값은 `decisions.md` D-107~D-118에 기록했다.

---

## 1. API 설계 원칙

### 1.1 전송 방식
| 항목 | 규칙 | 근거 |
|---|---|---|
| 상태 변경 | 모두 `/api/*` Route Handler(REST). Server Actions 미사용 | D-23, `01-architecture` 5.1 |
| 조회 | 페이지 첫 렌더는 서버 컴포넌트가 도메인 서비스를 직접 호출하고, 이후 갱신은 클라이언트가 `GET /api/*`(TanStack Query) | `01-architecture` 5.2 |
| 실시간 알림 | 프로젝트 단위 SSE 1개(`GET /api/projects/{projectId}/events`). 이벤트는 "무엇이 바뀌었는지"만 알리고 클라이언트는 API로 다시 읽는다 | D-24, `01-architecture` 2.3 |
| LLM 작업 시작 | HTTP 응답에서 LLM 결과를 기다리지 않는다. `202 Accepted` + `{ jobId, … }` | `01-architecture` 5.1, 03 1.3-3 |
| 본문 형식 | 요청·응답 모두 `application/json; charset=utf-8`(SSE·파일 다운로드 제외) | — |

### 1.2 경로 규칙
- 접두사 `/api`. 리소스는 복수형 kebab-case(`plan-revisions`, `copyright-reports`), 행위는 리소스 아래 동사 세그먼트(`…/approve`, `…/submit`)로 둔다. 상태 전이는 "필드 PATCH"가 아니라 **이벤트 이름과 같은 동사 엔드포인트**로 표현해 02 전이 ID와 1:1로 대응시킨다(D-107).
- 프로젝트 하위 리소스는 모두 `/api/projects/{projectId}/…` 아래에 둔다. 프로젝트를 몰라도 되는 단건 조회·작업 제어만 최상위에 둔다: `/api/jobs/{jobId}…`, `/api/copyright-reports/{reportId}`, `/api/input-filter/preview`, `/api/auth/*`, `/api/health`.
- 경로 식별자:

| 식별자 | 형식 | 비고 |
|---|---|---|
| `{projectId}`, `{jobId}`, `{versionId}`, `{revisionId}`, `{reportId}`, `{exportId}` | UUID(v7) 문자열 | zod `z.uuid()` |
| `{docType}` | `project_brief` \| `worldbuilding` \| `characters` \| `arc_structure` \| `episode_outline` \| `style_guide` | 문서는 프로젝트당 type별 1행이라 ID 대신 type을 쓴다 |
| `{n}` (`episodeNumber`) | 1~500 정수 | **`discarded`가 아닌 행**을 가리킨다. 폐기 회차는 `?episodeId=`로만 연다(04 1.2-3) |

- 쿼리 문자열의 배열은 쉼표 구분(`verdicts=block,warn`), 불리언은 `true`/`false`.
- JSON 필드는 camelCase, 코드값(enum·상태·에러 코드 제외)은 snake_case 소문자(D-25). 에러 코드만 UPPER_SNAKE_CASE.
- 시각은 ISO 8601 UTC(`2026-12-28T05:05:00.000Z`). 화면 KST 변환은 클라이언트가 한다(06 FR-470).

### 1.3 인증·보안
- 단일 소유자 세션 쿠키 `nowrite_session`(`01-architecture` 5.4). `POST /api/auth/login`, `POST /api/auth/logout`(세션이 없어도 204, A-02), `GET /api/health` 외 모든 엔드포인트는 세션 필수 → 없거나 만료면 `401 UNAUTHENTICATED`.
- 상태 변경 메서드(POST/PUT/PATCH/DELETE)는 `Origin` 헤더가 `APP_BASE_URL`의 origin(`new URL(APP_BASE_URL).origin`)과 문자열로 다르면 `403 FORBIDDEN`(CSRF 방어, `withRoute`). `Origin` 헤더가 없거나 `null`이어도 403이고, 세션이 필요 없는 A-01·A-02에도 적용한다(로그인 CSRF 방지). GET·HEAD·OPTIONS는 검사하지 않는다(D-633).
- 다른 `owner_id`의 리소스와 없는 리소스는 구별하지 않고 `404 *_NOT_FOUND`(`01-architecture` 7.3).
- 모든 응답 헤더에 `X-Request-Id`(UUIDv7). 에러 본문의 `requestId`와 같다.
- 응답에는 `Cache-Control: no-store`를 붙인다(원고·설정이 공유 캐시에 남지 않게). 다운로드는 1.8. 핸들러가 직접 정한 값(S-01 `no-cache, no-transform`, C-10 `private, no-store`)은 `withRoute`가 덮어쓰지 않는다(D-704).

### 1.4 요청 처리 순서(모든 상태 변경 엔드포인트 공통)
`withRoute` → 도메인 서비스 순서로 아래를 평가하고, **처음 실패한 1개**만 에러로 돌려준다(02 1.3 + 03 1.3-2).

| 순서 | 검사 | 실패 응답 |
|---|---|---|
| 0 | 세션 → Origin → 요청 본문 크기(1MiB, 12-nfr 5.4) → zod(params·query·body, `z.strictObject`) | 401 / 403 / 413 `PAYLOAD_TOO_LARGE` / 400 `VALIDATION_ERROR` |
| 1 | 트랜잭션 시작, `projects` 행 `FOR UPDATE`(D-45). 대상 존재·소유자 | 404 `PROJECT_NOT_FOUND` / `DOCUMENT_NOT_FOUND` / `EPISODE_NOT_FOUND` / `PLAN_REVISION_NOT_FOUND` … |
| 2 | 보관 프로젝트 여부(보관 해제·조회·내보내기 제외) | 409 `PROJECT_ARCHIVED` |
| 3 | 활성 작업(`G-NOJOB`), 회차 작업 실행 중(`G-NO-EPISODE-JOB`) | 409 `JOB_ALREADY_RUNNING` / `EPISODE_JOB_RUNNING` |
| 4 | 현재 상태에서 그 이벤트 허용 여부 | 409 `*_INVALID_TRANSITION`(단 `blocked`에서 승인·확정 → 422 `COPYRIGHT_BLOCKED`) |
| 5 | 전이 표의 가드를 적힌 순서대로 | 각 가드의 에러(4장 표) |
| 6 | 상태 갱신·부수효과 기록 → 커밋 → 큐 등록 → SSE `entity.updated` 발행 | — |

- 순서 0의 본문 크기 검사: `Content-Length`가 숫자이고 1MiB를 넘으면 본문을 읽지 않고 413, body 스키마가 있으면 본문 스트림을 누적해 읽다가 1MiB를 넘는 순간 읽기를 취소하고 413이다. 크기 검사는 params·query zod보다 먼저다("잘못된 params + 대용량 본문"은 413). 빈 본문·잘못된 UTF-8·JSON 파싱 실패는 400 `VALIDATION_ERROR`(D-634·D-641).
- 회차의 종료 상태(`locked`·`discarded`)는 3단계보다 먼저 409 `EPISODE_INVALID_TRANSITION`을 돌려준다(02 1.3 예외, D-654).
- 회차 조정 승인(TP-03)은 05 FR-331의 순서(`G-NO-EPISODE-JOB` → ④⑤ 활성 작업 → 상태 → …)를 따른다. 3·4단계 순서가 같으므로 위 표와 모순되지 않는다.
- 400 검증은 트랜잭션 전에 끝난다. 따라서 "없는 프로젝트 + 잘못된 본문"은 400이 먼저다. 이는 02 1.3의 "대상 존재 확인 → …" 순서가 **가드** 순서이고, 형식 검증은 가드 이전 단계(`withRoute`)라는 01 5.1 규칙을 따른 것이다.

### 1.5 응답 형식
**성공**
| 상황 | 상태 코드 | 본문 |
|---|---|---|
| 조회 | 200 | 리소스 객체 또는 목록 객체(1.6) |
| 동기 상태 변경 | 200 | 변경된 리소스 + 영향(`impact`)이 있으면 함께 |
| 생성(동기) | 201 | 생성된 리소스. `Location` 헤더 포함 |
| 비동기 작업 시작 | 202 | `{ jobId, … }`(대상 ID를 함께 줄 수 있음). `Location: /api/jobs/{jobId}` |
| 내용 변화 없음(D-53) | 200 | `{ changed: false, … }`. 새 버전·상태 전이 없음 |
| 로그아웃 | 204 | 없음 |

**에러**(모든 `/api` 공통, `01-architecture` 7.3)
```json
{
  "error": {
    "code": "WRITING_GATE_CLOSED",
    "message": "집필 게이트가 닫혀 있습니다. ②(세계관 설정)을 먼저 승인하세요.",
    "details": { "documents": [{ "type": "worldbuilding", "status": "draft" }] },
    "requestId": "0194…"
  }
}
```
- `message`는 화면에 그대로 보여 줄 한국어 문장. 500에는 내부 메시지·스택을 넣지 않는다.
- `details`는 코드별 고정 스키마(7장 카탈로그). 400 `VALIDATION_ERROR`는 `details.fields = [{ field, code, message }]`이며 `field`는 경로 표기(`charsPerEpisode.max`, `beats[2].purpose`)(03 1.3-4).

### 1.6 페이지네이션
| 방식 | 쓰는 곳 | 요청 | 응답 |
|---|---|---|---|
| 커서(기본) | 프로젝트 목록, 버전 목록, 보고서·승인 이력, 회차 조정 이력, 설정 사전 | `?limit=50&cursor=<opaque>` (limit 1~100, 기본 50) | `{ items: [...], nextCursor: string \| null }` |
| 페이지 번호 | 회차 목록(FR-201: "진행 중 회차가 있는 페이지로 이동"이 필요) | `?page=1`(1부터), 크기 50 고정. `page` 생략 시 서버가 진행 중 회차(없으면 `lockedCount + 1`화)가 든 페이지를 고른다 | `{ items, page, pageSize: 50, totalItems, totalPages, focusNumber }` |

- 커서는 정렬 키(예: `created_at`, `id`)를 base64url로 인코딩한 불투명 문자열이다. 클라이언트는 해석하지 않는다. 변조·형식 오류 커서 → 400 `VALIDATION_ERROR`(`field = "cursor"`)(D-111).
- 정렬은 엔드포인트마다 고정(표에 명시). 임의 정렬 파라미터는 두지 않는다.

### 1.7 멱등성 키
- **대상**: 202를 돌려주는 작업 시작 엔드포인트 전부와 `POST /api/projects`, `POST …/plan-revisions/{id}/revert`.
- **방식**: 선택 헤더 `Idempotency-Key: <UUID>`. 서버는 Redis `nowrite:idem:{ownerId}:{key}`에 `{ requestHash, status, body }`를 24시간 저장한다(D-108).
  - 같은 키 + 같은 요청(메서드·경로·정규화 본문 SHA-256) → 저장된 응답을 그대로 재전송(헤더 `Idempotent-Replayed: true`). 새 작업·버전을 만들지 않는다.
  - 같은 키 + 다른 요청 → 422 `IDEMPOTENCY_KEY_REUSED`.
  - 첫 요청이 아직 처리 중 → 409 `IDEMPOTENCY_IN_PROGRESS`(클라이언트는 1초 뒤 재시도).
  - 2xx 응답만 저장한다. 4xx·5xx는 저장하지 않아 같은 키로 다시 시도할 수 있다.
- 키가 없어도 동작은 안전하다. 같은 대상의 두 번째 요청은 `G-NOJOB`(DB 부분 유일 인덱스 `jobs_active_target_uq`, D-96)이 409로 막는다. 멱등성 키는 "네트워크 재시도에서 409 대신 원래 202를 받게" 하는 편의 장치다.
- 클라이언트 규칙: 버튼 클릭 1회마다 새 키를 만들고, 같은 클릭의 자동 재시도에는 같은 키를 쓴다.

### 1.8 동시 편집 충돌(낙관적 잠금)
- 편집 저장·되돌리기(`PUT …/content`, `PUT …/beats`, `PUT …/body`, `POST …/revert`)는 선택 필드 `baseVersionId`(편집을 시작한 버전)를 받는다. 값이 있고 대상의 현재 버전과 다르면 409 `VERSION_CONFLICT`(`details = { currentVersionId, currentVersionNo }`)로 거절한다(D-109).
- 클라이언트(에디터)는 항상 `baseVersionId`를 보낸다. 다른 탭에서 저장했거나 AI 결과가 들어온 경우 사용자에게 "다른 곳에서 새 버전이 저장되었습니다. 비교 후 다시 저장하세요"와 diff 진입점(05 FR-373)을 보여 준다.
- 이 검사는 1.4의 4단계(상태 허용) 다음, 5단계 가드 앞에서 한다.

### 1.9 공통 객체
```ts
// src/server/domain/common/api-schemas.ts (클라이언트와 공유)
export const ApiError = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.record(z.string(), z.unknown()).optional(), requestId: z.string() }),
});
export const TargetRef = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project'), id: z.uuid() }),
  z.object({ type: z.literal('document'), id: z.uuid(), docType: DocumentType }),
  z.object({ type: z.literal('document_version'), id: z.uuid(), docType: DocumentType }),
  z.object({ type: z.literal('episode'), id: z.uuid(), episodeNumber: z.int() }),
  z.object({ type: z.literal('episode_version'), id: z.uuid(), episodeNumber: z.int() }),
  z.object({ type: z.literal('plan_revision'), id: z.uuid() }),
]);
export const JobSummary = z.object({
  id: z.uuid(), type: JobType, status: JobStatus, target: TargetRef,
  progress: z.object({ stage: z.string(), percent: z.number().nullable(), done: z.int().optional(), total: z.int().optional(), outputChars: z.int().optional() }).nullable(),
  createdAt: z.iso.datetime(), startedAt: z.iso.datetime().nullable(),
  cancelRequested: z.boolean(),
  mode: z.enum(['generate', 'revise', 'full', 'beat']).nullable(),   // payload.mode(document_generation·episode_generation), 그 외 null(D-157)
});
export const DerivedVerdict = z.enum(['not_checked', 'checking', 'pass', 'warn', 'block']); // 02 6.2
export const DisabledReason = z.object({ code: z.string(), message: z.string() });
export const WritingGate = z.object({
  open: z.boolean(),
  blockingDocuments: z.array(z.object({                              // 03 FR-151, 위상 순서(D-617)
    type: DocumentType, status: DocumentStatus, staleReason: StaleReason.optional(), // stale일 때만
  })),
});
```
- `allowedActions`(문서·회차·회차 조정 조회 응답): 지금 가드를 모두 통과하는 행위 이름 배열과, 통과하지 못한 행위별 `disabledReasons: Record<action, DisabledReason>`. `code`는 그 행위를 실제로 요청했을 때 받을 에러 코드와 같다. 서버는 요청 때 가드를 다시 평가한다(02 6.3).

---

## 2. 엔드포인트 목록

"작업"열이 202인 엔드포인트는 `jobs` 행을 만들고 커밋 후 큐에 등록한다. "전이"는 02 전이 ID.

### 2.1 인증·시스템
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| A-01 | POST | `/api/auth/login` | 로그인 | 200 | — |
| A-02 | POST | `/api/auth/logout` | 로그아웃(세션 삭제) | 204 | — |
| A-03 | GET | `/api/auth/session` | 세션 확인(SSE 오류 시 만료 판별용) | 200 | — |
| A-04 | GET | `/api/health` | DB·Redis 연결·워커 하트비트 확인(인증 없음, 12-nfr 8.2) | 200 / 503 | — |
| A-05 | GET | `/api/usage/summary` | 사용량·추정 비용 집계(NFR-206, 12-nfr 3.6, D-167) | 200 | — |
| A-06 | GET | `/api/ops/metrics` | 운영 지표(NFR-703, 12-nfr 8.4, D-167) | 200 | — |

### 2.2 프로젝트
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| P-01 | POST | `/api/projects` | 프로젝트 생성(FR-103) | 201 | TD-00, TE-00 |
| P-02 | GET | `/api/projects` | 목록(FR-104). `?archived=false&limit&cursor`, `updated_at` 내림차순 | 200 | — |
| P-03 | GET | `/api/projects/{projectId}` | 조회·문서 보드 데이터(FR-105, FR-150, FR-151) | 200 | — |
| P-04 | PATCH | `/api/projects/{projectId}` | 설정 변경·총 회차 사전 변경(FR-106, FR-107) | 200 | TD-14, TE-00/TE-20 준용 |
| P-05 | POST | `/api/projects/{projectId}/archive` | 보관(FR-108) | 200 | — |
| P-06 | POST | `/api/projects/{projectId}/unarchive` | 보관 해제(FR-108) | 200 | — |
| P-07 | POST | `/api/input-filter/preview` | 프로젝트 생성 전 입력 필터 L1 미리보기(FR-411) | 200 | — |
| P-08 | POST | `/api/projects/{projectId}/input-filter/preview` | 프로젝트 맥락 입력 필터 L1 미리보기(FR-411) | 200 | — |
| P-09 | PUT | `/api/projects/{projectId}/input-filter/dismissal` | 입력 필터 경고 숨기기(FR-412, D-156) | 200 | — |

### 2.3 기획 문서
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| D-01 | GET | `/api/projects/{projectId}/documents` | 6종 요약(보드 카드) | 200 | — |
| D-02 | GET | `/api/projects/{projectId}/documents/{docType}` | 에디터 데이터(현재 버전 전문·구조 경고·판정·stale·`allowedActions`) | 200 | — |
| D-03 | POST | `…/documents/{docType}/generate` | AI 생성·전체 재생성·AI 수정 요청(FR-121, FR-122, FR-341, FR-342) | 202 | TD-01 |
| D-04 | PUT | `…/documents/{docType}/content` | 직접 편집 저장(FR-124) | 200 | TD-05 |
| D-05 | GET | `…/documents/{docType}/versions` | 버전 목록(FR-126). `versionNo` 내림차순 | 200 | — |
| D-06 | GET | `…/documents/{docType}/versions/{versionId}` | 버전 원문(diff 입력, FR-371) | 200 | — |
| D-07 | POST | `…/documents/{docType}/revert` | 이전 버전으로 되돌리기(FR-126, FR-361) | 200 | TD-05 |
| D-08 | POST | `…/documents/{docType}/submit` | 검토 요청(FR-127) | 202 | TD-06 |
| D-09 | POST | `…/documents/{docType}/reconfirm` | 내용 유지 재확인(FR-142) | 202 | TD-07 |
| D-10 | POST | `…/documents/{docType}/approve` | 승인(FR-130, FR-461) | 200 | TD-11 (+TD-13, TE-18) |
| D-11 | POST | `…/documents/{docType}/request-changes` | 수정 요청(FR-131) | 200 | TD-12 |
| D-12 | GET | `…/documents/{docType}/approvals` | 문서 승인 이력(FR-132). 최신순 | 200 | — |
| D-13 | GET | `/api/projects/{projectId}/dictionary` | 설정 사전 검색(FR-161) | 200 | — |

### 2.4 회차
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| E-01 | GET | `/api/projects/{projectId}/episodes` | 회차 목록(FR-201) | 200 | — |
| E-02 | GET | `…/episodes/{n}` | 회차 에디터 데이터(FR-202, FR-204) | 200 | — |
| E-03 | POST | `…/episodes/{n}/beats/generate` | 비트 생성·재생성(FR-211) | 202 | TE-01 |
| E-04 | PUT | `…/episodes/{n}/beats` | 비트 편집 저장(FR-212) | 200 | TE-05 |
| E-05 | POST | `…/episodes/{n}/beats/approve` | 비트 승인(FR-213) | 200 | TE-06 |
| E-06 | POST | `…/episodes/{n}/beats/reopen` | 비트 다시 열기(FR-243) | 200 | TE-16 |
| E-07 | GET | `…/episodes/{n}/beats/versions` | 비트 버전 목록 | 200 | — |
| E-08 | GET | `…/episodes/{n}/beats/versions/{versionId}` | 비트 버전 원문(FR-371) | 200 | — |
| E-09 | POST | `…/episodes/{n}/body/generate` | 본문 생성 시작(FR-220) | 202 | TE-07 |
| E-10 | POST | `…/episodes/{n}/body/regenerate` | 전체·비트 단위 재생성(FR-241, FR-242) | 202 | TE-08 |
| E-11 | PUT | `…/episodes/{n}/body` | 본문 직접 편집 저장(FR-240) | 200 | TE-14 |
| E-12 | POST | `…/episodes/{n}/body/revert` | 본문 되돌리기(FR-245) | 200 | TE-14(`source=revert`) |
| E-13 | POST | `…/episodes/{n}/body/submit-check` | 재검사 제출(FR-244) | 202 | TE-15 |
| E-14 | GET | `…/episodes/{n}/body/versions` | 본문 버전 목록(FR-245) | 200 | — |
| E-15 | GET | `…/episodes/{n}/body/versions/{versionId}` | 본문 버전 원문·검사 결과·`contextManifest`(FR-221, FR-371) | 200 | — |
| E-16 | POST | `…/episodes/{n}/lock` | 확정(FR-250, FR-461) | 200 | TE-17 |
| E-17 | POST | `…/episodes/{n}/story-state/retry` | 요약·상태 기록 재실행(FR-254) | 202 | (02 5.4) |
| E-18 | GET | `/api/projects/{projectId}/story-state` | 상태 기록 뷰어(FR-260~262). `?asOf=` | 200 | — |
| E-19 | GET | `/api/projects/{projectId}/story-state/characters/{entryId}/history` | 인물 회차별 변화 이력(FR-260 상세 패널) | 200 | — |
| E-20 | GET | `…/episodes/{n}/summary` | 회차 요약·`stateDelta`(FR-252, FR-260 팝오버) | 200 | — |

### 2.5 회차 조정
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| R-01 | GET | `/api/projects/{projectId}/plan-revisions/preview` | 미리보기(FR-304). `?newTotal=` | 200 | — |
| R-02 | POST | `/api/projects/{projectId}/plan-revisions` | 조정 요청(FR-303) | 202 | TP-00 |
| R-03 | GET | `/api/projects/{projectId}/plan-revisions` | 이력(FR-351). `?status=&limit&cursor`, 요청 시각 내림차순 | 200 | — |
| R-04 | GET | `…/plan-revisions/{revisionId}` | 상세·비교 데이터(FR-350, FR-352) | 200 | — |
| R-05 | POST | `…/plan-revisions/{revisionId}/approve` | 승인(FR-331) | 200 | TP-03 (+TD-15, TE-00/19/20) |
| R-06 | POST | `…/plan-revisions/{revisionId}/reject` | 거절(FR-332) | 200 | TP-04 |
| R-07 | POST | `…/plan-revisions/{revisionId}/revert` | 되돌리기 조정 생성(FR-360) | 201 | TP-05 |

### 2.6 저작권·검토 기록
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| C-01 | GET | `/api/projects/{projectId}/copyright-reports` | 보고서 목록(FR-480 탭 1). `created_at` 내림차순 | 200 | — |
| C-02 | GET | `/api/copyright-reports/{reportId}` | 보고서 상세(FR-470, FR-472, FR-480) | 200 | — |
| C-03 | GET | `/api/projects/{projectId}/approvals` | 승인 이력(FR-480 탭 2). 최신순 | 200 | — |
| C-04 | GET | `/api/projects/{projectId}/copyright-settings` | 기준값·변경 이력(FR-442, FR-480 탭 3) | 200 | — |
| C-05 | PATCH | `/api/projects/{projectId}/copyright-settings` | 기준값 변경(FR-442) | 200 | — |
| C-06 | POST | `/api/projects/{projectId}/copyright-reports/verify-chain` | 무결성 검증(FR-471-4) | 200 | — |
| C-07 | GET | `/api/projects/{projectId}/review-log/summary` | 검토 기록 상단 요약(FR-480, KPI-4·5) | 200 | — |
| C-08 | POST | `/api/projects/{projectId}/review-log/exports` | 내보내기 요청(FR-481) | 202 | — |
| C-09 | GET | `/api/projects/{projectId}/review-log/exports/{exportId}` | 내보내기 상태 | 200 | — |
| C-10 | GET | `/api/projects/{projectId}/review-log/exports/{exportId}/download` | 파일 다운로드 | 200 / 410 | — |

### 2.7 작업·이벤트
| # | 메서드 | 경로 | 설명 | 성공 | 전이 |
|---|---|---|---|---|---|
| J-01 | GET | `/api/jobs/{jobId}` | 작업 단건 조회 | 200 | — |
| J-02 | GET | `/api/projects/{projectId}/jobs` | 프로젝트 작업 목록. `?active=true&type=&limit&cursor` | 200 | — |
| J-03 | POST | `/api/jobs/{jobId}/cancel` | 작업 취소(FR-123, FR-223, FR-330) | 202 | TD-04, TD-10, TE-03, TE-10, TE-13, TP-02 |
| S-01 | GET | `/api/projects/{projectId}/events` | SSE 스트림(5장) | 200(`text/event-stream`) | — |

---

## 3. 엔드포인트별 계약

표기: `요청`은 zod 스키마(공유 `schemas.ts`), `응답`은 성공 본문, `에러`는 이 엔드포인트가 낼 수 있는 코드(공통 401·403·500 생략). 문자열 길이는 trim·NFC 후 코드포인트 수(03 1.3-5).

### 3.1 인증·시스템

**A-01 `POST /api/auth/login`**
- 요청: `z.strictObject({ loginId: z.string().min(1).max(100), password: z.string().min(1).max(200) })`
- 응답 200: `{ user: { id, loginId }, expiresAt }` + `Set-Cookie: nowrite_session=…`
- 에러: 400 `VALIDATION_ERROR`, 401 `INVALID_CREDENTIALS`(계정·비밀번호 구별 없이), 429 `TOO_MANY_LOGIN_ATTEMPTS`(`details.retryAfterSec`, 헤더 `Retry-After`)
- 예: `{"loginId":"owner","password":"…"}` → `200 {"user":{"id":"0194…","loginId":"owner"},"expiresAt":"2027-01-04T05:00:00.000Z"}`

**A-02 `POST /api/auth/logout`** — 요청 본문 없음. 204, 쿠키 만료. 세션이 이미 없어도 204.

**A-03 `GET /api/auth/session`** — 200 `{ user: { id, loginId }, expiresAt }` / 401 `UNAUTHENTICATED`.

**A-04 `GET /api/health`** — 200 `{ status: "ok" | "degraded", db: true, redis: true, worker: "ok" | "missing", workerHeartbeatAt: iso | null, version }`(워커 하트비트가 없으면 `worker: "missing"`·`status: "degraded"`) / DB·Redis 중 하나라도 연결 불가면 503 `SERVICE_UNAVAILABLE` 에러 봉투(1.5), `details: { db: boolean, redis: boolean }`(6.1, D-260). 인증·Origin 검사 없음.
- `worker`는 Redis 하트비트 키 `nowrite:worker:heartbeat`(TTL 45초, 12-nfr 8.2) 유무다. 워커 하트비트 없음은 `status: "degraded"`지만 HTTP 200을 유지하고, DB·Redis 오류만 503이다. 프로젝트 레이아웃이 60초마다 호출해 `worker = "missing"`이면 워커 응답 없음 배너를 띄운다(NFR-701).

**A-05 `GET /api/usage/summary`** (NFR-206, 12-nfr 3.6, D-167)
- 쿼리: `from`·`to`(날짜 `YYYY-MM-DD`, KST 기준, 기본 이번 달), `groupBy: "project" | "jobType" | "model" | "day"`. `from > to` → 400.
- 응답 200: `{ totals, rows[], cacheReadRatio, episodeCost: { p50, p90 }, unpricedJobs, pricingVersions[] }`. 집계는 `jobs.usage` JSONB 합산(07 5.24·09 11.2)이고 `totals`·`rows[]`의 항목은 12-nfr 3.6 "`/usage` 화면 내용"(추정 비용, 입력·출력·캐시 읽기·캐시 쓰기 토큰, 웹 검색 횟수)이다. 비용은 추정값이다.
- 에러: 400 `VALIDATION_ERROR`. 응답 시간은 NFR-101(30일·작업 10,000건 기준).

**A-06 `GET /api/ops/metrics`** (NFR-703, 12-nfr 8.4, D-167)
- 쿼리: `range: "24h" | "7d" | "30d" = "7d"`.
- 응답 200: `{ range, metrics }`. `metrics`는 12-nfr 8.4 표의 지표 14개(작업 수·성공률 ~ 마지막 무결성 검증·백업)이며, 6·7번(큐 상태·마지막 하트비트)은 A-04와 같은 Redis 하트비트에서 읽는다. 요청 시 SQL로 계산하고 60초 캐시, 표본 20건 미만 지표는 "보류"로 표시한다(12-nfr 0.3).
- 에러: 400 `VALIDATION_ERROR`.

### 3.2 프로젝트

**P-01 `POST /api/projects`** (FR-101~103)
```ts
export const CreateProjectBody = z.strictObject({
  title: z.string().max(100).optional(),                 // 생략·빈 값 → "제목 미정 YYYY-MM-DD"(KST)
  genreTemplate: z.enum(GENRE_TEMPLATES),
  keywords: z.array(z.string().min(1).max(30).refine(s => !s.includes(','))).min(1).max(10),
  totalEpisodes: z.int().min(1).max(500).default(100),
  charsPerEpisode: z.strictObject({ min: z.int().min(1000).max(20000), max: z.int().min(1000).max(20000) })
    .refine(v => v.min <= v.max, { path: ['max'] }).default({ min: 5000, max: 6000 }),
  lengthTolerance: z.int().min(0).max(30).default(10),
  forbiddenElements: z.array(z.string().min(1).max(100)).max(30).default([]),
  ideaMemo: z.string().max(2000).default(''),
});
```
- 응답 201: `{ project: Project, inputFilterJobId }`. `Location: /api/projects/{id}`
- 에러: 400 `VALIDATION_ERROR`, 422 `IDEMPOTENCY_KEY_REUSED`
- 예: `{"genreTemplate":"wuxia","keywords":["회귀","복수"],"totalEpisodes":120}` → 201, 문서 6개 `draft`, 회차 120개 `pending`

`Project` 객체(P-01·P-03·P-04 공통):
```ts
export const Project = z.object({
  id: z.uuid(), title: z.string(), genreTemplate: GenreTemplate, keywords: z.array(z.string()),
  totalEpisodes: z.int(), charsPerEpisode: z.object({ min: z.int(), max: z.int() }), lengthTolerance: z.int(),
  allowedCharRange: z.object({ min: z.int(), max: z.int() }),   // D-57 계산값
  forbiddenElements: z.array(z.string()), ideaMemo: z.string(),
  settingsRev: z.int(), archivedAt: z.iso.datetime().nullable(),
  lockedCount: z.int(), writingGate: WritingGate,
  documents: z.array(DocumentSummary).length(6),                // ①~⑥ 순서 고정(AC-105-2)
  activePlanRevision: z.object({ id: z.uuid(), status: z.enum(['generating', 'proposed']), newTotal: z.int() }).nullable(),
  storyState: z.object({ asOfEpisode: z.int(), pendingFor: z.int().nullable(), failed: z.object({ episodeNumber: z.int(), jobId: z.uuid(), message: z.string() }).nullable() }),
  inputFilter: z.object({ verdict: z.enum(['pass', 'warn']).nullable(), jobStatus: JobStatus.nullable(), findingCount: z.int(), reportId: z.uuid().nullable(),
    dismissed: z.boolean(),                                    // 최신 project_input 보고서 ID = input_filter_dismissed_report_id(07 5.3, D-156)
    firstFinding: z.object({ name: z.string(), field: z.string().nullable() }).nullable() }),   // 보드 배너 "‘{name}’({field 라벨}) 외 n−1건"용 ordinal 최소 발견(06 FR-412, D-745)
  usage: z.object({ monthUsd: z.number(), totalUsd: z.number() }),   // 이번 달(KST)·전체 추정 비용(12-nfr 3.6, D-167)
  activeJobCount: z.int(), createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
```

**P-02 `GET /api/projects`** — 쿼리 `archived: boolean = false`, `limit`, `cursor`. 응답 `{ items: ProjectCard[], nextCursor }`. `ProjectCard` = `{ id, title, genreTemplate, totalEpisodes, lockedCount, approvedDocumentCount, gateLabel: "writable" | "planning" | "paused", activeJobCount, updatedAt, archivedAt }`(FR-104 카드 항목).

**P-03 `GET /api/projects/{projectId}`** — 응답 `{ project: Project }`(보드 머리글 비용 요약은 `project.usage`, 12-nfr 3.6). 에러 404 `PROJECT_NOT_FOUND`. 보관 프로젝트도 200.

**P-04 `PATCH /api/projects/{projectId}`** (FR-106, FR-107)
- 요청: `CreateProjectBody`의 모든 필드를 `.partial()`, 최소 1개 필드. `baseSettingsRev?: int`(보내면 현재 `settingsRev`와 다를 때 409 `VERSION_CONFLICT`).
- 처리: ① 입력 필드(`genreTemplate`·`keywords`·`forbiddenElements`·`ideaMemo`)가 실제로 바뀌면 `settingsRev + 1`, ①이 `approved`면 TD-14, 커밋 후 `input_filter` 재등록. ② `totalEpisodes`는 FR-107 조건에서만.
- 응답 200: `{ project, changed: boolean, staleDocuments: DocumentType[], inputFilterJobId: uuid | null, episodeRows: { added: {from,to} | null, deleted: {from,to} | null } }`. 실제로 바뀐 필드가 없으면 `changed: false`(D-53, D-711).
- 에러: 400 `VALIDATION_ERROR`, 404 `PROJECT_NOT_FOUND`, 409 `PROJECT_ARCHIVED`, 409 `VERSION_CONFLICT`, 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`(④⑤ 중 버전 있음 또는 ④⑤ 활성 작업)
- 가드 대응: `totalEpisodes` 변경 = FR-107 허용 조건 → 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`. TD-14는 시스템 전이라 사용자 가드 없음.

**P-05 `POST …/archive`** — 본문 없음. 가드: 활성 작업 없음 ∧ `generating` 조정 없음 → 409 `PROJECT_HAS_ACTIVE_JOBS`(`details.jobs = [{ id, type }]`). 이미 보관됨 → 200(변화 없음, `changed: false`). 응답 `{ project, changed }`.

**P-06 `POST …/unarchive`** — 본문 없음. 응답 `{ project, changed }`. 보관 아님 → 200 `changed: false`. 1.4의 2단계(보관 확인)를 적용하지 않는 유일한 상태 변경.

**P-07 / P-08 `POST …/input-filter/preview`** (FR-411 L1, 동기·LLM 없음)
- 요청: `z.strictObject({ text: z.string().max(4000) })`
- 응답 200: `{ findings: [{ start, end, kind: "author" | "work" | "character" | "comparison_pattern", name, patternId? }] }`
- 에러: 400, 404(P-08만). 보관 프로젝트에서도 허용(쓰기 아님).

**P-09 `PUT …/input-filter/dismissal`** (FR-412, D-156)
- 요청: `z.strictObject({ reportId: z.uuid() })`
- 처리: `projects.input_filter_dismissed_report_id = reportId`(07 5.3). 같은 값이면 변화 없음. 입력이 바뀌어 새 `project_input` 보고서가 생기면 `inputFilter.dismissed`는 자동으로 false가 된다(파생 값).
- 응답 200: `{ project }`
- 에러: 400 `VALIDATION_ERROR`, 404 `PROJECT_NOT_FOUND`, 409 `PROJECT_ARCHIVED`, 422 `INPUT_FILTER_REPORT_INVALID`(같은 프로젝트의 `target_type = 'project_input'` 보고서가 아님, 07 5.3)

### 3.3 기획 문서

`DocumentSummary`(보드 카드, FR-150):
```ts
export const DocumentSummary = z.object({
  id: z.uuid(), type: DocumentType, status: DocumentStatus,
  currentVersionNo: z.int().nullable(), approvedVersionNo: z.int().nullable(),
  verdict: DerivedVerdict, stale: StaleInfo.nullable(),
  activeJob: JobSummary.nullable(), dependencies: z.array(z.object({ type: DocumentType, status: DocumentStatus })),
  structureWarningCount: z.int(),                  // 현재 버전 structureWarnings 수(D-02와 같은 값, 버전 없으면 0, D-157)
  nextAction: z.enum(['generate', 'continue_edit', 'submit', 'wait_check', 'review', 'resolve_block', 'resolve_stale', 'none']),
  updatedAt: z.iso.datetime(),
});
export const StaleInfo = z.object({
  reason: StaleReason,
  source: z.discriminatedUnion('kind', [           // D-102: 2개 컬럼을 하나로 합친다
    z.object({ kind: z.literal('document'), docType: DocumentType }),
    z.object({ kind: z.literal('plan_revision'), revisionId: z.uuid() }),
    z.object({ kind: z.literal('project_settings'), settingsRev: z.int() }),
  ]),
  reconfirmAllowed: z.boolean(),
});
```

**D-02 `GET …/documents/{docType}`** — 응답:
```ts
{ document: DocumentSummary & {
    currentVersion: DocumentVersion | null,        // 전문 포함
    basis: Record<string, string | number>,        // 02 2.2
    basisFresh: boolean,                           // G-BASIS 결과
    structureWarnings: [{ code, section?, message }],   // FR-110~116 (경고만, D-47)
    latestReport: ReportSummary | null,            // 현재 버전 대상
    approvalImpact: { propagates: boolean, staleDocuments: DocumentType[], resetEpisode: number | null },   // 03 FR-130 승인 영향 미리보기(D-157)
    allowedActions: DocumentAction[], disabledReasons: Record<DocumentAction, DisabledReason>,
  } }
// DocumentAction = 'generate' | 'revise' | 'edit' | 'revert' | 'submit' | 'reconfirm' | 'approve' | 'request_changes' | 'cancel_job'
// DocumentVersion = { id, versionNo, content, contentHash, charCount, createdBy, source, revertedFromVersionId, basisSnapshot, inputFilterResult, jobId, createdAt }
```
에러: 404 `PROJECT_NOT_FOUND`, 400(잘못된 `docType`).

**D-03 `POST …/documents/{docType}/generate`** (TD-01)
```ts
export const GenerateDocumentBody = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('generate'), instruction: z.string().max(4000).optional() }),   // FR-121
  z.strictObject({ mode: z.literal('revise'), instruction: z.string().min(1).max(4000) }),         // FR-122
]);
```
- 응답 202: `{ jobId, documentId }`
- 가드(순서): 404 → 409 `PROJECT_ARCHIVED` → `G-NOJOB` 409 `JOB_ALREADY_RUNNING` → `G-DEPS` 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`(`details.documents`) → (revise) 현재 버전 없음 422 `CONTENT_EMPTY`
- 비고: ④ `stale_reason = plan_revision`이면 서버가 `stale_source`의 조정으로 "남은 구간 재구성" 맥락을 붙인다(FR-341·342, 요청 형식 동일). `blocked` 대상이면 최신 `block` 보고서 ID를 payload `avoidReportId`로 고정(D-89).
- 예: `{"mode":"revise","instruction":"주인공의 결핍을 더 구체적으로"}` → `202 {"jobId":"0194…","documentId":"0194…"}`

**D-04 `PUT …/documents/{docType}/content`** (TD-05 `human_edit_saved`)
- 요청: `z.strictObject({ content: z.string().max(200000), baseVersionId: z.uuid().optional() })`
- 응답 200: `{ changed: true, document: DocumentSummary, version: { id, versionNo }, structureWarnings: [{ code, section?, message }] }` 또는 `{ changed: false, document }`(D-53). `structureWarnings`는 새 버전의 FR-110 구조 검사 결과다(03 FR-124 "저장 응답에 구조 검사 경고 포함", D-716)
- 가드: 404 → 409 `PROJECT_ARCHIVED` → `G-NOJOB` 409 `JOB_ALREADY_RUNNING` → 409 `VERSION_CONFLICT` → 길이 400 `VALIDATION_ERROR`
- 비고: 허용 상태 `draft`/`in_review`/`approved`/`blocked`/`stale`. `copyright_check`는 검사 작업이 활성이므로 `G-NOJOB`에서 걸린다(02 2.3).

**D-05 `GET …/versions`** — `{ items: [{ id, versionNo, createdBy, source, charCount, contentHash, verdict: "pass"|"warn"|"block"|null, isApproved, instruction: string | null, createdAt }], nextCursor }`. `instruction`은 `document_versions.instruction`(AI 요청 지시문, 07)이며 AI 수정 패널 말풍선에 쓴다(D-157).

**D-06 `GET …/versions/{versionId}`** — `{ version: DocumentVersion }`. 다른 문서·프로젝트 버전 → 404 `DOCUMENT_VERSION_NOT_FOUND`(AC-371-2).

**D-07 `POST …/revert`** (TD-05 `reverted`)
- 요청: `z.strictObject({ versionId: z.uuid(), baseVersionId: z.uuid().optional() })`
- 응답: D-04와 같음(새 버전 `source = revert`, `revertedFromVersionId`, `createdBy`는 원본 값 복사 D-54)
- 가드: 404(`DOCUMENT_VERSION_NOT_FOUND` 포함) → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 409 `VERSION_CONFLICT`

**D-08 `POST …/submit`** (TD-06) — 본문 없음(`{}` 허용).
- 응답 202: `{ jobId, document: DocumentSummary }`(상태 `copyright_check`)
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `draft` 409 `DOCUMENT_INVALID_TRANSITION` → `G-NONEMPTY` 422 `CONTENT_EMPTY` → `G-DEPS` 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED` → `G-NOT-BLOCKED-HASH` 422 `BLOCKED_CONTENT_UNCHANGED`

**D-09 `POST …/reconfirm`** (TD-07) — 본문 없음.
- 응답 202: `{ jobId, document }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `stale` 409 `DOCUMENT_INVALID_TRANSITION` → `stale_reason = plan_revision` 422 `RECONFIRM_NOT_ALLOWED` → `G-DEPS` 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`

**D-10 `POST …/approve`** (TD-11)
- 요청: `z.strictObject({ reason: z.string().max(2000).optional(), reportId: z.uuid().optional() })`. `reportId`는 클라이언트가 본 최신 보고서. 보내면 서버의 최신 보고서와 다를 때 409 `VERSION_CONFLICT`(사용자가 보지 않은 판정으로 승인하는 것 방지)(D-109).
- 응답 200:
```json
{ "document": { "type": "worldbuilding", "status": "approved", "approvedVersionNo": 4 },
  "approval": { "id": "…", "decision": "approve", "reason": "일반 명사 조합이라 고유성이 낮음을 확인함", "copyrightReportId": "…" },
  "impact": { "contentChanged": true,
              "staleDocuments": ["characters", "arc_structure", "episode_outline", "style_guide"],
              "resetEpisodes": [{ "number": 12, "from": "in_review" }],
              "dictionaryUpdated": true,
              "writingGate": { "open": false, "blockingDocuments": [{ "type": "characters", "status": "stale", "staleReason": "upstream_changed" }, …] } } }
```
- 가드: 404 → 409 `PROJECT_ARCHIVED` → `G-NOJOB` 409 `JOB_ALREADY_RUNNING` → `G-NO-EPISODE-JOB` 409 `EPISODE_JOB_RUNNING` → 상태(`blocked` 422 `COPYRIGHT_BLOCKED`, 그 외 ≠ `in_review` 409 `DOCUMENT_INVALID_TRANSITION`) → 409 `VERSION_CONFLICT`(`reportId` 불일치) → `G-REPORT` 422 `COPYRIGHT_REPORT_MISSING`/`COPYRIGHT_BLOCKED` → `G-REASON` 422 `WARN_REASON_REQUIRED`(`details = { minLength: 10, actualLength }`) → `G-DEPS` 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED` → `G-BASIS` 422 `DOCUMENT_BASIS_OUTDATED`(`details.outdated = [{ type, basisVersionId, currentApprovedVersionId }]`, ①은 `[{ type: "project_brief", basisSettingsRev, currentSettingsRev }]`, D-724)

**D-11 `POST …/request-changes`** (TD-12)
- 요청: `z.strictObject({ reason: z.string().max(2000).optional() })`
- 응답 200: `{ document, approval }`(decision `request_changes`)
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `in_review` 409 `DOCUMENT_INVALID_TRANSITION`

**D-12 `GET …/approvals`** — `{ items: [{ id, decision, versionNo, reason, report: { id, verdict } | null, approver, createdAt }], nextCursor }`.

**D-13 `GET …/dictionary`** (FR-161)
- 쿼리: `q?: string(1~50)`, `kind?: DictionaryEntryKind`, `role?: "main" | "supporting" | "other"`, `limit`(≤50), `cursor`(빈 검색어일 때만)
- 응답: `{ items: [{ id, name, aliases, kind, role, description, matchRank: 1|2|3|4|null, source: { docType, versionNo, section, stale: boolean } }], nextCursor, truncated: boolean }`
- 에러: 400(`q` 51자 등), 404

### 3.4 회차

`EpisodeRow`(목록, FR-201 열): `{ id, number, title, status, beatCount, charCount, lengthStatus: "within"|"below"|"above"|null, consistency: { high, medium, low } | null, verdict: DerivedVerdict | null, activeJob: JobSummary | null, lockedAt, nextAction: EpisodeNextAction, discarded: boolean }`
- `EpisodeNextAction` = `'cancel' | 'read' | 'read_discarded' | 'none' | 'paused' | 'wait_story_state' | 'generate_beats' | 'review_beats' | 'generate_body' | 'review' | 'fix_recheck' | 'resolve_block'`(12값, 04 FR-201 "다음 행동" 표의 행 순서, D-157). `cancel` = 활성 작업 있음("진행 중…" + "취소"), `none` = 진행 순서가 아닌 `pending`("—"), `paused` = 집필 게이트 닫힘

**E-01 `GET …/episodes`** — 쿼리 `page?`, `filter: "all" | "locked" | "unlocked" = "all"`, `includeDiscarded: boolean = false`. 응답 `{ items: EpisodeRow[], page, pageSize, totalItems, totalPages, focusNumber, summary: { lockedCount, totalEpisodes, lockedCharSum, writingGate, storyState, activePlanRevision, overdueForeshadowingCount } }`.

**E-02 `GET …/episodes/{n}`** — 쿼리 `includeDiscarded?: boolean`, `episodeId?: uuid`(폐기 회차 조회). 응답(FR-202):
```ts
{ episode: { id, number, status, preJobStatus, lockedAt, lockedVersionId, title, resetReason, discarded },
  beats: { versionId, versionNo, beats: Beat[], warnings: BeatWarning[], basisSnapshot, approvedAt } | null,
  body: { versionId, versionNo, segments: string[], charCount, createdBy, source,
          length: LengthResult, consistency: ConsistencyResult | null,
          verdict: DerivedVerdict, latestReport: ReportSummary | null } | null,
  outline: { found: boolean, text: string | null },    // ⑤ n화 항목(D-62 outline_missing)
  writingGate: WritingGate, storyStateReady: boolean, activeJob: JobSummary | null,
  allowedActions: EpisodeAction[], disabledReasons: Record<EpisodeAction, DisabledReason> }
// EpisodeAction = 'generate_beats' | 'edit_beats' | 'approve_beats' | 'start_generation' | 'regenerate_full'
//   | 'regenerate_beat' | 'edit_body' | 'revert_body' | 'submit_check' | 'reopen_beats' | 'lock' | 'cancel_job' | 'retry_story_state'
```
에러: 404 `EPISODE_NOT_FOUND`(AC-202-1).

`Beat`(FR-210, D-60):
```ts
export const Beat = z.strictObject({
  index: z.int().optional(),                       // 서버가 1..k로 다시 매김
  title: z.string().max(40).default(''),
  purpose: z.string().min(1).max(200),
  characters: z.array(z.string().min(1).max(30)).min(1).max(10),
  summary: z.string().min(1).max(500),
  location: z.string().max(50).default(''),
  timeHint: z.string().max(50).default(''),
  targetChars: z.int().min(300).max(10000).optional(),
  foreshadowing: z.strictObject({ plant: z.array(ForeshadowId).max(10), resolve: z.array(ForeshadowId).max(10) }).optional(),
});
```

**E-03 `POST …/beats/generate`** (TE-01)
- 요청: `z.strictObject({ instruction: z.string().max(4000).optional() })`
- 응답 202: `{ jobId, episodeId }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → `G-NOJOB` 409 → 상태 ∉ {`pending`,`beats_draft`,`beats_approved`} 409 `EPISODE_INVALID_TRANSITION` → `G-GATE` 422 `WRITING_GATE_CLOSED` → `G-ORDER` 422 `EPISODE_ORDER_VIOLATION`(`details = { requiredLockedNumber: n-1 }`) → `G-STATE-READY` 422 `STORY_STATE_NOT_READY`(`details = { episodeNumber: n-1 }`)

**E-04 `PUT …/beats`** (TE-05)
- 요청: `z.strictObject({ beats: z.array(Beat).min(1).max(10), baseVersionId: z.uuid().optional() })`
- 응답 200: `{ changed, episode, beats: { versionId, versionNo, warnings } }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ∉ {`beats_draft`,`beats_approved`} 409 `EPISODE_INVALID_TRANSITION` → 409 `VERSION_CONFLICT`. 게이트 불필요(02 4.2).

**E-05 `POST …/beats/approve`** (TE-06)
- 요청: `z.strictObject({ reason: z.string().max(2000).optional(), baseVersionId: z.uuid().optional() })`
- 응답 200: `{ episode, approval }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `beats_draft` 409 `EPISODE_INVALID_TRANSITION` → 409 `VERSION_CONFLICT` → `G-GATE` 422 `WRITING_GATE_CLOSED` → `G-BEATS` 422 `BEATS_INVALID`(`details.violations = [{ code: "count" | "field_empty", beatIndex?, field?, actual? }]`, 04 FR-213)

**E-06 `POST …/beats/reopen`** (TE-16) — 본문 없음. 응답 200 `{ episode }`. 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ∉ {`in_review`,`editing`,`blocked`} 409 `EPISODE_INVALID_TRANSITION`.

**E-07 / E-08** — 비트 버전 목록 `{ items: [{ id, versionNo, createdBy, source, beatCount, approved: boolean, createdAt }], nextCursor }`, 단건 `{ version: { id, versionNo, beats, warnings, basisSnapshot, createdBy, source, createdAt } }`. 다른 회차 버전 → 404 `EPISODE_VERSION_NOT_FOUND`.

**E-09 `POST …/body/generate`** (TE-07)
- 요청: `z.strictObject({ instruction: z.string().max(4000).optional() })`
- 응답 202: `{ jobId, episode }`(상태 `generating`, `preJobStatus = beats_approved`)
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `beats_approved` 409 `EPISODE_INVALID_TRANSITION` → `G-GATE` 422 → `G-ORDER` 422 → `G-STATE-READY` 422 → `G-BEATS` 422 `BEATS_INVALID`

**E-10 `POST …/body/regenerate`** (TE-08)
```ts
export const RegenerateBodyBody = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('full'), instruction: z.string().max(4000).optional() }),
  z.strictObject({ mode: z.literal('beat'), beatIndex: z.int().min(1), instruction: z.string().max(4000).optional() }),
]);
```
- 응답 202: `{ jobId, episode }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ∉ {`in_review`,`editing`,`blocked`} 409 `EPISODE_INVALID_TRANSITION` → `G-GATE` 422 → `beatIndex` > 비트 수 400 `VALIDATION_ERROR`(`field = "beatIndex"`)

**E-11 `PUT …/body`** (TE-14)
- 요청: `z.strictObject({ segments: z.array(z.string()).min(1).max(10), baseVersionId: z.uuid().optional() })`. 서버가 `segments.join("\n\n")` ≤ 30,000자를 검사한다.
- 응답 200: `{ changed, episode, body: { versionId, versionNo, charCount, length } }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ∉ {`in_review`,`editing`,`blocked`} 409 `EPISODE_INVALID_TRANSITION`(`locked` 포함, FR-251) → 409 `VERSION_CONFLICT` → 30,000자 초과·`segments.length` ≠ 현재 구간 수 400 `VALIDATION_ERROR`

**E-12 `POST …/body/revert`** (TE-14, D-70)
- 요청: `z.strictObject({ versionId: z.uuid(), baseVersionId: z.uuid().optional() })`
- 응답: E-11과 같음(`source = revert`)
- 가드: E-11과 같고, 마지막에 대상 버전 구간 수 ≠ 현재 비트 수 → 422 `EPISODE_VERSION_INCOMPATIBLE`. 없는 버전 404 `EPISODE_VERSION_NOT_FOUND`.

**E-13 `POST …/body/submit-check`** (TE-15) — 본문 없음.
- 응답 202: `{ jobIds: { copyrightCheck, consistencyCheck }, episode }`(상태 `checking`). `Location`은 저작권 검사 작업.
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `editing` 409 `EPISODE_INVALID_TRANSITION` → `G-GATE` 422 → `G-NONEMPTY` 422 `CONTENT_EMPTY` → `G-NOT-BLOCKED-HASH` 422 `BLOCKED_CONTENT_UNCHANGED`

**E-14 / E-15** — 본문 버전 목록 `{ items: [{ id, versionNo, createdBy, source, charCount, segmentCount, verdict, locked: boolean, createdAt }], nextCursor }`. 단건 `{ version: { id, versionNo, segments, body, charCount, createdBy, source, revertedFromVersionId, beatsVersionId, contextManifest, length, consistency, latestReport, createdAt } }`. 다른 회차 → 404 `EPISODE_VERSION_NOT_FOUND`. 폐기 회차 버전은 `?episodeId=`로 조회.

**E-16 `POST …/lock`** (TE-17)
- 요청: `z.strictObject({ reason: z.string().max(2000).optional(), reportId: z.uuid().optional() })`
- 응답 200: `{ episode: { number, status: "locked", lockedAt, lockedVersionId }, approval, summaryJobId }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → 409 `JOB_ALREADY_RUNNING` → 상태(`blocked` 422 `COPYRIGHT_BLOCKED`, 그 외 ≠ `in_review` 409 `EPISODE_INVALID_TRANSITION`) → 409 `VERSION_CONFLICT`(`reportId`) → `G-GATE` 422 → `G-ORDER` 422 → `G-NONEMPTY` 422 → `G-REPORT` 422 `COPYRIGHT_REPORT_MISSING`/`COPYRIGHT_BLOCKED` → `G-REASON` 422 `WARN_REASON_REQUIRED`
- 비고: 일관성 지적·분량 이탈은 막지 않는다(D-38). 응답 후 클라이언트는 `entity.updated(story_state)`를 기다려 n+1화 버튼을 연다.

**E-17 `POST …/story-state/retry`** (FR-254) — 본문 없음.
- 응답 202: `{ jobId, step: "episode_summary" | "state_extraction" }`
- 가드: 404 → 409 `PROJECT_ARCHIVED` → n화 `episode_summary`/`state_extraction` 활성 작업 409 `JOB_ALREADY_RUNNING` → n화 ≠ `locked` 409 `EPISODE_INVALID_TRANSITION` → 이미 완료 409 `STORY_STATE_ALREADY_UPDATED`

**E-18 `GET …/story-state`** — 쿼리 `asOf?: int(0~lockedCount)`(생략 = 최신). 응답:
```ts
{ asOfEpisode, latestAsOf, derived: boolean,               // as_of 0은 파생(D-67)
  characters: [{ entryId, name, role, status, location, injuries, condition, relations, firstEpisode, lastEpisode, changedFields: string[] }],
  foreshadowing: { summary: { total, resolved, planted, overdue, planned, orphaned },
                   items: [{ id, content, plantPlanned, resolvePlanned, plantedAt, resolvedAt, hints, status: 'resolved'|'overdue_resolve'|'overdue_plant'|'planted'|'planned'|'orphaned' }] },
  facts: [{ id, content, category: 'world'|'plot'|'character'|'secret', revealedAt, knownBy, updatedAt }],
  newTerms: [{ episodeNumber, name, normalizedName, inDictionary: boolean }] }
```
에러: 404 `STORY_STATE_NOT_FOUND`(`asOf` > `lockedCount`, AC-260-3), 400.

**E-19 `GET …/story-state/characters/{entryId}/history`** — `{ items: [{ episodeNumber, changes, evidenceExcerpt }] }`(시간순). 없는 인물 404 `DICTIONARY_ENTRY_NOT_FOUND`.

**E-20 `GET …/episodes/{n}/summary`** — `{ summary: { episodeNumber, headline, summary, stateDelta, createdAt } }`. 요약 없음 404 `EPISODE_SUMMARY_NOT_FOUND`.

### 3.5 회차 조정

**R-01 `GET …/plan-revisions/preview?newTotal=`** — 05 FR-304 응답 형식 그대로. `newTotal` 범위 밖은 400, 가드 위반은 200 + `blockingReason`(에러 코드 문자열). 보관 프로젝트에서도 조회 가능하지만 `blockingReason = "PROJECT_ARCHIVED"`.

**R-02 `POST …/plan-revisions`** (TP-00)
- 요청: `z.strictObject({ newTotal: z.int().min(1).max(500), instruction: z.string().max(2000).optional() })`
- 응답 202: `{ revisionId, jobId }`. `Location: /api/projects/{pid}/plan-revisions/{revisionId}`
- 가드: 400 → 404 → 409 `PROJECT_ARCHIVED` → `newTotal = total` 422 `TOTAL_UNCHANGED` → `newTotal < L` 422 `TOTAL_BELOW_LOCKED_COUNT`(`details = { lockedCount, minAllowed }`) → 진행 중 조정 409 `PLAN_REVISION_IN_PROGRESS`(`details.revisionId`) → ④⑤ 모두 `approved` 아님 422 `PLAN_REVISION_PREREQUISITE`(`details.documents`)
- 비고: 02 TP-00의 가드 순서(②③④⑤)를 그대로 따른다. `G-NO-EPISODE-JOB`은 적용하지 않는다(FR-343).

**R-03 `GET …/plan-revisions`** — `{ items: [{ id, kind, oldTotal, newTotal, status, revertsRevisionId, selectedOption: { id, title } | null, requestedAt, approvedAt, rejectedAt, reason }], nextCursor }`.

**R-04 `GET …/plan-revisions/{revisionId}`** — 응답 `{ revision: PlanRevision, comparison: { basis: { arcStructureVersionId, episodeOutlineVersionId }, result: { arcStructureVersionId: uuid|null, episodeOutlineVersionId: uuid|null }, revertBasis }, allowedActions: ('approve'|'reject'|'revert'|'cancel_job')[], disabledReasons }`. `PlanRevision`은 `07-data-model` 5.16 컬럼의 camelCase + `diff`(05 FR-311·322 형식) + `failure`. 에러 404 `PLAN_REVISION_NOT_FOUND`.

**R-05 `POST …/plan-revisions/{revisionId}/approve`** (TP-03)
- 요청: `z.strictObject({ selectedOptionId: z.string().max(40).optional(), reason: z.string().max(2000).optional() })`
- 응답 200: 05 FR-331 응답 형식 그대로(`revision`, `impact`)
- 가드(05 FR-331 순서): 404 → 409 `PROJECT_ARCHIVED` → `G-NO-EPISODE-JOB` 409 `EPISODE_JOB_RUNNING` → ④⑤ 활성 작업 409 `JOB_ALREADY_RUNNING` → 상태 ≠ `proposed` 409 `PLAN_REVISION_INVALID_TRANSITION` → `newTotal < L` 422 `TOTAL_BELOW_LOCKED_COUNT` → ④⑤ 승인 버전 ≠ `basis` 422 `PLAN_REVISION_OUTDATED` → ④⑤ 상태 ∉ {`approved`,`stale`} 422 `PLAN_REVISION_PREREQUISITE`(D-74) → 옵션 2개 이상인데 `selectedOptionId` 없음·옵션에 없는 값·되돌리기 조정에 값 있음 400 `VALIDATION_ERROR`(`field = "selectedOptionId"`)
- 비고: `selectedOptionId` 검증은 `diff`를 읽어야 하므로 형식 검증(0단계)이 아니라 가드 마지막에 둔다(400 코드는 유지).

**R-06 `POST …/reject`** (TP-04) — 요청 `{ reason?: string(≤2000) }`. 응답 200 `{ revision, approval }`. 가드: 404 → 409 `PROJECT_ARCHIVED` → 상태 ≠ `proposed` 409 `PLAN_REVISION_INVALID_TRANSITION`.

**R-07 `POST …/revert`** (TP-05)
- 요청: `z.strictObject({ instruction: z.string().max(2000).optional() })`
- 응답 201: `{ revision: PlanRevision }`(`status = proposed`, LLM 없음 D-81)
- 가드(D-78): 404 → 409 `PROJECT_ARCHIVED` → R.status ≠ `approved` 409 `PLAN_REVISION_INVALID_TRANSITION` → 최신 승인 조정 아님 409 `PLAN_REVISION_NOT_LATEST`(`details.latestRevisionId`) → `R.oldTotal = total` 422 `TOTAL_UNCHANGED` → `R.oldTotal < L` 422 `TOTAL_BELOW_LOCKED_COUNT` → 진행 중 조정 409 `PLAN_REVISION_IN_PROGRESS` → ④⑤ `approved` 아님 422 `PLAN_REVISION_PREREQUISITE`

### 3.6 저작권·검토 기록

`ReportSummary`: `{ id, verdict, items: [{ itemCode, applicable, verdict }], findingCount: { block, warn, note }, checkCompletedAt, versionId, versionNo }`.

**C-01 `GET …/copyright-reports`** — 쿼리(06 FR-480): `targetType?: "document"|"episode"|"project_input"`, `docTypes?: DocumentType[]`, `episodeFrom?`, `episodeTo?`, `verdicts?: Verdict[]`, `from?`·`to?`(날짜 `YYYY-MM-DD`, KST 기준), `approvedOnly?: boolean`, `warnApprovedOnly?: boolean`, `limit`, `cursor`. 응답 `{ items: (ReportSummary & { target: TargetRef, approvals: [{ decision, hasReason }], models: string[] })[], nextCursor }`. `episodeFrom > episodeTo`·`from > to` → 400.

**C-02 `GET /api/copyright-reports/{reportId}`** — 응답 `{ report: CopyrightReport(06 FR-470 전 필드), findings: CopyrightFinding[], approvals: Approval[], disclaimer: { version, text } }`. 에러 404 `COPYRIGHT_REPORT_NOT_FOUND`(AC-480-4). `discarded` 회차 보고서도 200(AC-471-4).

**C-03 `GET …/approvals`** — 쿼리 `targetType?: ApprovalTarget`, `decision?`, `limit`, `cursor`. 응답 `{ items: [{ id, targetType, target: TargetRef & { label }, decision, reason, versionNo, report: { id, verdict } | null, approver, createdAt }], nextCursor }`.

**C-04 `GET …/copyright-settings`** — `{ settings: { textWarnChars, textBlockChars }, defaults: { textWarnChars: 20, textBlockChars: 50 }, history: [{ id, before, after, changedAt }] }`.

**C-05 `PATCH …/copyright-settings`** (FR-442)
- 요청: `z.strictObject({ textWarnChars: z.int().min(20).max(200), textBlockChars: z.int().min(21).max(1000) }).refine(v => v.textWarnChars < v.textBlockChars, { path: ['textBlockChars'] })`
- 응답 200: `{ settings, historyEntry | null, changed }`. 기존 보고서·문서·회차 상태에 영향 없음(D-85).
- 에러: 400 `VALIDATION_ERROR`(06 FR-442 문구), 404, 409 `PROJECT_ARCHIVED`
- 비고: 06 FR-442의 가칭 필드명 `copyrightTextWarnChars`/`copyrightTextBlockChars`는 리소스 경로가 이미 `copyright-settings`이므로 접두사를 뺀 `textWarnChars`/`textBlockChars`로 확정한다(보고서 `settingsSnapshot` 필드명과 같음)(D-112).

**C-06 `POST …/copyright-reports/verify-chain`** (FR-471-4) — 본문 없음. 동기 처리(프로젝트 보고서 ≤ 10,000건, 웹 서버에서 JCS 재계산). 응답 200 `{ verifiedCount, mismatches: [{ reportId, reason: "hash_mismatch" | "chain_broken" }], verifiedAt }`. 보관 프로젝트에서도 허용(쓰기 없음). 5초 이상 걸리면 Step 13이 작업 전환을 검토한다(D-113).

**C-07 `GET …/review-log/summary`** — `{ reports: { document, episode, projectInput }, verdicts: { pass, warn, block }, blockRate: { document, episode }, warnApprovals, gateIntegrityViolations }`(KPI-4·KPI-5, `07-data-model` 6.8 쿼리).

**C-08 `POST …/review-log/exports`** (FR-481)
- 요청: `z.strictObject({ format: z.enum(['json', 'csv']), filters: CopyrightReportFilters.optional(), includeContent: z.boolean().default(false) })`
- 응답 202: `{ exportId, jobId }`
- 에러: 400, 404, 422 `EXPORT_TOO_LARGE`(대상 보고서 > 10,000건, `details = { count, limit }`. 200MB 초과는 작업 실패 `job.failed` 코드 `EXPORT_TOO_LARGE`) — 보관 프로젝트에서도 허용
- 비고: 내보내기는 프로젝트 데이터의 사본 생성이라 1.4의 2단계(보관 확인)를 건너뛴다(FR-108·480).

**C-09 `GET …/exports/{exportId}`** — `{ export: { id, format, status: "pending"|"ready"|"failed", fileName, bytes, sha256, counts, expiresAt, jobId } }`. 404 `EXPORT_NOT_FOUND`.

**C-10 `GET …/exports/{exportId}/download`** — 200 파일 스트림. 헤더 `Content-Type: application/json` 또는 `application/zip`, `Content-Disposition: attachment; filename="nowrite-review-log-…"`, `X-Content-SHA256`, `Cache-Control: private, no-store`. 에러: 404 `EXPORT_NOT_FOUND`, 409 `EXPORT_NOT_READY`(`pending`), 410 `EXPORT_EXPIRED`(만료·파일 삭제·`failed`).

### 3.7 작업

**J-01 `GET /api/jobs/{jobId}`** — `{ job: JobSummary & { projectId, attemptsMade, result, error: { code, message } | null, usage, finishedAt } }`. 404 `JOB_NOT_FOUND`.

**J-02 `GET …/jobs`** — 쿼리 `active?: boolean`, `type?: JobType[]`, `limit`, `cursor`. `created_at` 내림차순. 응답 `{ items: JobSummary[], nextCursor }`. 보드·목록의 활성 작업 표시와 SSE 재연결 후 상태 복원에 쓴다.

**J-03 `POST /api/jobs/{jobId}/cancel`**
- 본문 없음. 처리: `jobs.cancel_requested_at = now()`. `queued`면 같은 트랜잭션에서 `canceled`로 끝내고 복구 전이(02 8장)를 실행한다. `running`이면 워커가 다음 확인 지점에서 중단하고 복구 전이를 실행한다(Step 10).
- 응답 202: `{ job: JobSummary }`(`cancelRequested: true`). 최종 결과는 SSE `job.failed`(`status = "canceled"`)로 온다.
- 에러: 404 `JOB_NOT_FOUND`, 409 `PROJECT_ARCHIVED`(보관 프로젝트에는 활성 작업이 없으므로 정상 흐름에서는 생기지 않음), 409 `JOB_NOT_CANCELABLE`(이미 `succeeded`/`failed`/`canceled`, 또는 취소를 지원하지 않는 작업 `text_index`·`embedding_index`·`state_extraction`), 이미 취소 요청됨 → 202 같은 응답(멱등)
- 대상별 복구: 문서 생성 TD-04 / 문서 검사 TD-10 / 비트 생성 TE-03 / 본문 생성 TE-10 / 회차 검사 TE-13(일관성·저작권 작업 중 하나를 취소하면 짝 작업도 함께 취소) / 조정안 TP-02 / 입력 필터·요약·내보내기는 상태 변화 없음.

---

## 4. 상태 변경 엔드포인트 ↔ 02 가드·에러 대응표

공통 선행 단계(404 → 409 `PROJECT_ARCHIVED`)는 모든 행에 적용되므로 생략한다. "상태" 열은 허용되지 않을 때 409 `*_INVALID_TRANSITION`.

| 엔드포인트 | 전이 | 허용 상태 | 가드(평가 순서) → 에러 |
|---|---|---|---|
| D-03 generate | TD-01 | `draft`,`in_review`,`approved`,`blocked`,`stale` | `G-NOJOB`→409 `JOB_ALREADY_RUNNING` · `G-DEPS`→422 `DOCUMENT_DEPENDENCY_NOT_APPROVED` · (revise) 버전 없음→422 `CONTENT_EMPTY` |
| D-04 content | TD-05 | 위와 같음 | `G-NOJOB` · `VERSION_CONFLICT`(409) · 200,000자→400 |
| D-07 revert | TD-05 | 위와 같음 | `G-NOJOB` · `VERSION_CONFLICT` |
| D-08 submit | TD-06 | `draft` | `G-NOJOB` · `G-NONEMPTY`→422 `CONTENT_EMPTY` · `G-DEPS` · `G-NOT-BLOCKED-HASH`→422 `BLOCKED_CONTENT_UNCHANGED` |
| D-09 reconfirm | TD-07 | `stale` | `G-NOJOB` · `stale_reason≠plan_revision`→422 `RECONFIRM_NOT_ALLOWED` · `G-DEPS` |
| D-10 approve | TD-11 | `in_review`(`blocked`→422 `COPYRIGHT_BLOCKED`) | `G-NOJOB` · `G-NO-EPISODE-JOB`→409 `EPISODE_JOB_RUNNING` · `VERSION_CONFLICT` · `G-REPORT`→422 `COPYRIGHT_REPORT_MISSING`/`COPYRIGHT_BLOCKED` · `G-REASON`→422 `WARN_REASON_REQUIRED` · `G-DEPS` · `G-BASIS`→422 `DOCUMENT_BASIS_OUTDATED` |
| D-11 request-changes | TD-12 | `in_review` | `G-NOJOB` · reason ≤ 2,000→400 |
| E-03 beats/generate | TE-01 | `pending`,`beats_draft`,`beats_approved` | `G-NOJOB` · `G-GATE`→422 `WRITING_GATE_CLOSED` · `G-ORDER`→422 `EPISODE_ORDER_VIOLATION` · `G-STATE-READY`→422 `STORY_STATE_NOT_READY` |
| E-04 beats | TE-05 | `beats_draft`,`beats_approved` | `G-NOJOB` · `VERSION_CONFLICT` · 형식→400 |
| E-05 beats/approve | TE-06 | `beats_draft` | `G-NOJOB` · `VERSION_CONFLICT` · `G-GATE` · `G-BEATS`→422 `BEATS_INVALID` |
| E-06 beats/reopen | TE-16 | `in_review`,`editing`,`blocked` | `G-NOJOB` |
| E-09 body/generate | TE-07 | `beats_approved` | `G-NOJOB` · `G-GATE` · `G-ORDER` · `G-STATE-READY` · `G-BEATS` |
| E-10 body/regenerate | TE-08 | `in_review`,`editing`,`blocked` | `G-NOJOB` · `G-GATE` · 1≤k≤비트 수→400 |
| E-11 body | TE-14 | `in_review`,`editing`,`blocked` | `G-NOJOB` · `VERSION_CONFLICT` · 30,000자·구간 수→400 |
| E-12 body/revert | TE-14 | `in_review`,`editing`,`blocked` | `G-NOJOB` · `VERSION_CONFLICT` · 구간 수≠비트 수→422 `EPISODE_VERSION_INCOMPATIBLE` |
| E-13 body/submit-check | TE-15 | `editing` | `G-NOJOB` · `G-GATE` · `G-NONEMPTY` · `G-NOT-BLOCKED-HASH` |
| E-16 lock | TE-17 | `in_review`(`blocked`→422 `COPYRIGHT_BLOCKED`) | `G-NOJOB` · `VERSION_CONFLICT` · `G-GATE` · `G-ORDER` · `G-NONEMPTY` · `G-REPORT` · `G-REASON` |
| E-17 story-state/retry | (5.4) | n화 `locked` | 요약 작업 활성→409 `JOB_ALREADY_RUNNING` · 완료됨→409 `STORY_STATE_ALREADY_UPDATED` |
| R-02 plan-revisions | TP-00 | (없음) | `TOTAL_UNCHANGED` · `TOTAL_BELOW_LOCKED_COUNT` · `PLAN_REVISION_IN_PROGRESS`(409) · `PLAN_REVISION_PREREQUISITE` |
| R-05 approve | TP-03 | `proposed` | `G-NO-EPISODE-JOB` · ④⑤ 작업→409 `JOB_ALREADY_RUNNING` · (상태) · `TOTAL_BELOW_LOCKED_COUNT` · `PLAN_REVISION_OUTDATED` · `PLAN_REVISION_PREREQUISITE`(D-74) · 옵션→400 |
| R-06 reject | TP-04 | `proposed` | — |
| R-07 revert | TP-05 | 대상 R `approved` | `PLAN_REVISION_NOT_LATEST`(409) · TP-00 ②~⑤ |
| P-04 PATCH project | TD-14 / FR-107 | — | `VERSION_CONFLICT` · `totalEpisodes`→422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` |
| P-05 archive | — | 보관 아님 | 활성 작업→409 `PROJECT_HAS_ACTIVE_JOBS` |
| P-09 input-filter/dismissal | — | — | 같은 프로젝트 `project_input` 보고서 아님→422 `INPUT_FILTER_REPORT_INVALID` |
| C-05 copyright-settings | — | — | 범위·대소→400 |
| J-03 cancel | TD-04/10, TE-03/10/13, TP-02 | 작업 `queued`/`running` | 종료됨→409 `JOB_NOT_CANCELABLE` |

**시스템 전이**(워커·전파, HTTP 엔드포인트 없음): TD-02/03/04/08/09/10/13/14/15, TE-00/02/03/09/10/11/12/13/18/19/20, TP-01/02. 결과는 SSE(5장)로만 알린다.

---

## 5. SSE 설계

### 5.1 연결
- **엔드포인트**: `GET /api/projects/{projectId}/events`. 프로젝트 화면(보드·에디터·회차 목록·조정·검토 기록) 레이아웃에서 탭당 1개 연결을 연다. 프로젝트 목록 화면(P-02)은 SSE 없이 창 포커스·30초 간격 재조회로 갱신한다(D-114).
- **요청 헤더**: `Last-Event-ID`(재연결 시 브라우저가 자동 전송). 수동 재연결용으로 쿼리 `?lastEventId=`도 받는다(헤더 우선).
- **인증**: 쿠키 세션. 연결 시작 전에 세션·소유자 확인 → 실패면 일반 JSON 에러(401/404)로 응답하고 스트림을 열지 않는다. 보관 프로젝트도 연결 가능(읽기).
- **응답 헤더**: `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache, no-transform`, `Connection: keep-alive`, `X-Accel-Buffering: no`(`01-architecture` 2.3-4).
- **서버 동작**: 연결 직후 `retry: 3000` 한 줄을 보낸다. 이후 Redis `XREAD BLOCK 15000 STREAMS nowrite:events:{projectId} {lastId | $}`를 반복하고, 블록이 시간 초과되면 `: ping` 주석을 보낸다(15초 keep-alive). 요청 `AbortSignal`이 끊기면 Redis 연결을 닫는다. `Last-Event-ID`가 없으면 `$` 대신 연결 시점 스트림의 마지막 ID(비었으면 `0-0`)부터 읽어 BLOCK 사이에 들어온 이벤트를 놓치지 않는다(D-704). 구현은 `src/server/events/sse.ts`의 `createSseHandler({ maxConnectionMs, pingMs })`다.
- **세션 만료 중 연결**: 서버는 연결을 최대 `SESSION_TTL` 또는 30분 중 짧은 시간 유지한 뒤 닫는다. 브라우저 재연결 시 세션을 다시 확인하게 하기 위함이다(D-115).

### 5.2 프레임 형식
```
id: 1735362300000-0
event: job.progress
data: {"v":1,"projectId":"0194…","occurredAt":"2026-12-28T05:05:00.000Z","data":{…}}

```
- `id:` = Redis Stream ID(D-24). `event:` = 이벤트 타입. `data:` = 한 줄 JSON 봉투.
- 봉투(`EventEnvelope`): `{ v: 1, projectId, occurredAt, data }`. `v`는 페이로드 스키마 버전이며 깨지는 변경 시 올린다. 클라이언트는 모르는 `event`를 무시한다.
- 이벤트는 최대 4KB. 본문·원고 텍스트는 넣지 않는다(`01-architecture` 7.5와 같은 원칙). 클라이언트는 받은 뒤 API로 다시 읽는다.

### 5.3 이벤트 타입과 페이로드
`01-architecture` 2.3-5의 이름(`job.started`, `job.progress`, `job.succeeded`, `job.failed`, `entity.updated`, `resync`)을 확정 목록으로 쓴다. spec-plan이 예로 든 `job.completed`는 `job.succeeded`로, `document.status_changed`·`episode.status_changed`는 `entity.updated`(`entityType`·`status`·`prevStatus` 포함)로 대응한다(D-110).

```ts
// src/server/events/schemas.ts (웹·워커·클라이언트 공유)
const JobEventBase = z.object({ jobId: z.uuid(), jobType: JobType, target: TargetRef });

export const JobStarted = JobEventBase.extend({ attempt: z.int().min(1) });

export const JobProgress = JobEventBase.extend({
  stage: JobStage,                           // 5.4 표
  percent: z.number().min(0).max(100).nullable(),   // 계산 불가 단계는 null
  done: z.int().optional(), total: z.int().optional(),   // 예: 저작권 항목 3/6
  outputChars: z.int().optional(),          // 스트리밍 중 생성된 글자 수
  item: CopyrightItemCode.optional(),       // 저작권 검사 항목 진행
  attempt: z.int().min(1),
});

export const JobSucceeded = JobEventBase.extend({
  result: z.object({
    versionId: z.uuid().optional(), reportId: z.uuid().optional(), revisionId: z.uuid().optional(),
    exportId: z.uuid().optional(), verdict: CopyrightVerdict.optional(),
    warning: z.enum(['basis_outdated', 'blocked_content_unchanged', 'length_out_of_range', 'outline_missing']).optional(),
    skipped: z.enum(['superseded']).optional(),   // J10·J11 대체된 버전은 저장 없이 성공(09 1.11)
  }),
  durationMs: z.int(),
});

export const JobFailed = JobEventBase.extend({
  status: z.enum(['failed', 'canceled']),
  error: z.object({ code: z.string(), message: z.string() }),   // 6.3 작업 오류 코드
  recovered: z.object({ entityType: EntityType, status: z.string() }).nullable(),   // 02 8장 복구 결과
});

export const EntityUpdated = z.object({
  entityType: z.enum(['project', 'document', 'episode', 'plan_revision', 'story_state', 'copyright_settings', 'review_log_export']),
  entityId: z.uuid(),
  docType: DocumentType.optional(), episodeNumber: z.int().optional(),
  status: z.string().optional(), prevStatus: z.string().optional(),   // 상태가 바뀐 경우
  transition: z.string().optional(),        // 02 전이 ID(TD-11, TE-18 …)
  cause: z.object({                         // 연쇄 변경의 원인(UI 배너용)
    kind: z.enum(['user', 'job', 'propagation', 'plan_revision', 'project_settings']),
    sourceType: DocumentType.optional(), revisionId: z.uuid().optional(), jobId: z.uuid().optional(),
  }).optional(),
});

export const Resync = z.object({ reason: z.enum(['stream_trimmed', 'invalid_last_event_id', 'server_restart']) });
```

**발행 규칙**
| 이벤트 | 발행 주체·시점 | 같은 커밋에서 바뀐 엔티티 |
|---|---|---|
| `job.started` | 워커, `jobs.status = running` 커밋 후 | — |
| `job.progress` | 워커, 2초에 1회 이하 또는 percent 10%p 변화 시(`01-architecture` 5.3) | — |
| `job.succeeded` | 워커, 결과 저장 트랜잭션 커밋 후 | 대상 엔티티의 `entity.updated`를 **먼저** 발행하고 그 뒤 `job.succeeded` |
| `job.failed` | 워커(재시도 소진·비재시도 오류·취소 확인) 또는 웹(J-03에서 `queued` 취소) | 복구 전이가 있으면 `entity.updated`를 먼저 발행 |
| `entity.updated` | 상태·버전을 바꾼 트랜잭션 커밋 후(웹·워커 모두). 엔티티 1개당 1건. 전파(TD-13, TE-18, TP-03 부수효과)는 영향 엔티티마다 1건씩 | — |
| `resync` | 웹 SSE 핸들러, 5.5 조건 | — |

- `entity.updated`는 "새 버전 저장"처럼 상태가 바뀌지 않는 변경에도 발행한다(`status` 생략).
- 큐 등록 실패로 `queued`에 머문 작업은 reconciler가 재등록할 뿐 이벤트를 추가로 내지 않는다.
- 이벤트 발행 실패(Redis 오류)는 커밋을 되돌리지 않는다. `logger.warn` 후 무시하고, 클라이언트는 5.5의 주기 재조회로 따라잡는다(DB가 진실 원천).

### 5.4 작업 단계(`stage`) 코드값
| 작업(`jobType`) | 단계 순서 |
|---|---|
| `document_generation` | `preparing` → `input_filter` → `generating` → `validating` → `saving` |
| `beat_generation` | `preparing` → `input_filter` → `generating` → `validating` → `saving` |
| `episode_generation` | `preparing` → `input_filter` → `generating` → `length_adjusting`(0~2회, `done`/`total`) → `saving` |
| `copyright_check` | `preparing` → `checking`(`item`, `done`/`total` = 적용 항목 수) → `aggregating` → `saving` |
| `consistency_check` | `preparing` → `checking` → `saving` |
| `plan_revision` | `preparing` → `generating` → `validating` → `saving`(05 FR-330) |
| `input_filter` | `checking` → `saving` |
| `episode_summary` / `state_extraction` | `summarizing` / `merging` → `saving` |
| `text_index` / `embedding_index` | `indexing` |
| `review_log_export` | `verifying_chain` → `collecting` → `writing` → `saving` |

`JobStage`는 위 값의 합집합 enum이다. Step 10이 단계를 추가하면 이 표를 먼저 고친다.

### 5.5 재연결·유실 복구 규칙
1. 브라우저 `EventSource`는 끊기면 `retry`(3초) 뒤 `Last-Event-ID`를 붙여 자동 재연결한다.
2. 서버는 `Last-Event-ID` 다음 이벤트부터 재생한다. 해당 ID가 스트림의 가장 오래된 ID보다 오래됐으면(MAXLEN ~1000으로 잘림) 첫 프레임으로 `event: resync`(`reason = stream_trimmed`)를 보낸 뒤 `$`부터 이어서 보낸다. ID 형식이 잘못됐으면 `invalid_last_event_id`, 스트림의 최신 ID보다 앞선 ID(또는 빈 스트림, Redis 초기화)면 `server_restart`. `resync` 프레임의 `id:`는 이어서 보낼 위치(현재 마지막 ID)이고, 클라이언트는 이 값으로 마지막 처리 ID를 다시 맞춘다(D-704).
3. 클라이언트는 `resync`를 받으면 그 프로젝트의 TanStack Query 키 전체를 무효화해 다시 읽는다.
4. 클라이언트는 `error` 이벤트가 연속 3회 나면 `GET /api/auth/session`을 호출해 401이면 로그인 화면으로 보내고, 아니면 EventSource를 닫고 지수 백오프(3→6→12→30초 상한)로 새로 연다.
5. 재연결에 성공하면(`open`) `GET …/jobs?active=true`와 현재 화면 쿼리를 1회 다시 읽는다. 재생된 이벤트와 겹쳐도 결과가 같다(조회는 멱등).
6. SSE가 30초 이상 연결되지 않은 동안에는 활성 작업이 있는 화면에서 10초 간격 폴링(`GET /api/jobs/{jobId}`)으로 대체한다.
7. 같은 탭의 이벤트 중복 수신(재생)에 대비해 클라이언트는 마지막 처리한 Stream ID보다 작거나 같은 ID를 무시한다.

### 5.6 클라이언트 무효화 규칙(Step 12 인계)
| 이벤트 | 무효화할 쿼리 키 |
|---|---|
| `entity.updated(project)` | `['project', pid]`, `['projects']` |
| `entity.updated(document, docType)` | `['project', pid]`, `['document', pid, docType]`, `['document-versions', pid, docType]` |
| `entity.updated(episode, n)` | `['episodes', pid]`, `['episode', pid, n]` |
| `entity.updated(plan_revision)` | `['plan-revisions', pid]`, `['plan-revision', id]`, `['project', pid]` |
| `entity.updated(story_state)` | `['story-state', pid]`, `['episodes', pid]`, `['episode', pid, lockedCount+1]` |
| `job.*` | 대상의 엔티티 키 + `['jobs', pid]`. `job.progress`는 무효화하지 않고 캐시의 `progress`만 갱신 |
| `entity.updated(copyright_settings)` / `job.succeeded(copyright_check)` | `['copyright-reports', pid]`, `['review-log-summary', pid]` 추가 |

---

## 6. 에러 코드 카탈로그

### 6.1 HTTP 에러 코드
`01-architecture` 7.3 클래스 표에 `GoneError`(410)를 추가한다(06 FR-481 인계, D-112).

| 코드 | HTTP | 클래스 | 의미 | `details` | 발생 엔드포인트 |
|---|---|---|---|---|---|
| `VALIDATION_ERROR` | 400 | `ValidationError` | 형식·범위 위반 | `fields: [{ field, code, message }]` | 전부 |
| `UNAUTHENTICATED` | 401 | `UnauthenticatedError` | 세션 없음·만료 | — | 전부(A-01·A-04 제외) |
| `INVALID_CREDENTIALS` | 401 | `UnauthenticatedError` | 로그인 실패 | — | A-01 |
| `FORBIDDEN` | 403 | `ForbiddenError` | Origin 불일치 | — | 상태 변경 전부 |
| `PROJECT_NOT_FOUND` | 404 | `NotFoundError` | 프로젝트 없음·타인 소유 | — | 프로젝트 하위 전부 |
| `DOCUMENT_NOT_FOUND` | 404 | `NotFoundError` | 문서 행 없음(정상 흐름에선 없음, 방어) | — | D-* |
| `DOCUMENT_VERSION_NOT_FOUND` | 404 | `NotFoundError` | 다른 문서·없는 버전 | — | D-06, D-07 |
| `EPISODE_NOT_FOUND` | 404 | `NotFoundError` | 회차 없음 | — | E-* |
| `EPISODE_VERSION_NOT_FOUND` | 404 | `NotFoundError` | 다른 회차·없는 비트/본문 버전 | — | E-08, E-12, E-15 |
| `EPISODE_SUMMARY_NOT_FOUND` | 404 | `NotFoundError` | 요약 없음 | — | E-20 |
| `STORY_STATE_NOT_FOUND` | 404 | `NotFoundError` | `asOf` > 확정 회차 수 | `{ latestAsOf }` | E-18 |
| `DICTIONARY_ENTRY_NOT_FOUND` | 404 | `NotFoundError` | 사전 항목 없음 | — | E-19 |
| `PLAN_REVISION_NOT_FOUND` | 404 | `NotFoundError` | 조정 없음 | — | R-04~07 |
| `COPYRIGHT_REPORT_NOT_FOUND` | 404 | `NotFoundError` | 보고서 없음 | — | C-02 |
| `EXPORT_NOT_FOUND` | 404 | `NotFoundError` | 내보내기 없음 | — | C-09, C-10 |
| `JOB_NOT_FOUND` | 404 | `NotFoundError` | 작업 없음 | — | J-01, J-03 |
| `PROJECT_ARCHIVED` | 409 | `ConflictError` | 보관 프로젝트 변경 | — | 상태 변경 전부(P-06·조회·내보내기 제외) |
| `PROJECT_HAS_ACTIVE_JOBS` | 409 | `ConflictError` | 활성 작업 중 보관 | `jobs: [{ id, type }]` | P-05 |
| `DOCUMENT_INVALID_TRANSITION` | 409 | `ConflictError` | 문서 상태에서 정의되지 않은 이벤트 | `{ status }` | D-08~11 |
| `EPISODE_INVALID_TRANSITION` | 409 | `ConflictError` | 회차 상태에서 정의되지 않은 이벤트(확정 회차 수정 포함) | `{ status }` | E-03~17 |
| `PLAN_REVISION_INVALID_TRANSITION` | 409 | `ConflictError` | 조정 상태에서 정의되지 않은 이벤트 | `{ status }` | R-05~07 |
| `JOB_ALREADY_RUNNING` | 409 | `ConflictError` | `G-NOJOB` | `{ jobId, jobType }` | 상태 변경 전부 |
| `EPISODE_JOB_RUNNING` | 409 | `ConflictError` | `G-NO-EPISODE-JOB` | `{ episodeNumber, status }` | D-10, R-05 |
| `PLAN_REVISION_IN_PROGRESS` | 409 | `ConflictError` | 진행 중 조정 존재 | `{ revisionId }` | R-02, R-07 |
| `PLAN_REVISION_NOT_LATEST` | 409 | `ConflictError` | 최신 승인 조정 아님 | `{ latestRevisionId }` | R-07 |
| `STORY_STATE_ALREADY_UPDATED` | 409 | `ConflictError` | 요약·상태 기록 이미 완료 | — | E-17 |
| `VERSION_CONFLICT` | 409 | `ConflictError` | `baseVersionId`·`reportId`·`baseSettingsRev` 불일치(D-109) | `{ currentVersionId?, currentVersionNo?, latestReportId?, settingsRev? }` | D-04, D-07, D-10, E-04, E-05, E-11, E-12, E-16, P-04 |
| `JOB_NOT_CANCELABLE` | 409 | `ConflictError` | 종료된 작업·취소 미지원 작업 | `{ status }` | J-03 |
| `EXPORT_NOT_READY` | 409 | `ConflictError` | 파일 생성 중 | — | C-10 |
| `IDEMPOTENCY_IN_PROGRESS` | 409 | `ConflictError` | 같은 키 요청 처리 중 | — | 1.7 대상 |
| `EXPORT_EXPIRED` | 410 | `GoneError` | 24시간 경과·파일 삭제·생성 실패 | — | C-10 |
| `PAYLOAD_TOO_LARGE` | 413 | `PayloadTooLargeError` | 요청 본문 1MiB 초과(12-nfr 5.4, D-172) | `{ limitBytes }` | 본문을 받는 엔드포인트 전부 |
| `DOCUMENT_DEPENDENCY_NOT_APPROVED` | 422 | `GateError` | `G-DEPS` | `documents: [{ type, status }]` | D-03, D-08, D-09, D-10 |
| `DOCUMENT_BASIS_OUTDATED` | 422 | `GateError` | `G-BASIS` | `outdated: [{ type, basisVersionId, currentApprovedVersionId }]` 또는 `{ basisSettingsRev, currentSettingsRev }` | D-10 |
| `RECONFIRM_NOT_ALLOWED` | 422 | `GateError` | 조정 사유 stale 재확인 | `{ staleReason }` | D-09 |
| `CONTENT_EMPTY` | 422 | `GateError` | `G-NONEMPTY`, revise 대상 없음 | — | D-03, D-08, E-13, E-16 |
| `BLOCKED_CONTENT_UNCHANGED` | 422 | `GateError` | `G-NOT-BLOCKED-HASH` | `{ blockedReportId }` | D-08, E-13 |
| `COPYRIGHT_REPORT_MISSING` | 422 | `GateError` | 현재 버전 보고서 없음 | — | D-10, E-16 |
| `COPYRIGHT_BLOCKED` | 422 | `GateError` | 최신 판정 `block`, `blocked` 상태 승인·확정 | `{ reportId }` | D-10, E-16 |
| `WARN_REASON_REQUIRED` | 422 | `GateError` | `warn` 사유 10자 미만 | `{ minLength: 10, actualLength, reportId }` | D-10, E-16 |
| `WRITING_GATE_CLOSED` | 422 | `GateError` | `G-GATE` | `documents: [{ type, status, staleReason? }]`(`WritingGate.blockingDocuments`와 같은 배열, 03 FR-151) | E-03, E-05, E-09, E-10, E-13, E-16 |
| `EPISODE_ORDER_VIOLATION` | 422 | `GateError` | `G-ORDER` | `{ requiredLockedNumber }` | E-03, E-09, E-16 |
| `STORY_STATE_NOT_READY` | 422 | `GateError` | `G-STATE-READY` | `{ episodeNumber, failed: boolean }` | E-03, E-09 |
| `BEATS_INVALID` | 422 | `GateError` | `G-BEATS` | `violations: [{ code, beatIndex?, field?, actual? }]` | E-05, E-09 |
| `EPISODE_VERSION_INCOMPATIBLE` | 422 | `GateError` | 되돌릴 버전 구간 수 ≠ 비트 수 | `{ versionSegments, currentBeats }` | E-12 |
| `TOTAL_UNCHANGED` | 422 | `GateError` | 새 총 회차 = 현재 | — | R-02, R-07 |
| `TOTAL_BELOW_LOCKED_COUNT` | 422 | `GateError` | 새 총 회차 < 확정 회차 수 | `{ lockedCount, minAllowed }` | R-02, R-05, R-07 |
| `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` | 422 | `GateError` | ④⑤ 작성 후 설정에서 총 회차 변경 | — | P-04 |
| `PLAN_REVISION_PREREQUISITE` | 422 | `GateError` | ④⑤ 상태 조건 미충족 | `documents: [{ type, status }]` | R-02, R-05, R-07 |
| `PLAN_REVISION_OUTDATED` | 422 | `GateError` | 요청 후 ④⑤ 승인본 변경 | `{ basis, current }` | R-05 |
| `EXPORT_TOO_LARGE` | 422 | `GateError` | 보고서 10,000건 초과 | `{ count, limit }` | C-08 |
| `IDEMPOTENCY_KEY_REUSED` | 422 | `GateError` | 같은 키 다른 요청 | — | 1.7 대상 |
| `INPUT_FILTER_REPORT_INVALID` | 422 | `GateError` | 숨길 보고서가 같은 프로젝트의 `project_input` 보고서가 아님(07 5.3) | `{ reportId }` | P-09 |
| `TOO_MANY_LOGIN_ATTEMPTS` | 429 | `RateLimitError` | 로그인 실패 제한 | `{ retryAfterSec }` | A-01 |
| `INTERNAL_ERROR` | 500 | (그 외) | 예상 못 한 오류 | — | 전부 |
| `SERVICE_UNAVAILABLE` | 503 | (헬스체크 전용) | DB·Redis 연결 불가 | `{ db, redis }` | A-04 |

- 02 9.2의 24개 코드(D-659로 `EPISODE_VERSION_INCOMPATIBLE` 추가)는 모두 위 표에 포함된다. 이 문서가 추가한 코드: `INVALID_CREDENTIALS`, `EPISODE_SUMMARY_NOT_FOUND`, `DICTIONARY_ENTRY_NOT_FOUND`, `JOB_NOT_FOUND`, `VERSION_CONFLICT`, `JOB_NOT_CANCELABLE`, `EXPORT_NOT_READY`, `EXPORT_TOO_LARGE`, `IDEMPOTENCY_IN_PROGRESS`, `IDEMPOTENCY_KEY_REUSED`, `SERVICE_UNAVAILABLE`(D-116). T-010 개정으로 `PAYLOAD_TOO_LARGE`(D-172)·`INPUT_FILTER_REPORT_INVALID`(D-156, D-241)를 더했다.
- 코드 상수는 `src/server/errors/codes.ts`에 `as const` 객체로 두고 HTTP 상태를 함께 정의한다. 이 표와 상수는 1:1이어야 하며 Step 15가 스냅샷 테스트로 확인한다.

### 6.2 화면 문구 기본값
`message`는 서버가 채운다. 문구 원본은 각 FR 문서(02 6.3 비활성 이유, 03~06 오류 문구)이며, 여기에 없는 코드의 기본 문구는 다음과 같다.

| 코드 | 기본 `message` |
|---|---|
| `VERSION_CONFLICT` | "다른 곳에서 새 버전이 저장되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요." |
| `JOB_NOT_CANCELABLE` | "이미 끝난 작업이라 취소할 수 없습니다." |
| `EXPORT_NOT_READY` | "내보내기 파일을 만드는 중입니다. 잠시 후 다시 시도하세요." |
| `EXPORT_TOO_LARGE` | "보고서가 10,000건을 넘습니다. 기간이나 대상을 좁혀 내보내세요." |
| `IDEMPOTENCY_KEY_REUSED` | "같은 요청 키로 다른 요청을 보낼 수 없습니다." |
| `IDEMPOTENCY_IN_PROGRESS` | "이전 요청을 처리하는 중입니다." |
| `INVALID_CREDENTIALS` | "아이디 또는 비밀번호가 올바르지 않습니다." |

### 6.3 작업 오류 코드(`jobs.error.code`, SSE `job.failed.error.code`)
HTTP 응답이 아니라 작업 실패 사유로만 나타난다. 재시도 여부·세부 기준·사용자 문구는 09 5.8이 확정했다.

| 코드 | 작업 | 의미 | 근거 |
|---|---|---|---|
| `CONTEXT_TOO_LARGE` | `episode_generation`, `beat_generation` | 6단계 축소 후에도 입력 상한 초과 | D-64 |
| `OUTPUT_SCHEMA_INVALID` | 생성 작업 전부 | LLM 출력 스키마 검증 재시도 소진 | D-47 |
| `LOCKED_RANGE_MODIFIED` | `document_generation`(④ 재구성) | 확정 구간 보존 검사 재시도 소진 | D-76 |
| `CHECK_INCOMPLETE` | `copyright_check`, `consistency_check` | 적용 항목 중 하나 실패(보고서 없음) | D-86 |
| `STORY_STATE_TOO_LARGE` | `state_extraction` | 스냅샷 1MB 초과 | D-106 |
| `EXPORT_TOO_LARGE` | `review_log_export` | 파일 200MB 초과 | D-88 |
| `LLM_UNAVAILABLE` | LLM 작업 전부 | 외부 API 재시도 소진(5xx·429·타임아웃) | `01-architecture` 6.1 |
| `LLM_REFUSED` | LLM 작업 전부 | 모델 거절·안전 정지 | — |
| `JOB_TIMEOUT` | 전부 | 실행 시간 초과·워커 비정상 종료 | 02 8장 |
| `JOB_CANCELED` | 전부 | 사용자 취소(`status = canceled`) | J-03 |
| `TARGET_STATE_CHANGED` | 전부 | 결과 저장 시 대상 상태가 기대와 다름(방어) | 02 8장 |
| `INTERNAL` | 전부 | 분류되지 않은 예외(payload 검증 실패 등 프로그래머 오류), 비재시도. 문구 "알 수 없는 오류가 발생했습니다."(09 5.8) | D-133 |

- 코드 상수는 6.1과 같은 `src/server/errors/codes.ts`에 `JOB_ERROR_CODES`(코드 → `{ message }`, HTTP 상태 없음)와 `JobErrorCode` 타입으로 둔다. `message`는 09 5.8 사용자 문구이고, `CHECK_INCOMPLETE`의 `{item}`은 `formatJobErrorMessage(code, { item })`가 채운다(D-367·D-368·D-380). 이 표와 상수는 1:1이며 단위 테스트가 표를 읽어 비교한다(D-369).

---

## 7. FR → 엔드포인트 매핑

Step 4~7의 모든 FR을 나열한다. "사용자 행위"가 있는 FR은 상태 변경 엔드포인트에, 표시·규칙 FR은 그 결과를 돌려주는 조회 엔드포인트에, 워커 내부 규칙 FR은 그 결과가 드러나는 엔드포인트·이벤트에 매핑한다.

### 7.1 Step 4 — 프로젝트·기획 문서(FR-1xx)
| FR | 제목 | 엔드포인트 |
|---|---|---|
| FR-101 | 프로젝트 생성 마법사 | P-01, P-07 |
| FR-102 | 입력 검증 규칙 | P-01, P-04(`CreateProjectBody`) |
| FR-103 | 프로젝트 생성 처리 | P-01 |
| FR-104 | 프로젝트 목록 | P-02 |
| FR-105 | 프로젝트 조회 | P-03 |
| FR-106 | 설정 변경 | P-04 |
| FR-107 | 총 회차 사전 변경 | P-04 |
| FR-108 | 보관·보관 해제 | P-05, P-06 |
| FR-110~116 | 문서 형식·필수 섹션 | D-02(`structureWarnings`) |
| FR-120 | 생성 순서·선행 조건 | D-03, D-08, D-09, D-10(`G-DEPS`), D-01(`dependencies`) |
| FR-121 | AI 생성·전체 재생성 | D-03(`mode=generate`) |
| FR-122 | AI 수정 요청 | D-03(`mode=revise`) |
| FR-123 | 생성 진행 표시·취소 | S-01, J-03 |
| FR-124 | 직접 편집 저장 | D-04 |
| FR-125 | 버전 저장 규칙 | D-05, D-06 |
| FR-126 | 버전 목록·되돌리기 | D-05, D-07 |
| FR-127 | 검토 요청 | D-08 |
| FR-128 | 검사 결과 반영 | S-01(`entity.updated`, `job.succeeded`), D-02 |
| FR-130 | 문서 승인 | D-10 |
| FR-131 | 수정 요청 | D-11 |
| FR-132 | 승인 이력 조회 | D-12 |
| FR-140 | stale 전파 | D-10(`impact.staleDocuments`), S-01 |
| FR-141 | stale 표시 | D-01, D-02(`stale`) |
| FR-142 | stale 해소 | D-09, D-03, D-04 |
| FR-143 | 조정에 따른 stale | R-05(`impact`), D-02 |
| FR-150 | 문서 보드 | P-03, D-01, S-01 |
| FR-151 | 집필 게이트 | P-03(`writingGate`), E-02 |
| FR-152 | 문서 에디터 | D-02(`allowedActions`) 및 D-03~D-12 |
| FR-160 | 설정 사전 추출 | D-10(`impact.dictionaryUpdated`) |
| FR-161 | 설정 사전 검색 | D-13 |

### 7.2 Step 5 — 회차 생성 루프(FR-2xx)
| FR | 제목 | 엔드포인트 |
|---|---|---|
| FR-201 | 회차 목록 | E-01 |
| FR-202 | 회차 조회 | E-02 |
| FR-203 | 순차 진행 규칙 | E-03, E-09, E-16(`G-ORDER`·`G-STATE-READY`) |
| FR-204 | 회차 에디터 | E-02 및 E-03~E-17 |
| FR-210 | 비트 형식 | E-04(`Beat`) |
| FR-211 | 비트 생성·재생성 | E-03 |
| FR-212 | 비트 편집 | E-04 |
| FR-213 | 비트 승인 | E-05 |
| FR-220 | 본문 생성 시작 | E-09 |
| FR-221 | 본문 생성 맥락 | E-15(`contextManifest`) |
| FR-222 | 본문 버전·비트 구간 | E-11, E-15 |
| FR-223 | 작업 진행 표시·취소 | S-01, J-03 |
| FR-230 | 자동 검사 실행·결과 | S-01, E-02(`length`·`consistency`·`verdict`) |
| FR-231 | 분량 검사 | E-02, E-15(`length`) |
| FR-232 | 분량 자동 재조정 | S-01(`stage=length_adjusting`, `warning=length_out_of_range`) |
| FR-233 | 일관성 검사 항목 | E-15(`consistency`) |
| FR-234 | 일관성 결과 형식·표시 | E-02, E-15 |
| FR-235 | 회차 저작권 검사 반영 | E-02(`latestReport`), C-02 |
| FR-240 | 본문 직접 편집 | E-11 |
| FR-241 | 비트 단위 재생성 | E-10(`mode=beat`) |
| FR-242 | 전체 재생성 | E-10(`mode=full`) |
| FR-243 | 비트 다시 열기 | E-06 |
| FR-244 | 재검사 제출 | E-13 |
| FR-245 | 본문 버전 목록·되돌리기 | E-14, E-12 |
| FR-250 | 회차 확정 | E-16 |
| FR-251 | 확정 취소 정책 | E-04·E-11 등 409 `EPISODE_INVALID_TRANSITION` |
| FR-252 | 회차 요약 생성 | E-20, S-01(`job.succeeded(episode_summary)`) |
| FR-253 | 상태 기록 갱신 | E-18, S-01(`entity.updated(story_state)`) |
| FR-254 | 요약 실패·재실행 | E-17, P-03(`storyState.failed`) |
| FR-260 | 인물 상태 | E-18(`characters`), E-19 |
| FR-261 | 떡밥 회수 현황 | E-18(`foreshadowing`) |
| FR-262 | 공개 정보 목록 | E-18(`facts`, `newTerms`) |
| FR-270 | 근거 변경 회차 리셋 표시 | D-10(`impact.resetEpisodes`), E-02(`resetReason`) |
| FR-271 | 조정에 따른 폐기·삭제 | R-05(`impact`), E-01(`includeDiscarded`), E-02(`episodeId`) |

### 7.3 Step 6 — 총 회차 조정·버전 관리(FR-3xx)
| FR | 제목 | 엔드포인트 |
|---|---|---|
| FR-301 | 변경 경로 구분 | P-04(FR-107), R-02 |
| FR-302 | 남은 구간 경계 | R-01, R-04, R-05(`impact.remainingRange`) |
| FR-303 | 조정 요청 입력·검증 | R-02 |
| FR-304 | 조정 미리보기 | R-01 |
| FR-310 | 늘리기 흐름 | R-02, R-05 |
| FR-311 | 늘리기 조정안 형식 | R-04(`diff`) |
| FR-320 | 줄이기 흐름 | R-02, R-05(`selectedOptionId`) |
| FR-321 | 미회수 떡밥 목록 | R-01, R-04 |
| FR-322 | 압축안 형식 | R-04(`diff.options`) |
| FR-330 | 조정안 생성 진행·취소·실패 | S-01, J-03, R-04(`failure`) |
| FR-331 | 조정 승인 | R-05 |
| FR-332 | 조정 거절 | R-06 |
| FR-340 | 조정 후 집필 중지 | E-03 등 422 `WRITING_GATE_CLOSED`, P-03 |
| FR-341 | ④ 남은 구간 재구성 | D-03(④) |
| FR-342 | ⑤ 남은 구간 재구성 | D-03(⑤) |
| FR-343 | 진행 중 회차 처리 | R-02(가드 없음), R-05(`EPISODE_JOB_RUNNING`, `impact.discardedEpisodes`) |
| FR-350 | PlanRevision 기록 | R-04 |
| FR-351 | 조정 이력 목록 | R-03 |
| FR-352 | 조정 전후 비교 | R-04, D-06 |
| FR-360 | 되돌리기 요청 | R-07 |
| FR-361 | 되돌리기 후 ④⑤ 복원 | D-07, D-04 |
| FR-362 | 롤백 불가 상황 | R-07(가드), R-04(`disabledReasons.revert`) |
| FR-370 | 버전 공통 규칙 | D-05, E-07, E-14 |
| FR-371 | 두 버전 diff 계산 | D-06, E-08, E-15 |
| FR-372 | diff 표시 화면 | D-06, E-08, E-15(클라이언트 계산) |
| FR-373 | diff 진입점 | D-02(`basis`), E-02(`resetReason`), R-04(`comparison`) |

### 7.4 Step 7 — 저작권 검토 게이트(FR-4xx)
| FR | 제목 | 엔드포인트 |
|---|---|---|
| FR-401 | 파이프라인·적용 매트릭스 | C-02(`items[].applicable`) |
| FR-402 | 검사 작업 실행·진행·실패 | S-01(`stage=checking`, `item`), J-03 |
| FR-403 | 검사 텍스트·구간 좌표 | C-02(`findings[].span`) |
| FR-410 | 입력 필터 감지 규칙 | P-07, P-08, C-02 |
| FR-411 | 입력 필터 실행·저장 | P-01·P-04(`inputFilterJobId`), D-03·E-03·E-09·E-10·R-02(작업 첫 단계 `input_filter`), P-07, P-08 |
| FR-412 | 입력 필터 경고 UX | P-07, P-08, P-03(`inputFilter`), P-09 |
| FR-413 | 시스템 프롬프트 고정 규칙 | (워커 내부) C-02(`engine.promptVersions`) |
| FR-420 | 고유명사 후보 추출 | C-02 |
| FR-421 | 고유명사 웹 검색·판정 | C-02(`items[].extra.checkedNames`) |
| FR-430 | 설정·플롯 유사도 | C-02 |
| FR-440 | 텍스트 유사도 정규화·색인 | C-02(`corpusSnapshot`) |
| FR-441 | 텍스트 유사도 판정 | C-02 |
| FR-442 | 검사 설정(기준값) | C-04, C-05 |
| FR-450 | 인용 검사 | C-02 |
| FR-451 | 상표·실존 인물 검사 | C-02 |
| FR-460 | 최종 판정 집계 | C-02(`verdict`), S-01(`job.succeeded.result.verdict`) |
| FR-461 | 경고 승인 | D-10, E-16(`reason`, `WARN_REASON_REQUIRED`) |
| FR-462 | 차단 해소 절차 | D-03·D-04·D-08, E-10·E-11·E-13(`BLOCKED_CONTENT_UNCHANGED`) |
| FR-470 | 보고서 필드 | C-02 |
| FR-471 | 불변 보존·무결성 | C-06 |
| FR-472 | 대상별 저작권 검토 패널 | D-02·E-02(`latestReport`), C-02 |
| FR-480 | 검토 기록 화면 | C-01, C-03, C-04, C-07 |
| FR-481 | 검토 기록 내보내기 | C-08, C-09, C-10 |
| FR-490 | AI 생성물 표기 | D-05·E-14(`createdBy`, `source`), C-02(`authorship`) |
| FR-491 | 무보장 고지 | C-02(`disclaimer`) |
| FR-492 | 외부 표절 검사 어댑터 | C-02(`externalPlagiarism`) |

- FR이 아닌 NFR 엔드포인트: A-05(NFR-206), A-06(NFR-703), A-04 `worker`(NFR-701). 근거는 12-nfr 3.6·8.2·8.4.

---

## 8. 구현 형태

### 8.1 파일 배치(`01-architecture` 4장 트리 확장)
```
src/app/api/
├── auth/{login,logout,session}/route.ts
├── health/route.ts
├── usage/summary/route.ts                           # A-05
├── ops/metrics/route.ts                            # A-06
├── input-filter/preview/route.ts
├── jobs/[jobId]/route.ts, jobs/[jobId]/cancel/route.ts
├── copyright-reports/[reportId]/route.ts
└── projects/
    ├── route.ts                                   # P-01, P-02
    └── [projectId]/
        ├── route.ts                               # P-03, P-04
        ├── archive/route.ts, unarchive/route.ts
        ├── events/route.ts                        # S-01 (runtime nodejs, force-dynamic)
        ├── input-filter/{preview,dismissal}/route.ts   # P-08, P-09
        ├── documents/route.ts, documents/[docType]/{route,content,revert,submit,reconfirm,approve,request-changes,generate,approvals}/…
        ├── documents/[docType]/versions/{route,[versionId]/route}.ts
        ├── dictionary/route.ts
        ├── episodes/route.ts, episodes/[n]/{route,lock,summary}/…
        ├── episodes/[n]/beats/{route,generate,approve,reopen,versions}/…
        ├── episodes/[n]/body/{route,generate,regenerate,revert,submit-check,versions}/…
        ├── episodes/[n]/story-state/retry/route.ts
        ├── story-state/route.ts, story-state/characters/[entryId]/history/route.ts
        ├── plan-revisions/{route,preview}/…, plan-revisions/[revisionId]/{route,approve,reject,revert}/…
        ├── copyright-reports/{route,verify-chain}/…, copyright-settings/route.ts, approvals/route.ts, jobs/route.ts
        └── review-log/{summary,exports}/…, review-log/exports/[exportId]/{route,download}/…
src/server/domain/*/schemas.ts                     # 요청·응답 zod (클라이언트 공유)
src/server/events/{schemas.ts,publisher.ts}        # 5장 이벤트 스키마·XADD 래퍼(T-110, 원시 XADD/XREAD는 server/infra/events.ts, D-263)
src/server/http/{route.ts,errors.ts,idempotency.ts,pagination.ts}   # withRoute()·에러→응답 변환(01 4장, D-263)
src/server/errors/codes.ts                         # 6.1 표
```

### 8.2 Route Handler 예
```ts
// src/app/api/projects/[projectId]/documents/[docType]/approve/route.ts
export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/approve',   // 요청 로그 route 필드(D-262)
    params: z.strictObject({ projectId: z.uuid(), docType: DocumentType }),
    body: ApproveDocumentBody,          // { reason?, reportId? }
    idempotent: false,
  },
  async ({ params, body, ownerId }) => {
    const result = await documentService.approve(ownerId, params.projectId, params.docType, body);
    return json(200, result);           // 가드 실패는 서비스가 GateError/ConflictError를 throw → withRoute가 6.1 형식으로 변환
  },
);
```

### 8.3 이벤트 발행 예
```ts
// 서비스·워커 공통: 커밋 후에만 호출한다(02 1.2-4)
await db.transaction(async (tx) => { /* 전이 + 부수효과 */ });
await events.publish(projectId, 'entity.updated', { entityType: 'document', entityId, docType, status: 'approved', prevStatus: 'in_review', transition: 'TD-11', cause: { kind: 'user' } });
for (const d of staleDocs) await events.publish(projectId, 'entity.updated', { entityType: 'document', entityId: d.id, docType: d.type, status: 'stale', prevStatus: 'approved', transition: 'TD-13', cause: { kind: 'propagation', sourceType: docType } });
```

### 8.4 계약 테스트(Step 15 인계)
- 4장 표의 각 행 × 각 가드 실패 조건마다 HTTP 통합 테스트 1개(테스트 이름에 엔드포인트 번호·전이 ID·에러 코드, 예: `D-10 TD-11 warn 사유 9자 → 422 WARN_REASON_REQUIRED`).
- 5.3 스키마로 워커가 발행한 이벤트를 파싱하는 테스트(모든 `jobType` × `job.*`).
- 6.1 표와 `codes.ts`의 스냅샷 테스트, 7장 매핑의 FR이 테스트 계획에 모두 나타나는지 확인.

---

## 9. 이 문서의 결정과 후속 인계

### 9.1 이 문서에서 정한 사항(decisions.md)
| 번호 | 내용 |
|---|---|
| D-107 | 상태 전이는 동사 서브 경로 POST로 표현, 문서는 `{docType}`, 회차는 `{n}`(비폐기 행) 식별 |
| D-108 | `Idempotency-Key` 선택 헤더(Redis 24시간, 2xx만 저장, 다른 요청 422·처리 중 409) |
| D-109 | 편집·승인 요청의 선택 `baseVersionId`·`reportId`·`baseSettingsRev` 불일치는 409 `VERSION_CONFLICT` |
| D-110 | SSE 이벤트 이름은 01의 6종으로 확정, spec-plan 예시 이름은 `job.succeeded`·`entity.updated`로 대응 |
| D-111 | 커서 페이지네이션 기본(limit ≤100, 기본 50), 회차 목록만 페이지 번호 |
| D-112 | `GoneError`(410) 추가, 저작권 설정 필드명 `textWarnChars`·`textBlockChars` 확정 |
| D-113 | 무결성 검증은 동기 API(C-06) |
| D-114 | 프로젝트 목록 화면은 SSE 없이 재조회 |
| D-115 | SSE 연결 최대 30분 후 서버가 닫아 재연결 시 세션 재확인 |
| D-116 | 신규 에러 코드 11개(6.1) |
| D-117 | 작업 취소는 202 + SSE `job.failed(canceled)`로 결과 통지, 회차 검사 짝 작업 동시 취소 |
| D-118 | 보관 프로젝트에서 허용되는 쓰기성 요청: 보관 해제, 입력 필터 미리보기, 무결성 검증, 검토 기록 내보내기 |
| D-133·D-156·D-157·D-167·D-172 | (T-010 반영) 다른 문서가 정해 인계한 개정: 작업 오류 `INTERNAL`·`result.skipped`, P-09, 응답 보완 5종, A-05·A-06·`usage`·A-04 `worker`, 413 `PAYLOAD_TOO_LARGE` |
| D-241 | (T-010) P-09는 PUT(D-156 원문), 보고서 검증 위반 코드 `INPUT_FILTER_REPORT_INVALID`(422), `JobSummary.mode`는 payload `mode` 값, `EpisodeRow.nextAction` 활성 작업 값은 `cancel` |

### 9.2 후속 문서 인계
| 대상 | 인계 내용 |
|---|---|
| `01-architecture` 7.3 | `GoneError`(410) 클래스 추가(D-112) |
| `06-fr-copyright` FR-442 | 요청 필드명 확정(`textWarnChars`·`textBlockChars`) |
| Step 10 (`09-jobs-llm-pipeline`) | 5.4 단계 코드, 6.3 작업 오류 코드의 재시도 여부, 취소 확인 지점, 이벤트 발행 빈도 |
| Step 12 (UI) | 화면별 엔드포인트 사용, 5.6 무효화 규칙, `allowedActions`·`disabledReasons` 활용, `Idempotency-Key`·`baseVersionId` 전송 |
| Step 13 (NFR) | SSE 지연 목표, C-06 동기 처리 시간 상한, API 응답 시간 목표 |
| Step 14·15 | 4장 가드 표·6.1 카탈로그 기반 수용 기준·계약 테스트 |

---

## 10. 자기 검증 결과

| 검증 기준(spec-plan Step 9) | 결과 | 근거 |
|---|---|---|
| Step 4~7의 사용자 행위 FR이 모두 최소 하나의 엔드포인트에 매핑된다(매핑 표 포함) | 충족 | 7장: FR-101~161(30행, FR-110~116 묶음), FR-201~271(37개), FR-301~373(26개), FR-401~492(26개) 전부 매핑. 사용자 행위 FR(생성·편집·제출·승인·반려·재확인·되돌리기·비트·본문·확정·재실행·조정 요청/승인/거절/되돌리기·설정·내보내기·취소)은 모두 상태 변경 엔드포인트가 있다 |
| 모든 엔드포인트에 메서드, 경로, 요청/응답 예시, 에러 코드가 있다 | 충족 | 2장 표(메서드·경로·성공 코드) + 3장 엔드포인트별 요청 zod·응답 형식·에러 목록. 대표 예시 JSON은 A-01, P-01, D-03, D-10, R-01(05 FR-304), R-05(05 FR-331), 1.5 에러 예시 |
| 상태를 바꾸는 엔드포인트마다 Step 3의 가드 조건과 대응 에러 코드가 명시되어 있다 | 충족 | 3장 각 엔드포인트의 "가드(순서)"와 4장 대응표. 02 사용자 전이 TD-01·05·06·07·11·12, TE-01·05·06·07·08·14·15·16·17, TP-00·03·04·05와 취소 복구(TD-04/10, TE-03/10/13, TP-02) 전부 포함. 시스템 전이는 4장 끝에 SSE로만 알림을 명시 |
| SSE 이벤트 페이로드 스키마가 모두 정의되어 있다 | 충족 | 5.3 zod: `job.started`, `job.progress`, `job.succeeded`, `job.failed`, `entity.updated`, `resync` 6종 + 봉투(5.2)·단계 코드(5.4)·재연결 규칙(5.5) |
| (추가) 02 9.2 에러 코드 24개가 카탈로그에 모두 있다 | 충족 | 6.1 표에 24개 전부 + FR 문서 코드(`PROJECT_ARCHIVED` 등) + 신규 11개 |
