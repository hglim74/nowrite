# 13. 예외 처리·엣지 케이스·수용 기준

> **목적**: 예외 상황과 엣지 케이스의 처리 방식을 한곳에 모아 정의하고, Step 4~7(FR-1xx~4xx)의 수용 기준을 Given-When-Then(GWT)으로 통합해 "MVP 완료"를 판단하는 기준을 제공한다.
>
> **의존 문서**: `02-state-machines`(전이 ID·가드·에러 코드), `requirements/03-fr-project-documents`(FR-1xx), `requirements/04-fr-episodes`(FR-2xx), `requirements/05-fr-plan-revision`(FR-3xx), `requirements/06-fr-copyright`(FR-4xx), `design/08-api`(엔드포인트 ID·에러 카탈로그·SSE), `design/09-jobs-llm-pipeline`(재시도·타임아웃·복구). 수치 목표는 `12-nfr`를 참조만 한다.
>
> **이 문서가 새로 만드는 규칙은 없다.** 모든 기대 동작은 위 문서의 전이·가드·에러 코드로 설명되며, 이 문서는 그것을 "상황 → 기대 동작 → 사용자 안내 → 검증 기준"으로 다시 묶는다. 위 문서와 이 문서가 다르면 위 문서가 우선하고 이 문서를 고친다.

---

## 0. 표기 규칙

| 항목 | 형식 | 예 |
|---|---|---|
| 엣지 케이스 ID | `EC-<영역>-<2자리>`. 영역: `DOC`(기획 문서) · `EP`(회차) · `PR`(회차 조정) · `CR`(저작권) · `SYS`(시스템) | `EC-CR-01` |
| GWT 수용 기준 ID | `GWT-<FR 번호>-<순번>` | `GWT-250-1` |
| 원본 수용 기준 | FR 문서의 `AC-<FR 번호>-<순번>`. GWT 행의 "원본 AC" 열에 대응 AC를 적는다 | `AC-250-2` |
| 완료 정의 항목 | `DoD-<2자리>` | `DoD-07` |
| 전이·가드 | 02의 ID 그대로(`TD-xx`, `TE-xx`, `TP-xx`, `G-xxx`) | `TE-17`, `G-REPORT` |
| 엔드포인트 | 08 2장 번호 그대로 | `E-16` |
| 에러 코드 | HTTP 에러는 `422 CODE`, 작업 오류 코드는 `job:CODE`로 구분 | `422 WARN_REASON_REQUIRED`, `job:CHECK_INCOMPLETE` |
| 문서 표기 | ①~⑥ + 코드값(필요 시). ① `project_brief` ② `worldbuilding` ③ `characters` ④ `arc_structure` ⑤ `episode_outline` ⑥ `style_guide` | ②(세계관 설정) |
| 회차 기호 | **L** = 확정 회차 수(`locked_count`), **N** = 새 총 회차, **T** = 현재 총 회차 | L=40, N=60 |

- 모든 GWT의 "Then"은 HTTP 상태·에러 코드·DB 값·SSE 이벤트·화면 문구처럼 **자동 테스트로 확인 가능한 값**으로 쓴다. Step 15는 GWT ID마다 테스트 케이스를 1개 이상 연결한다.
- 공통 전제(별도 표기 없으면 모든 GWT에 적용): 로그인한 단일 소유자, 보관되지 않은 프로젝트, 기본 설정(1회 분량 5,000~6,000자·허용 오차 10% → 허용 범위 4,500~6,600자, 텍스트 유사도 경고 20자·차단 50자), 테스트는 `fake` LLM·`fake` 웹 검색 어댑터를 쓴다.

---

## 1. 예외 처리 공통 원칙

### 1.1 예외 분류와 처리 위치

| 분류 | 정의 | 발생 위치 | 응답·결과 | 상태 변화 | 예 |
|---|---|---|---|---|---|
| E1 입력 오류 | 형식·범위 위반 | Route Handler zod 검증 | 400 `VALIDATION_ERROR` + `details.fields` | 없음 | 키워드 31자 |
| E2 가드 위반 | 상태·선행 조건 불충족 | 도메인 서비스 가드(02 1.3 순서) | 409/422 + 02 9.2·08 6.1 코드 | 없음(트랜잭션 롤백) | `422 WRITING_GATE_CLOSED` |
| E3 동시성 충돌 | 활성 작업·다른 탭의 새 버전·중복 요청 | `G-NOJOB`, `baseVersionId`(D-109), `Idempotency-Key`(D-108) | 409 `JOB_ALREADY_RUNNING` / `VERSION_CONFLICT` / `IDEMPOTENCY_IN_PROGRESS` | 없음 | 생성 중 편집 저장 |
| E4 외부 의존 실패 | Claude API·웹 검색·임베딩의 일시·비재시도 오류 | 워커 `src/server/llm/retry.ts` | 호출 재시도(09 5.1) 후 작업 실패 `job:LLM_UNAVAILABLE` 등 | 02 8장 복구 전이 | 429 4회 연속 |
| E5 출력 이상 | LLM 출력이 비었거나 잘렸거나 스키마·도메인 검증 위반 | `generateValidated()`(09 10.3) | 2회 재요청 후 `job:OUTPUT_SCHEMA_INVALID` 등 | 02 8장 복구 전이 | 필수 H2 누락 |
| E6 시스템 장애 | 워커 중단·Redis 유실·DB 연결 불가·SSE 끊김 | reconciler·BullMQ stall·SSE 재연결 | 작업은 DB 기준 복구, 화면은 재조회 | 02 8장 복구 전이 | 워커 SIGKILL |

### 1.2 공통 규칙
1. **실패는 상태를 앞으로 보내지 않는다.** 작업 실패·취소·타임아웃은 항상 02 8장의 "실패·취소 시 복구" 상태로 돌아가며, 부분 결과(스트림 일부, 일부 항목만 끝난 검사)는 저장하지 않는다. 예외: 본문 기본 생성 성공 후 **분량 재조정만** 실패하면 마지막 성공 결과를 저장한다(02 8장).
2. **트랜잭션 원자성**: 가드 위반(E2·E3)은 트랜잭션 전체를 롤백하므로 버전·`Approval`·`jobs` 행이 하나도 생기지 않는다.
3. **결과는 많아야 1번 저장**: 중복 실행(stall 재실행·reconciler 재등록·취소와의 경합)에서도 결과 저장은 09 5.4-3의 `jobs` 행 잠금 확인으로 최대 1회다.
4. **진실 원천은 DB**: Redis(큐·이벤트 스트림·멱등성 키)가 유실돼도 DB의 `jobs`·상태 컬럼으로 복구한다(01 2.3, D-24).
5. **UI 비활성화는 편의**: 모든 버튼 비활성 조건은 서버 가드로 다시 검사한다(02 6.3). 엣지 케이스 테스트는 UI를 거치지 않고 API를 직접 호출해 서버 가드를 확인한다.

### 1.3 외부 의존 실패 시 저작권 판정 규칙 (필수 규칙 `R-EX-CR`)

> **외부 의존(Claude API LLM 심사, 웹 검색, 그 밖의 외부 호출)이 실패하거나 시간 초과되면, 저작권 판정은 어떤 경우에도 "통과(`pass`)"로 처리되지 않는다.**

| # | 규칙 | 근거 |
|---|---|---|
| R-EX-CR-1 | 저작권 검사(`copyright_check`)에서 적용 항목(06 FR-401 매트릭스의 `applicable = true`) 중 **하나라도** 실행에 실패하면(재시도 소진·비재시도 오류·호출 타임아웃·작업 마감 초과·거절·출력 스키마 위반 3회·취소·워커 비정상 종료) 작업 전체를 실패로 끝내고 **보고서를 만들지 않는다**. 이미 끝난 항목 결과도 저장하지 않는다. | 06 1장-4, FR-402, D-86 |
| R-EX-CR-2 | 보고서가 없으므로 대상 버전의 파생 판정은 `not_checked`("미검사")이고, 승인·확정 요청은 `G-REPORT`에서 422 `COPYRIGHT_REPORT_MISSING`으로 거절된다. "판정 없음"을 `pass`로 간주하는 기본값 분기를 코드에 두지 않는다. | 02 1.4·6.2 |
| R-EX-CR-3 | 최종 판정 집계 함수 `aggregateVerdict(items)`는 적용 항목 6종 결과가 모두 있을 때만 값을 돌려주고, 하나라도 없으면 예외를 던진다(`job:CHECK_INCOMPLETE`). 단위 테스트로 "항목 1개 누락 → 예외"를 확인한다. | 06 FR-460 |
| R-EX-CR-4 | 상태 복구: 문서는 TD-10으로 `check_entry`(`draft` 또는 `stale`), 회차는 TE-13으로 `editing`(재검사 필요). 어느 쪽도 `in_review`(승인 가능 상태)로 가지 않는다. | 02 8장 |
| R-EX-CR-5 | 고유명사 후보 상한(검사당 60개) 초과로 **검색하지 않은** 후보가 있으면 항목 판정은 최소 `warn`(R-PN-7)이다. 검사 못 한 이름이 있는 상태가 `pass`가 되지 않는다. | 06 FR-421, D-86 |
| R-EX-CR-6 | LLM이 제시한 출처 URL이 이번 검색 결과에 없으면 그 출처를 버리고, 출처 0개가 된 후보는 `block` 규칙(R-PN-2·4)을 적용하지 않고 최대 `warn`으로 둔다(환각 방지와 과소 판정 방지를 함께). | 06 FR-421 |
| R-EX-CR-7 | 생성 지시문 입력 필터의 L2(LLM) 호출이 재시도 후에도 실패하면 생성은 계속하되 `input_filter_result = { verdict: "warn", status: "l2_failed" }`로 기록한다. 프로젝트 입력 필터 작업(`input_filter`)이 실패하면 보고서를 만들지 않는다(입력 필터는 비차단, D-56·D-82). | 06 FR-411 |
| R-EX-CR-8 | 웹 검색이 **정상 응답했고 결과가 0건**인 것은 실패가 아니다. 그 후보는 `matchType = none` → R-PN-1 `pass`다. 실패(오류 응답·타임아웃·`invalid_input`·`max_uses_exceeded`)와 "결과 0건"을 코드에서 다른 분기로 구분한다. | 06 FR-421, 09 5.1 |
| R-EX-CR-9 | 실패한 검사는 `jobs.error = { code, item, cause }`(`cause` ∈ `search_failed`·`llm_failed`·`llm_output_invalid`·`timeout`·`canceled`)를 남기고, 화면은 "검사를 끝내지 못했습니다({항목}). 다시 검사하세요." + 배지 "미검사"를 표시한다. "통과"·초록색 표시를 쓰지 않는다. | 09 5.8, 06 FR-402 |

---

## 2. 엣지 케이스 카탈로그

각 표의 열: **ID · 상황(재현 조건) · 기대 동작 · 사용자 안내(화면) · 관련 FR / 전이 / 코드**. 수치·문구는 의존 문서 값을 그대로 쓴다.

### 2.1 기획 문서 (EC-DOC)

| ID | 상황 | 기대 동작 | 사용자 안내 | 관련 |
|---|---|---|---|---|
| EC-DOC-01 | **승인 문서 편집 시 연쇄 stale**: ①~⑥ 모두 `approved`, 12화 `in_review`, 1~11화 `locked`. ②를 직접 편집 저장 | ① ②만 `draft`(새 버전 `created_by = human`, `approved_version_id` 유지). ③~⑥은 `approved` 유지. 집필 게이트 닫힘 ② ②를 제출 → `pass` → 승인(내용 해시 변경) 시 **같은 트랜잭션에서** ③④⑤⑥ → `stale`(`stale_reason = upstream_changed`, `stale_source = worldbuilding`), ①은 영향 없음 ③ 같은 트랜잭션에서 12화 → `beats_draft`(TE-18) ④ 1~11화 `locked` 불변 | ②편집 직후 보드 배너 "집필 일시 정지 — ②(세계관 설정)가 수정 중입니다". 승인 후 토스트 "③④⑤⑥이 재검토 필요 상태가 되었습니다" | FR-124, FR-140, FR-270 / TD-05, TD-11, TD-13, TE-18 |
| EC-DOC-02 | **연쇄 stale을 하위부터 해소 시도**: EC-DOC-01 직후 ④가 `stale`인데 ⑤ "내용 유지 재확인" 요청 | 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`, `details.documents = [{ type: "arc_structure", status: "stale" }]`. 상태 불변 | "앞 문서(④)가 승인되지 않았습니다" | FR-120, FR-142 / TD-07, `G-DEPS` |
| EC-DOC-03 | **변경 포기**: ② 편집(`draft`) 후 승인본 버전으로 되돌리기 → 제출 → 검사 → 승인 | 승인 내용 해시가 직전 `approved_content_hash`와 같으므로 stale 전파 없음, 회차 TE-18 없음. 게이트 다시 열림 | 토스트 "집필 게이트가 열렸습니다" | FR-126, FR-140 / 02 3.2-1·3.3 |
| EC-DOC-04 | **순환 재생성**: ②를 새 내용으로 승인 → ③ stale → ③ 재생성·승인 → ④⑥ stale … 을 반복. 또는 ③ 승인이 ②를 다시 stale로 만드는지 확인 | 의존 그래프는 비순환(DAG, 02 3.1)이라 전파는 **하위 방향으로만** 일어나며 상위 문서(①②)는 하위 승인으로 절대 stale이 되지 않는다. 전파는 해시가 바뀐 승인에서만 일어나므로 "내용 유지 재확인"으로 해소하면 추가 전파 없이 끝난다. 앱 시작 시 `dependencies.ts`의 위상 정렬이 실패하면(순환 존재) 프로세스를 시작하지 않는다(단위 테스트로 6종 위상 순서 ①②③④⑤⑥ 확인) | stale 카드에 "무엇이 바뀌었나"(basis ↔ 현재 승인본 diff) | FR-140, FR-142 / TD-13, 02 3.1·3.2 |
| EC-DOC-05 | **차단 회피용 반복 재검사**: `blocked` 문서를 내용 그대로(되돌리기로 같은 해시 생성 포함) 다시 제출 | 422 `BLOCKED_CONTENT_UNCHANGED`(`details.blockedReportId`). AI 재생성 결과가 과거 `block` 해시와 같으면 TD-03으로 `draft`에 머물고 자동 검사하지 않음 | "차단된 내용과 같습니다. 걸린 부분을 수정하세요" | FR-127, FR-462 / `G-NOT-BLOCKED-HASH`, TD-03, D-36 |
| EC-DOC-06 | **생성 중 편집 충돌(같은 문서)**: ③ AI 생성 작업 `running` 중 사용자가 ③ 직접 편집 저장(D-04) 또는 되돌리기(D-07) 요청 | 409 `JOB_ALREADY_RUNNING`(`details.jobId`, `jobType = document_generation`). 새 버전 없음. 에디터의 작성 내용은 브라우저 임시본(`nowrite:draft:*`)에 남아 있어 작업 종료 후 다시 저장할 수 있다 | 토스트 "AI 생성 작업이 끝난 뒤 저장할 수 있습니다" + 에디터 상단 진행 표시 | FR-123, FR-124 / TD-05 `G-NOJOB`, D-152 |
| EC-DOC-07 | **생성 중 편집 충돌(다른 탭)**: 탭 A·B가 ② v3을 열고 A가 저장(v4) 후 B가 `baseVersionId = v3`으로 저장 | 409 `VERSION_CONFLICT`(`details.currentVersionId = v4`, `currentVersionNo = 4`). B의 내용은 저장되지 않고 임시본으로 유지 | "다른 곳에서 새 버전이 저장되었습니다. 최신 내용을 확인한 뒤 다시 시도하세요." + [차이 보기] | FR-124 / D-109 |
| EC-DOC-08 | **생성 중 근거 문서 변경**: ④ AI 생성 `running` 중 ③이 새 내용으로 승인됨(③과 ④는 다른 대상이라 `G-NOJOB`이 막지 않음) | 생성 결과 저장 시 payload 근거 ≠ 현재 ③ `approved_version_id` → TD-03: 버전은 저장하고 상태 `draft`, 자동 검사 없음, `warning = basis_outdated` | 에디터 경고 "생성 중 앞 문서(③)가 바뀌었습니다. 다시 생성하거나 검토 후 제출하세요" | FR-121 / TD-02, TD-03 |
| EC-DOC-09 | **빈 LLM 출력**: 생성 응답 본문이 공백뿐이거나 0자 | 출력 검증 실패(`domain`) → 같은 호출 2회 재요청(총 3번) → 모두 실패면 `job:OUTPUT_SCHEMA_INVALID`. 새 버전 없음, 문서 상태 그대로(TD-04) | "AI 응답 형식이 올바르지 않아 저장하지 못했습니다. 다시 시도하세요." | FR-121 / TD-04, 09 5.1·10.3 |
| EC-DOC-10 | **비정상 LLM 출력**: `stop_reason = max_tokens`(잘림), 필수 H2 섹션 누락, ⑤ `### n화:` 범위 밖 번호, `<<<NOTES>>>` 마커 위조 | 잘림·섹션 누락·범위 위반은 EC-DOC-09와 같이 2회 재요청 후 `job:OUTPUT_SCHEMA_INVALID`. 사용자 텍스트 속 `<<<`·`>>>`는 `sanitizeUserText()`가 치환하므로 마커 위조가 파싱에 영향을 주지 않는다. 재요청 메시지에는 위반 요약 최대 5건만 붙이고 직전 응답 원문은 넣지 않는다 | 같음 | FR-110, FR-121 / D-47, D-139, D-144 |
| EC-DOC-11 | **모델 거절**: 서버 측 대체 모델까지 `stop_reason = refusal` | 재시도 없이 `job:LLM_REFUSED`(`jobs.error.cause = stop_details.category`), 상태 그대로 | "AI가 이 요청을 처리하지 않았습니다. 지시를 바꿔 다시 시도하세요." | FR-121, FR-122 / D-131, 09 8.3 |
| EC-DOC-12 | **맥락 과대**: 문서 생성 맥락이 입력 400,000 토큰 초과 | 축소 없이 `job:CONTEXT_TOO_LARGE`(비재시도), 상태 그대로 | "생성 맥락이 너무 큽니다…" | FR-121 / D-128 |
| EC-DOC-13 | **변경 없는 저장**: 정규화 후 해시가 현재 버전과 같은 편집 저장 | `200 { changed: false }`, 새 버전·전이 없음(`blocked`·`approved`도 상태 유지) | 토스트 "변경 사항이 없습니다" | FR-124 / D-53 |
| EC-DOC-14 | **본문 길이 초과**: 200,001자 저장 | 400 `VALIDATION_ERROR`(field `content`) | 필드 메시지 "본문은 200,000자 이하여야 합니다" | FR-124 / TD-05 |

### 2.2 회차 (EC-EP)

| ID | 상황 | 기대 동작 | 사용자 안내 | 관련 |
|---|---|---|---|---|
| EC-EP-01 | **분량 재조정 반복 실패**: 기본 생성 3,900자 → 재조정 1회 4,300자 → 2회 4,420자(허용 범위 4,500~6,600 밖) | 재조정은 최대 2회(목표 ⌊(5,000+6,000)/2⌋ = 5,500자)로 멈추고, 마지막 결과(4,420자)를 버전으로 저장해 `checking` 진행(TE-09). 분량 결과 `status = below`, `attempts.length = 2`. 확정은 막지 않는다 | 분량 배지 "허용 범위보다 80자 짧습니다", 확정 모달 경고 목록에 같은 문구 | FR-231, FR-232 / TE-09, D-15, D-65 |
| EC-EP-02 | **재조정 호출 자체 실패**: 기본 생성 성공 후 재조정 LLM 호출이 재시도 소진 | 작업 실패로 보지 않고 마지막 성공 결과(기본 생성)를 저장해 TE-09로 진행, 분량 경고 표시 | EC-EP-01과 같음 | FR-232 / 02 8장 |
| EC-EP-03 | **일관성 검사 실패 후 확정 시도**: 자동 검사 중 `consistency_check`가 `job:CHECK_INCOMPLETE`로 실패(저작권 검사는 `pass`로 완료) | 합류 규칙으로 TE-13 → `editing`. 저작권 보고서는 저장되지만 상태가 `editing`이므로 확정(E-16) 요청은 409 `EPISODE_INVALID_TRANSITION`. 재검사(TE-15) 후 `in_review`가 되어야 확정 가능 | 확정 버튼 비활성 "재검사가 필요합니다", 에디터 오류 배너 "검사를 끝내지 못했습니다(일관성 검사). 다시 검사하세요." | FR-230, FR-244, FR-250 / TE-13, TE-15, D-122 |
| EC-EP-04 | **일관성 지적이 있는 상태로 확정**: `in_review`, 지적 high 2건·medium 1건, 저작권 `pass` | 200 `locked`(지적은 확정을 막지 않는 경고, D-38) | 확정 모달 경고 "높음 2 · 중간 1" + 높음 항목 `message` 최대 3개 | FR-234, FR-250 / TE-17 |
| EC-EP-05 | **확정 후 설정 문서 변경**: 1~12화 `locked`, 13화 `beats_approved`. ③을 새 내용으로 승인 | 1~12화는 `locked` 그대로(본문·요약·상태 기록 불변). 13화는 TE-18로 `beats_draft`(`resetReason.documents = ["characters"]`). ④⑤⑥ stale(③의 전이적 하위)로 게이트 닫힘. 재승인 후 13화 이후 생성 맥락은 새 승인본을 쓴다. 이후 일관성 검사가 과거 확정 회차와의 모순을 지적하면 KPI-6 집계 대상(D-80) | 13화 배너 "근거 문서(③)가 바뀌어 비트부터 다시 확인해야 합니다". 확정 회차 도움말 "확정 회차는 수정할 수 없습니다. 다음 회차에서 바로잡거나 설정 문서를 수정하세요" | FR-251, FR-270 / TE-18, 02 4.3-1 |
| EC-EP-06 | **최종화 처리**: T=100, 1~99화 `locked`, 100화 확정 | 200 `locked`, 응답 `nextEpisode.number = null`. `episode_summary`·`state_extraction`은 다른 회차와 똑같이 실행된다(조정·일관성 검사 근거로 필요). 101화 행은 없고(E-02 `101` → 404 `EPISODE_NOT_FOUND`), 프로젝트 상태값은 추가하지 않는다(보드는 "확정 100 / 총 100화"). 이후 회차를 더 쓰려면 회차 조정 늘리기(TP-00, N > 100)만 가능. 줄이기는 N ≥ L = 100이고 N ≠ T여야 하므로 불가(N=100 → 422 `TOTAL_UNCHANGED`, N<100 → 422 `TOTAL_BELOW_LOCKED_COUNT`) | 배너 "마지막 회차를 확정했습니다", "다음 회차로 이동" 버튼 없음 | FR-250, FR-303 / TE-17, TP-00 |
| EC-EP-07 | **총 회차 1화 프로젝트**: T=1, 1화 확정 | EC-EP-06과 같은 처리(1화가 최종화). `G-ORDER`·`G-STATE-READY`는 n=1이라 항상 참 | 같음 | FR-102, FR-203 |
| EC-EP-08 | **요약·상태 기록 실패**: 12화 확정 후 `episode_summary` 실패 | 12화 `locked` 유지, 13화 비트 생성·본문 생성 422 `STORY_STATE_NOT_READY`(`details.failed = true`). "요약 다시 실행"(E-17) 202 → 성공 후 13화 진행 가능 | 회차 목록·12화·13화 에디터 상단 "12화 요약 생성에 실패했습니다(오류 요약). 다시 실행하세요" + [요약 다시 실행] | FR-254 / 02 5.4, D-68 |
| EC-EP-09 | **비트 수가 바뀐 뒤 옛 본문으로 되돌리기**: 본문 v2(구간 4개) 이후 비트를 5개로 바꿔 v3 생성, v2로 되돌리기 | 422 `EPISODE_VERSION_INCOMPATIBLE`(`details.versionSegments = 4`, `currentBeats = 5`) | "현재 비트 수(5)와 구간 수(4)가 달라 되돌릴 수 없습니다" | FR-245 / D-70 |
| EC-EP-10 | **생성 결과가 과거 차단 본문과 같음**: 비트 단위 재생성 결과의 해시가 과거 `block` 버전 해시와 같음 | 버전은 저장하고 TE-09 대신 `editing`으로 감(자동 검사 없음) | "차단된 본문과 같은 결과가 나왔습니다. 직접 수정하거나 다시 생성하세요" | FR-241, FR-462 / TE-09 |
| EC-EP-11 | **순서 위반**: 11화 `in_review`인데 12화 비트 생성 | 422 `EPISODE_ORDER_VIOLATION`(`details.requiredLockedNumber = 11`) | "이전 회차를 먼저 확정하세요" | FR-203 / `G-ORDER` |
| EC-EP-12 | **본문 생성 중 게이트 닫힘**: 13화 `generating` 중 ②가 편집되어 `draft` | 작업은 중단하지 않고 `checking` → `in_review`/`blocked`/`editing`까지 정상 진행. 확정·재검사·재생성은 422 `WRITING_GATE_CLOSED`, 본문 편집은 허용(TE-14) | "집필 일시 정지 — ②가 수정 중입니다" | FR-223 / 02 4.3-2·3 |
| EC-EP-13 | **확정 회차 수정 시도**: `locked` 12화에 본문 저장·비트 저장·재생성·되돌리기·비트 다시 열기 | 각각 409 `EPISODE_INVALID_TRANSITION`(`details.status = locked`). 잠금 해제 API 경로 없음 | 에디터 읽기 전용, "확정 회차는 수정할 수 없습니다" | FR-251 / D-43, D-69 |
| EC-EP-14 | **본문 맥락 과대**: 6단계 축소 후에도 입력 160,000 토큰 초과 | `job:CONTEXT_TOO_LARGE`, 상태 `pre_job_status`로 복귀(TE-10) | "생성 맥락이 너무 큽니다. 비트 수나 등장인물을 줄여 다시 시도하세요." | FR-221 / D-64, TE-10 |
| EC-EP-15 | **본문 구간 마커 위반**: 본문 출력의 `<<<BEAT k>>>` 개수 ≠ 비트 수 | 출력 검증 실패 → 2회 재요청 → `job:OUTPUT_SCHEMA_INVALID`, `pre_job_status` 복귀 | EC-DOC-09 문구 | FR-222 / D-61, TE-10 |
| EC-EP-16 | **⑤에 n화 항목 없음**: ⑤에 37화 항목이 없는데 37화 비트 생성 | 거절하지 않고 ④ 아크·앞뒤 회차 항목으로 생성, `outline_missing` 경고 | 비트 패널 경고 "⑤에 37화 아웃라인이 없어 ④ 구성으로 생성했습니다" | FR-211 / D-62 |

### 2.3 회차 조정 (EC-PR)

| ID | 상황 | 기대 동작 | 사용자 안내 | 관련 |
|---|---|---|---|---|
| EC-PR-01 | **확정 회차 수와 같은 값으로 축소**: T=100, L=40, 41화 `in_review`, N=40 요청 → 승인 | 요청 202(N ≥ L). 조정안은 "40화에서 완결" **1안**(떡밥 처리는 `drop`·`leave_unresolved`만). 승인 시 `total_episodes = 40`, 41화 `discarded`(버전·보고서·`Approval` 보존, 읽기 전용), 42~100화 `pending` 59행 삭제, ④⑤ `stale`(`plan_revision`). ⑤ 재구성은 41화 이후 항목 삭제만 | 미리보기 "41화 폐기 · 42~100화 삭제(59행)", 승인 모달 경고 "41화가 폐기됩니다(되돌리기로 복구되지 않음)" | FR-302-5, FR-304, FR-322, FR-343 / TP-03, TE-19, TE-20 |
| EC-PR-02 | **확정 회차 수 미만 축소**: L=40, N=39 | 422 `TOTAL_BELOW_LOCKED_COUNT`(`details.lockedCount = 40`, `minAllowed = 40`), `PlanRevision` 행 없음 | 입력란 아래 "확정 회차 수(40화)보다 적게 줄일 수 없습니다" | FR-303 / TP-00 ③ |
| EC-PR-03 | **현재 값 그대로 요청**: T=100, N=100 | 422 `TOTAL_UNCHANGED` | "현재 총 회차와 같습니다" | FR-303 / TP-00 ② |
| EC-PR-04 | **회차 생성 중 조정**: 41화 `generating`(또는 `checking`) 중 N=60 요청 → 승인 | 요청은 202(허용). 회차 작업은 계속 진행. 승인은 409 `EPISODE_JOB_RUNNING`(`details.episodeNumber = 41`), 조정 `proposed` 유지. 작업이 끝나 41화 `in_review`가 된 뒤 승인 200 | 승인 버튼 비활성 "회차 생성 작업이 끝난 뒤 승인할 수 있습니다" | FR-331, FR-343 / TP-03 ①, `G-NO-EPISODE-JOB` |
| EC-PR-05 | **④⑤ 작업 중 승인**: ④에 AI 생성 작업 `running`(상태는 `approved`) 중 조정 승인 | 409 `JOB_ALREADY_RUNNING`(TP-03 ②) | "④⑤ 작업이 끝난 뒤 승인할 수 있습니다" | FR-331 / TP-03 ② |
| EC-PR-06 | **요청 후 ④⑤ 승인본 변경**: 조정 요청 후 ⑤를 새 내용으로 재승인, 조정 승인 시도 | 422 `PLAN_REVISION_OUTDATED`(`details.basis`, `current`) | "조정안 작성 후 ④⑤가 바뀌었습니다. 새로 요청하세요" | FR-331 / TP-03 ④ |
| EC-PR-07 | **진행 중 조정이 있는데 새 요청**: 조정 A `proposed` 상태에서 조정 B 요청 또는 되돌리기 요청 | 409 `PLAN_REVISION_IN_PROGRESS`(`details.revisionId = A`) | "진행 중인 조정을 먼저 승인하거나 거절하세요." | FR-303, FR-362 / TP-00 ④, TP-05 |
| EC-PR-08 | **요청~승인 사이 확정 증가**: L=40에서 N=60 요청, 승인 전 41~43화 확정 | 조정안은 무효가 아니며 승인 200, `lockedCountAtRequest = 40`, `lockedCountAtApproval = 43`, 남은 구간 44~60. N=41로 요청했다면(L=42) 승인 422 `TOTAL_BELOW_LOCKED_COUNT`, `proposed` 유지 | 승인 모달 "조정안 작성 후 41~43화가 확정되었습니다. … 44화부터 반영됩니다." | FR-302 / TP-03 ③, D-73 |
| EC-PR-09 | **연속 조정 후 롤백**: R1(100→120) 승인·④⑤ 재승인, R2(120→90) 승인·④⑤ 재승인, L=50 | ① R1 되돌리기 → 409 `PLAN_REVISION_NOT_LATEST`(`details.latestRevisionId = R2`) ② R2 되돌리기 → 201, 새 조정 R3 `proposed`(90→120, `revertsRevisionId = R2`, LLM 없음) ③ R3 승인 → 91~120화 `pending` 새 행, ④⑤ `stale` ④ R2 승인 때 폐기된 회차는 복구되지 않음 ⑤ ④⑤ 재승인 후 R3도 최신 승인 조정이므로 되돌리기 가능(결과적으로 120→90) | 이력 화면에서 R1 되돌리기 버튼 비활성 "가장 최근 조정(#R2)만 되돌릴 수 있습니다." | FR-360, FR-361, FR-362 / TP-05, D-78 |
| EC-PR-10 | **조정 직후 즉시 되돌리기**: R 승인 직후(④⑤ `stale`) 되돌리기 | 422 `PLAN_REVISION_PREREQUISITE` | "되돌리려면 먼저 ④⑤를 현재 총 회차 기준으로 재승인해야 합니다" | FR-360 / TP-05 |
| EC-PR-11 | **되돌릴 수 없는 롤백**: R(100→120) 뒤 105화까지 확정 후 R 되돌리기 | 422 `TOTAL_BELOW_LOCKED_COUNT` | "이미 105화까지 확정되어 100화로 되돌릴 수 없습니다." | FR-362 |
| EC-PR-12 | **조정안 생성 실패·취소**: `plan_revision` 작업이 `job:LLM_UNAVAILABLE` 또는 사용자 취소 | 조정 `failed`, `total_episodes`·회차 행·④⑤ 상태 불변. 새 요청 202 가능 | 토스트 "조정안 생성에 실패했습니다" + [다시 요청] | FR-330 / TP-02 |
| EC-PR-13 | **④ 재구성이 확정 구간을 바꿈**: L=40, AI 재구성 결과에서 확정 아크(1~25화) 목표 문장이 바뀜 | 출력 스키마 오류로 2회 재요청 → 소진 시 `job:LOCKED_RANGE_MODIFIED`, ④ `stale` 유지 | 05 FR-341 문구 | FR-341 / D-76 |
| EC-PR-14 | **④⑤ 작성 후 설정에서 총 회차 변경**: ④ 버전이 1개 이상인데 P-04로 `totalEpisodes` 변경 | 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` | "④⑤를 작성한 뒤에는 회차 조정으로만 총 회차를 바꿀 수 있습니다" | FR-107, FR-301 / D-50 |
| EC-PR-15 | **압축안 미선택 승인**: 줄이기 조정안 옵션 2개 이상인데 `selectedOptionId` 없이 승인 | 400 `VALIDATION_ERROR`(field `selectedOptionId`) | 모달 필드 메시지 "압축안을 선택하세요" | FR-320 / D-75 |

### 2.4 저작권 (EC-CR)

| ID | 상황 | 기대 동작 | 사용자 안내 | 관련 |
|---|---|---|---|---|
| EC-CR-01 | **웹 검색 실패**: ② 검사 중 `proper_noun` 단계 웹 검색이 HTTP 503을 3번(최초+재시도 2회) 반환 | R-EX-CR-1: 작업 실패 `job:CHECK_INCOMPLETE`, `jobs.error.item = "proper_noun"`, `cause = "search_failed"`. `copyright_reports` 증가 0. ② 상태 = `check_entry`(TD-10). 파생 판정 `not_checked`. 승인 요청 시 422 `COPYRIGHT_REPORT_MISSING` | 배지 "미검사", 오류 배너 "검사를 끝내지 못했습니다(고유명사 웹 검색). 다시 검사하세요." + [다시 검사] | FR-402, FR-421 / TD-10, 1.3 |
| EC-CR-02 | **웹 검색 타임아웃**: 검색 호출이 60초 안에 응답하지 않음(재시도 포함 모두) | EC-CR-01과 같음, `cause = "timeout"`. 회차 검사였다면 TE-13 → `editing` | 같음 | FR-402 / 09 5.3, TE-13 |
| EC-CR-03 | **웹 검색 결과 0건(정상)**: 검색 공급자가 정상 응답했고 결과 0건 | 실패 아님(R-EX-CR-8). 후보 `matchType = none` → `pass`, `checkedNames`에 기록 | 보고서 "검사한 고유명사 n개" 목록에 표시 | FR-421 |
| EC-CR-04 | **LLM 심사 실패**: `plot_similarity` 호출이 529 4번(최초+재시도 3회) | 작업 실패 `job:CHECK_INCOMPLETE`, `cause = "llm_failed"`, 보고서 없음, 상태 복구(문서 `check_entry` / 회차 `editing`) | "검사를 끝내지 못했습니다(설정·플롯 유사도). 다시 검사하세요." | FR-402 / R-EX-CR-1 |
| EC-CR-05 | **LLM 심사 출력 이상**: `quotation`·`trademark_person` 심사 출력이 스키마 위반 3회 연속 | 작업 실패 `cause = "llm_output_invalid"`, 보고서 없음 | 같음(항목명 "인용·상표") | FR-402 / AC-402-3 |
| EC-CR-06 | **LLM 심사 거절**: 심사 호출이 대체 모델까지 거절 | 작업 실패(보고서 없음), 판정은 `pass`가 아니라 "미검사" | 같음 | FR-402 / 09 8.3 |
| EC-CR-07 | **고유명사 후보 상한 초과**: 신규 후보 75개 | 60개만 검색, `notSearched` 15개, 항목 판정 최소 `warn`(R-PN-7) | 보고서 "검사하지 못한 고유명사 15개" | FR-421 / R-EX-CR-5 |
| EC-CR-08 | **LLM 출처 URL 환각**: LLM이 `exact`/`high`로 분류했지만 제시 URL이 검색 결과에 없음 | 출처 버림 → `sources` 0개 → `warn`(R-PN-5) | 경고 근거 카드 "출처 확인 불가" | FR-421 / R-EX-CR-6 |
| EC-CR-09 | **경고 사유 미입력**: 최신 판정 `warn`, 승인(D-10)·확정(E-16)을 `reason` 없이 / `"    짧은사유   "`(trim 후 4자) / 9자로 요청 | 422 `WARN_REASON_REQUIRED`(`details.minLength = 10`, `actualLength`, `reportId`), `Approval` 미생성, 상태 불변. 2,001자는 400 `VALIDATION_ERROR`. 10자 정확히는 200(trim된 값 저장). DB BEFORE INSERT 트리거도 같은 조건을 거부(D-95) | 사유 모달 카운터 "4/2,000", 10자 미만이면 확인 버튼 비활성, 서버 거절 시 모달 안 빨간 글씨 | FR-461 / `G-REASON`, D-37 |
| EC-CR-10 | **차단 후 직접 편집(문서)**: `blocked` ②의 걸린 구간을 편집 저장 → 제출 | 저장 시 TD-05 → `draft`(새 버전 `human`), 제출(TD-06) 시 해시가 차단 버전과 다르면 202 → 재검사. 이전 `block` 보고서 보존 | 저장 후 배지 "미검사", [검토 요청] 활성 | FR-462 / TD-05, TD-06 |
| EC-CR-11 | **차단 후 직접 편집(회차)**: `blocked` 13화 본문 편집 저장 → 재검사 | TE-14 → `editing` → TE-15 → `checking`. 같은 해시면 422 `BLOCKED_CONTENT_UNCHANGED` | "재검사가 필요합니다" | FR-240, FR-244, FR-462 / TE-14, TE-15 |
| EC-CR-12 | **차단 후 내용 변경 없는 저장**: `blocked` 문서를 그대로 저장 | `200 { changed: false }`, `blocked` 유지 | "변경 사항이 없습니다" | FR-462 / AC-462-1 |
| EC-CR-13 | **차단 후 기준값 상향으로 우회 시도**: 텍스트 유사도 차단만 걸린 상태에서 차단 기준 50→200 변경 후 같은 내용 재검사 | 기존 보고서·상태 불변, 재검사 422 `BLOCKED_CONTENT_UNCHANGED` | "기준값을 바꿔도 이미 차단된 내용은 통과시킬 수 없습니다" | FR-442, FR-462 / D-89 |
| EC-CR-14 | **차단 상태에서 승인·확정**: `blocked`에서 D-10 또는 E-16 | 422 `COPYRIGHT_BLOCKED`(`details.reportId`) | "저작권 차단 — 수정 후 재검사가 필요합니다" | FR-462 / 02 1.3-3 |
| EC-CR-15 | **검사 중 대상 편집**: 문서 `copyright_check` 중 편집 저장 / 회차 `checking` 중 본문 저장 | 409 `JOB_ALREADY_RUNNING`(활성 작업 확인이 전이 허용 확인보다 먼저, 02 1.3) | "검사 중입니다. 검사가 끝난 뒤 저장하거나 [검사 취소]하세요" | FR-124, FR-240 / `G-NOJOB` |
| EC-CR-16 | **검사 등록 후 기준값 변경**: 검사 `queued` 상태에서 차단 기준 50→80 | 그 검사의 `settingsSnapshot.textBlockChars = 50`. 변경은 다음 검사부터 | 설정 화면 "다음 검사부터 적용됩니다" | FR-402, FR-442 / D-85 |
| EC-CR-17 | **회차 짝 검사 한쪽 실패**: 회차 저작권 `pass` 완료, 일관성 검사 실패 | 저작권 보고서 저장, TE-13 → `editing`. 확정하려면 재검사(TE-15) 필요 | EC-EP-03과 같음 | FR-230, FR-235 / TE-13 |
| EC-CR-18 | **증빙 변조 시도**: `UPDATE copyright_reports …` 또는 `DELETE FROM approvals …` 직접 실행 | DB 트리거가 거부(오류 `append_only_table`). 해시 체인 일일 검증에서 불일치 시 error 로그·알림 | 검토 기록 화면 배너 "무결성 불일치가 감지되었습니다" | FR-471 / D-87, D-173 |
| EC-CR-19 | **텍스트 색인 미완료**: 같은 소유자의 `text_index` 작업이 검사 시점에 아직 활성 | 최대 120초 대기 후에도 남으면 계산을 진행하고 `jobs.result.corpusPendingSourceIds`와 warn 로그를 남긴다(내부 색인 지연이며 외부 의존 실패가 아니다) | 보고서 상세 "색인 대기 중이던 출처 n개는 비교에서 빠졌습니다" | FR-440 / D-129 |

### 2.5 시스템 (EC-SYS)

| ID | 상황 | 기대 동작 | 사용자 안내 | 관련 |
|---|---|---|---|---|
| EC-SYS-01 | **Claude API 레이트 리밋**: 응답 429(`retry-after: 20`) 2회 후 성공 | 호출 재시도: 대기 max(20, 2)초 → max(20, 8)초, 3번째 성공 → 작업 `succeeded`. `llm.call` 로그 `purpose = retry_transient` 2줄. 재시도 중 상태 변화 없음 | 진행 표시 유지(별도 안내 없음) | 09 5.1, NFR-301 |
| EC-SYS-02 | **Claude API 레이트 리밋 지속**: 429·529가 4번 연속(대기 2→8→30초, ±20% 지터, `retry-after` 상한 120초) | `job:LLM_UNAVAILABLE`, 02 8장 복구(예: 본문 생성 → `pre_job_status`, 문서 검사 → `check_entry`, 회차 검사 → `editing`). 30분 안에 같은 작업 종류 3회 실패면 웹훅 알림 | 토스트 "AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요." + [다시 시도] | 09 5.1·5.8, NFR 8.3 |
| EC-SYS-03 | **Claude API 장애(비재시도)**: 401(키 오류)·400 | 재시도 없이 즉시 `job:LLM_UNAVAILABLE`(J5·J6은 `job:CHECK_INCOMPLETE`) | 같음 | 09 5.1 |
| EC-SYS-04 | **스트림 무응답**: 생성 스트림이 60초 동안 이벤트 0개 | 호출 중단 → 일시 오류로 재시도(5.1). 부분 스트림은 폐기 | 진행 표시 유지 | 09 5.3 |
| EC-SYS-05 | **작업 마감 초과**: 대기 합계가 작업 마감(예: J3 1,200초)을 넘음 | 더 기다리지 않고 최종 실패, 02 8장 복구 | "작업 시간이 초과되었습니다. 다시 시도하세요." | 09 5.1·5.3 |
| EC-SYS-06 | **워커 비정상 종료(실행 중 작업)**: J3 실행 중 워커 SIGKILL → 재기동 | BullMQ stall 감지 → 1회 재실행(재기동 후 90초 안에 시작). 재실행이 다시 stall되거나 시작되지 않으면 reconciler가 `started_at < now() − (타임아웃 + 120초)`에서 `job:JOB_TIMEOUT` + 복구. `episode_versions` 새 행 ≤ 1 | 재실행 중 진행 표시 유지 / 실패 시 시간 초과 문구 | NFR-303, 09 5.2·5.3 |
| EC-SYS-07 | **워커 전체 중단**: 워커 프로세스가 기동되지 않음(하트비트 45초 이상 없음) | 새 작업은 `jobs.status = queued`로 남고 자동 실패시키지 않는다(워커 복구 시 처리). `/api/health`는 HTTP 200 + `worker: "missing"`, `status: "degraded"`. 하트비트 누락 45초·`queued` 5분 정체 시 웹훅 알림. 사용자는 `queued` 작업을 취소할 수 있고(J-03) 같은 트랜잭션에서 복구 전이가 실행된다 | 프로젝트 화면 60초 이내 배너 "작업 처리기가 응답하지 않습니다. 생성·검사가 진행되지 않습니다." | NFR 8.2·8.3, 09 5.5 |
| EC-SYS-08 | **Redis 데이터 유실**: Redis 재시작으로 큐·이벤트 스트림·멱등성 키·로그인 실패 카운터가 사라짐 | ① `queued` 작업은 reconciler가 60초 주기로 같은 `jobId`로 재등록(유실 후 120초 안) ② `running`이던 작업은 실행 중인 워커가 DB 트랜잭션으로 결과를 저장하거나, 그렇지 못하면 reconciler 타임아웃(`job:JOB_TIMEOUT`)으로 마감 ③ SSE `Last-Event-ID`가 스트림에 없으므로 `resync`(`reason = stream_trimmed`) → 클라이언트가 프로젝트 쿼리 전체 재조회 ④ 세션은 DB(`sessions`)에 있으므로 로그아웃되지 않음 ⑤ 멱등성 키 유실로 생길 수 있는 중복 요청은 `G-NOJOB`(409)이 막는다 | 화면 자동 갱신(별도 안내 없음) | NFR-304, 08 5.5, 01 2.3-2 |
| EC-SYS-09 | **Redis 연결 불가(일시)**: 상태 변경 요청 처리 중 `queue.add` 실패 | 도메인 트랜잭션은 이미 커밋되었으므로 API는 202를 돌려주고 `jobs` 행은 `queued`로 남는다. Redis 복구 후 reconciler가 재등록. `/api/health`는 503 `SERVICE_UNAVAILABLE`(`details.redis = false`) | SSE 끊김 처리(EC-SYS-11)로 이어짐 | 01 2.3-2, 08 6.1 |
| EC-SYS-10 | **SSE 짧은 끊김**: 네트워크가 10초 끊겼다 복구 | `retry: 3000` 후 `Last-Event-ID`로 자동 재연결, 서버가 다음 이벤트부터 재생. 클라이언트는 마지막 처리 Stream ID 이하 이벤트를 무시(중복 토스트 없음). 재연결 `open` 시 `GET …/jobs?active=true`와 현재 화면 쿼리 1회 재조회 | 없음(자동) | 08 5.5-1·2·5·7 |
| EC-SYS-11 | **SSE 장시간 끊김**: `error` 이벤트 연속 3회 | `GET /api/auth/session` → 401이면 로그인 화면, 아니면 EventSource를 닫고 지수 백오프(3→6→12→30초 상한) 재연결. 30초 이상 연결 안 된 동안 활성 작업 화면은 10초 간격 `GET /api/jobs/{jobId}` 폴링 | 상단 연결 표시 "실시간 연결이 끊겼습니다. 10초마다 상태를 확인합니다" | 08 5.5-4·6 |
| EC-SYS-12 | **SSE 서버 측 종료**: 연결 30분 경과 | 서버가 연결을 닫고, 브라우저가 3초 뒤 재연결하면서 세션을 다시 확인 | 없음 | D-115 |
| EC-SYS-13 | **DB 연결 불가**: Postgres 중단 | API 500 `INTERNAL_ERROR`, `/api/health` 503(`details.db = false`). 워커는 결과 저장 실패 → 작업은 DB 복구 후 stall·타임아웃 경로로 정리. Docker `restart: unless-stopped`로 자동 재기동 | 토스트 "요청을 처리하지 못했습니다. 다시 시도하세요." + [다시 시도](같은 `Idempotency-Key`) | NFR-307, 08 6.1 |
| EC-SYS-14 | **중복 요청(더블 클릭)**: 같은 `Idempotency-Key`로 본문 생성 요청 2회가 50ms 간격 | 두 번째는 409 `IDEMPOTENCY_IN_PROGRESS`(처리 중) 또는 첫 응답 재사용(완료 후). 키 없이 2회면 두 번째는 409 `JOB_ALREADY_RUNNING`. `jobs` 행 1개 | 버튼은 요청 중 비활성 | 08 1.7, D-108 |
| EC-SYS-15 | **세션 만료 중 편집**: 에디터 작성 중 세션 만료, 저장 시 401 | 401 `UNAUTHENTICATED`. 브라우저 임시본은 지우지 않고(D-176) 재로그인 후 복원 제안 | "로그인이 만료되었습니다. 다시 로그인하면 작성 중인 내용을 복원합니다" | D-176 |
| EC-SYS-16 | **보관 프로젝트 변경 시도**: 보관된 프로젝트에서 문서 생성 요청 | 409 `PROJECT_ARCHIVED`(404 확인 직후 평가) | 보관 배너, 모든 편집 버튼 숨김 | FR-108, D-118 |

**영역별 개수**: DOC 14 · EP 16 · PR 15 · CR 19 · SYS 16 (각 영역 최소 4개 기준 충족).

---

## 3. 오류 메시지·사용자 안내 원칙

### 3.1 문구 작성 규칙
| # | 규칙 | 좋은 예 | 나쁜 예 |
|---|---|---|---|
| M-1 | **원인 1문장 + 다음 행동 1문장**, 합계 120자 이하. `message`는 서버가 채우고 화면은 그대로 표시(08 6.2) | "이미 105화까지 확정되어 100화로 되돌릴 수 없습니다." | "오류가 발생했습니다." |
| M-2 | **구체적 수치·대상**을 넣는다: 문서는 "①~⑥ + 이름", 회차는 "n화", 글자 수는 현재값·기준값 | "사유는 10자 이상 입력하세요(현재 4자)." | "사유가 너무 짧습니다." |
| M-3 | **상태를 사실대로** 말한다. 실패·미검사를 성공처럼 표현하지 않는다. 저작권 검사 실패는 "미검사"·"검사를 끝내지 못했습니다"로만 쓰고 초록색·체크 아이콘을 쓰지 않는다(R-EX-CR-9) | "검사를 끝내지 못했습니다(고유명사 웹 검색). 다시 검사하세요." | "검사 완료" |
| M-4 | **사용자 책임으로 돌리지 않는다**. "잘못 입력"·"실패하셨습니다" 대신 조건을 말한다 | "총 회차는 1~500 사이여야 합니다." | "잘못된 값을 입력하셨습니다." |
| M-5 | **내부 정보 비노출**: 스택·SQL·원고 일부·API 키·모델 원시 오류는 화면에 쓰지 않는다. 에러 코드는 "자세히" 펼침 안에 `오류 코드: CHECK_INCOMPLETE · 작업 ID 앞 8자`로만 표시(문의·로그 대조용) | 펼침 "오류 코드: LLM_UNAVAILABLE · job 3f2a91c0" | "AnthropicError 529 overloaded_error at …" |
| M-6 | **되돌릴 수 없는 행위는 사전에 경고**: 확정(잠금 해제 불가), 줄이기 승인(폐기·삭제 회차 수), 보관 | "확정하면 본문과 비트를 수정할 수 없습니다(잠금 해제 불가)." | (경고 없이 실행) |
| M-7 | 같은 코드는 어디서나 같은 문구. 문구 원본은 02 6.3(비활성 이유), 03~06 FR(오류 문구), 08 6.2, 09 5.8(작업 오류). 이 문서는 새 문구를 만들지 않고 위 원본을 따른다 | — | 화면마다 다른 표현 |
| M-8 | 존댓말 평서형(…습니다/…하세요), 느낌표·이모지 없음, 숫자는 천 단위 쉼표(5,000자) | — | "앗! 실패했어요 😢" |

### 3.2 표시 위치 규칙 (11-ui-screens 3·4장과 동일)
| 분류(1.1) | 표시 위치 | 유지 시간 | 행동 버튼 |
|---|---|---|---|
| E1 입력 오류(400) | 해당 필드 아래 빨간 글씨 + 첫 오류 필드 포커스. 필드가 화면에 없으면 토스트 | 수정할 때까지 | 없음 |
| E2 가드 위반(409·422) | 모달·패널 안이면 그 안에 빨간 글씨(모달을 닫지 않음), 모달 밖 버튼이면 토스트. 대상 쿼리 무효화로 버튼 상태 재계산 | 오류 토스트는 사용자가 닫을 때까지 | 해당 시 [보기] |
| E3 동시성 충돌 | `JOB_ALREADY_RUNNING`: 토스트 + 활성 작업 표시 / `VERSION_CONFLICT`: 모달 + [차이 보기] | 닫을 때까지 | [차이 보기] |
| E4·E5 작업 실패 | SSE `job.failed` 수신 탭에서만 토스트(같은 `jobId` 1회) + 대상 화면 상단 오류 배너(다음 성공 전까지 유지) | 배너는 다음 성공까지 | [다시 시도] |
| E6 시스템 | 프로젝트 레이아웃 상단 배너(워커 없음·연결 끊김), 5xx·네트워크는 토스트 | 원인 해소까지 | [다시 시도](같은 `Idempotency-Key`) |

### 3.3 버튼 비활성 이유 표시
- 비활성 버튼에는 항상 이유를 툴팁(키보드 포커스 시에도 표시, WCAG 2.2 AA)으로 보여 준다. 이유가 여러 개면 02 6.3 우선순위의 **첫 번째 1개**만 표시한다.
- 서버가 422를 돌려줬다면 화면 계산보다 서버 `message`를 우선 표시하고 쿼리를 무효화한다(UI 판단이 오래된 경우 대비).

---

## 4. 기능 영역별 수용 기준 (Given-When-Then)

- 열: **GWT ID · FR · Given(전제) · When(행위) · Then(기대 결과) · 원본 AC**.
- Step 4~7의 MVP FR **122개 전부**에 GWT가 1개 이상 있다(6장 추적 표). "원본 AC" 열의 AC는 FR 문서의 다른 AC와 함께 Step 15에서 모두 테스트된다. 이 장의 GWT는 FR별 대표 시나리오이며 원본 AC를 대체하지 않는다.

### 4.1 프로젝트·기획 문서 (FR-1xx, 36개)

| GWT ID | FR | Given | When | Then | 원본 AC |
|---|---|---|---|---|---|
| GWT-101-1 | FR-101 | 생성 마법사 단계 2, 키워드 0개 | "다음" 버튼 상태를 확인 | 버튼 `disabled`, 키워드 1개 입력 후 활성 | AC-101-1 |
| GWT-102-1 | FR-102 | 생성 요청 본문 준비 | `totalEpisodes`를 `0`, `501`, `10.5`, `"100"`으로 각각 P-01 호출 | 각각 400 `VALIDATION_ERROR`, `details.fields[0].field = "totalEpisodes"`, 프로젝트 행 증가 0 | AC-102-1 |
| GWT-103-1 | FR-103 | 유효한 입력, `totalEpisodes = 120` | P-01 호출 | 201, `documents` 6행 모두 `draft`·`current_version_id = null`, `episodes` 120행 `pending`(1~120), `input_filter` 작업 1건 `queued` | AC-103-1, AC-411-1 |
| GWT-104-1 | FR-104 | 진행 중 프로젝트 2개, 보관 1개 | 프로젝트 목록 화면 열기 | "진행 중" 탭 카드 2개, "보관됨" 탭 카드 1개, 최근 수정순 | AC-104-1 |
| GWT-105-1 | FR-105 | 존재하지 않는 UUID | P-03 호출 | 404 `PROJECT_NOT_FOUND` | AC-105-1 |
| GWT-106-1 | FR-106 | ①~⑥ 모두 `approved`, `settingsRev = 3` | P-04로 `forbiddenElements`에 1개 추가(`baseSettingsRev = 3`) | 200, ① `stale`(`project_settings_changed`), ②~⑥ `approved`, `settingsRev = 4`, `writingGate.open = false` | AC-106-1 |
| GWT-107-1 | FR-107 | ④⑤ 버전 없음, 활성 작업 없음, T=100 | P-04로 `totalEpisodes = 80` | 200, `episodes` 80행(1~80), `total_episodes = 80` | AC-107-1 |
| GWT-107-2 | FR-107 | ④ 버전 1개 존재 | P-04로 `totalEpisodes = 80` | 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`, 회차 행 불변 | (EC-PR-14) |
| GWT-108-1 | FR-108 | 활성 작업 없는 프로젝트 | P-05 보관 → 이어서 D-03 문서 생성 요청 | 보관 200, 생성 요청 409 `PROJECT_ARCHIVED` | AC-108-1 |
| GWT-110-1 | FR-110 | ② 본문에 `## 고유명사 사전` 없음 | 저장 후 제출 | 버전 경고에 `{ code: "section_missing", section: "고유명사 사전" }`, 제출 202(경고는 제출을 막지 않음) | AC-110-1 |
| GWT-111-1 | FR-111 | ① 본문의 제목 후보 2개 | 저장 | ① 검사 규칙 위반 경고 코드 1건 생성, 상태 `draft` | AC-111-1 |
| GWT-112-1 | FR-112 | ② 고유명사 표 4행 | 저장 | "고유명사 5행 미만" 경고 1건 | AC-112-1 |
| GWT-113-1 | FR-113 | ③ 주연 5명 | 저장 | "주연 0명 또는 5명 이상" 경고 1건 | AC-113-1 |
| GWT-114-1 | FR-114 | T=100, ④ 아크 표 범위 `1-25, 27-100` | 저장 | 회차 범위 누락(26화) 경고 1건 | AC-114-1 |
| GWT-115-1 | FR-115 | T=100, ⑤에 37화 항목 없음 | 저장 | 누락 회차 경고 `[37]` | AC-115-1 |
| GWT-116-1 | FR-116 | ⑥ 예시 문단 1개 | 저장 | "예시 문단 2개 미만" 경고 1건 | AC-116-1 |
| GWT-120-1 | FR-120 | ① `approved`, ② `in_review` | ③ AI 생성 요청(D-03) | 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`, `details.documents`에 `worldbuilding` | AC-120-1 |
| GWT-121-1 | FR-121 | ① `draft`(버전 없음) | ① AI 생성 요청 → 작업 성공 | 202, 이후 ① `copyright_check`, 버전 1(`created_by = ai`, `source = ai_generate`), `copyright_check` 작업 1건 | AC-121-1 |
| GWT-121-2 | FR-121 | ④ 생성 `running` 중 ③ 새 내용 승인 | ④ 작업 성공 | ④ 새 버전 저장, 상태 `draft`, `warning = basis_outdated`, 검사 작업 없음 | (EC-DOC-08) |
| GWT-122-1 | FR-122 | ② 버전 없음 | ② AI 수정 요청(revise) | 422 `CONTENT_EMPTY` | AC-122-1 |
| GWT-123-1 | FR-123 | ① 생성 작업 `running` | J-03 취소 | 202, 최종 `jobs.status = canceled`, ① 상태·버전 불변, SSE `job.failed(status = canceled)` | AC-123-1 |
| GWT-124-1 | FR-124 | ② `approved` | ② 편집 저장(D-04) | 200, ② `draft`, 새 버전 `created_by = human`, `approved_version_id` 불변, 게이트 닫힘, ③~⑥ 불변 | AC-124-1 |
| GWT-124-2 | FR-124 | ③ 생성 작업 `running` | ③ 편집 저장 | 409 `JOB_ALREADY_RUNNING`, 버전 수 불변 | (EC-DOC-06) |
| GWT-125-1 | FR-125 | 빈 문서 | 생성 → 편집 → AI 수정 | `versionNo` 1·2·3, `createdBy` ai·human·ai, 버전 리포지토리에 update/delete 없음 | AC-125-1 |
| GWT-126-1 | FR-126 | 현재 v5 | v2로 되돌리기(D-07) | v6 생성(`revertedFromVersionId = v2`, 내용 = v2), 상태 `draft` | AC-126-1 |
| GWT-127-1 | FR-127 | 버전 없는 `draft` | 제출(D-08) | 422 `CONTENT_EMPTY` | AC-127-1 |
| GWT-128-1 | FR-128 | 문서 `copyright_check` | 검사 완료, 최종 `warn` | 문서 `in_review`, 승인 버튼 활성(사유 모달 필요) | AC-128-1 |
| GWT-128-2 | FR-128 | 문서 `copyright_check`(`check_entry = draft`) | 웹 검색 재시도 소진으로 검사 실패 | 보고서 0건, 문서 `draft`, 파생 판정 `not_checked` | AC-402-1 (EC-CR-01) |
| GWT-130-1 | FR-130 | `in_review`, 최신 판정 `warn` | `reason = "확인함"`(3자)으로 승인 | 422 `WARN_REASON_REQUIRED`, `Approval` 미생성 | AC-130-1 |
| GWT-130-2 | FR-130 | `in_review`, 판정 `pass`, 의존 문서 승인·basis 최신 | 사유 없이 승인 | 200, `approved`, `Approval(target = document, decision = approve, copyright_report_id = 최신)`, 응답 `impact` 포함 | (TD-11) |
| GWT-131-1 | FR-131 | `in_review` | 사유 없이 수정 요청(D-11) | 200, `draft`, `Approval.decision = request_changes`, `reason = null` | AC-131-1 |
| GWT-132-1 | FR-132 | 수정 요청 1회 → 승인 1회 | 승인 이력 조회(D-12) | 2행 최신순, 첫 행 "승인" | AC-132-1 |
| GWT-140-1 | FR-140 | 6종 `approved` | ② 편집 → 제출 → `pass` → 승인 | ③④⑤⑥ `stale`(`stale_source = worldbuilding`), ① `approved` | AC-140-1 (EC-DOC-01) |
| GWT-141-1 | FR-141 | ③ `stale`(`upstream_changed`, source=②) | ③ 에디터 열기 | 문구에 "②(세계관 설정)", diff 링크가 ③ basis의 ② 버전 ↔ ② 현재 승인본 | AC-141-1 |
| GWT-142-1 | FR-142 | ③ `stale`(`upstream_changed`), ①② `approved` | 재확인(D-09) → 검사 `pass` → 승인 | 202, `copyright_check`(`check_entry = stale`), 승인 후 `approved`, 하위 추가 전파 없음 | AC-142-1 |
| GWT-142-2 | FR-142 | ④ `stale`(`plan_revision`) | 재확인 | 422 `RECONFIRM_NOT_ALLOWED` | (TD-07) |
| GWT-143-1 | FR-143 | 회차 조정 `proposed` | 조정 승인 | ④⑤ `stale_reason = plan_revision`, `writingGate.open = false`, ①②③⑥ 불변 | AC-143-1 |
| GWT-150-1 | FR-150 | ① `approved`, ②③ `draft`(버전 없음) | 문서 보드 열기 | ② 버튼 "AI 생성", ③ 버튼 "② 승인 후 가능"(비활성), SSE 수신 후 2초 이내 카드 갱신 | AC-150-1 |
| GWT-151-1 | FR-151 | 5종 `approved`, ⑥ `in_review` | P-03 조회 | `writingGate.open = false`, `blockingDocuments = [{ type: "style_guide", status: "in_review" }]` | AC-151-1 |
| GWT-152-1 | FR-152 | `blocked` 문서 | 에디터 열기 | 승인 버튼 `disabled`, 툴팁 "저작권 차단 — 수정 후 재검사가 필요합니다" | AC-152-1 |
| GWT-160-1 | FR-160 | ② 고유명사 표 7행(지명 3·조직 2·능력 2) | ② 승인 | 같은 트랜잭션에서 사전 항목 7개, `kind`별 3·2·2 | AC-160-1 |
| GWT-161-1 | FR-161 | 항목 "천마신교"(별칭 "마교") | 검색어 "마교"로 D-13 호출 | 1순위 "천마신교" | AC-161-1 |

### 4.2 회차 루프 (FR-2xx, 34개)

| GWT ID | FR | Given | When | Then | 원본 AC |
|---|---|---|---|---|---|
| GWT-201-1 | FR-201 | T=100, 1~11화 `locked`, 12화 `in_review` | 회차 목록 열기 | 1~50화 페이지, 12화 강조·다음 행동 "검토·확정", 요약 "확정 11 / 총 100화" | AC-201-1 |
| GWT-202-1 | FR-202 | T=100 | E-02 `n = 101` | 404 `EPISODE_NOT_FOUND` | AC-202-1 |
| GWT-203-1 | FR-203 | 1~10화 `locked`, 11화 `in_review` | 12화 비트 생성(E-03) | 422 `EPISODE_ORDER_VIOLATION` | AC-203-1 |
| GWT-204-1 | FR-204 | 회차 `editing` | 에디터 열기 | 확정 버튼 `disabled`(툴팁 "재검사가 필요합니다"), 재검사 버튼 활성 | AC-204-1 |
| GWT-210-1 | FR-210 | 비트 편집 폼 | 3번째 비트 `purpose` 201자로 저장(E-04) | 400, `details.fields[0].field = "beats[2].purpose"` | AC-210-1 |
| GWT-211-1 | FR-211 | 12화 `pending`, 게이트 열림, 11화 확정·상태 기록 완료 | 비트 생성 → 작업 성공 | 202, `beats_draft`, 비트 버전 1(`createdBy = ai`), 비트 3~6개 | AC-211-1 |
| GWT-212-1 | FR-212 | `beats_approved` | 비트 1개 수정 저장 | 200, `beats_draft`, 비트 버전 +1(`createdBy = human`) | AC-212-1 |
| GWT-213-1 | FR-213 | `beats_draft`, 비트 4개 필수 필드 충족 | 비트 승인(E-05) | 200, `beats_approved`, `Approval.target_type = episode_beats` | AC-213-1 |
| GWT-213-2 | FR-213 | `beats_draft`, 비트 2개 | 비트 승인 | 422 `BEATS_INVALID`(`details.violations`) | (FR 표) |
| GWT-220-1 | FR-220 | `beats_approved` | 본문 생성(E-09) | 202, `generating`, `pre_job_status = beats_approved`, `jobs.type = episode_generation` | AC-220-1 |
| GWT-221-1 | FR-221 | 12화, 9~11화 확정본 각 5,500자 | 본문 생성 작업 실행 | `contextManifest` 항목 9에 9·10·11화 전문, 항목 10에 1~8화 `summary` | AC-221-1 |
| GWT-222-1 | FR-222 | 비트 4개 | 본문 생성 성공 | `segments.length = 4`, `charCount` = 구간 `char_count` 합 | AC-222-1 |
| GWT-223-1 | FR-223 | `generating`(진입 전 `in_review`) | J-03 취소 | `in_review` 복귀, 본문 버전 수 불변, `jobs.status = canceled` | AC-223-1 |
| GWT-230-1 | FR-230 | `checking` | 일관성 지적 3건(높음 1)·저작권 `warn`으로 두 검사 완료 | `in_review`, 확정 버튼 활성(사유 모달 필요) | AC-230-1 |
| GWT-230-2 | FR-230 | `checking` | 일관성 검사 `job:CHECK_INCOMPLETE`, 저작권 `pass` | 저작권 보고서 저장, 상태 `editing`, 확정 409 `EPISODE_INVALID_TRANSITION` | (EC-EP-03) |
| GWT-231-1 | FR-231 | 본문 `"안녕 하세요\n반가워"` | `char_count` 계산 | 9 | AC-231-1 |
| GWT-232-1 | FR-232 | 기본 설정, 초기 결과 4,120자 | 생성 작업 | 재조정 1회 후 4,890자(`within`)에서 멈춤, `attempts.length = 1` | AC-232-1 |
| GWT-232-2 | FR-232 | 초기 3,900자, 재조정 결과 4,300·4,420자 | 생성 작업 | 재조정 2회 후 중단, 4,420자 버전 저장, `checking`, 분량 `below` | (EC-EP-01) |
| GWT-233-1 | FR-233 | `StoryState`에 "한도윤" `dead`(10화) | 12화 본문에 한도윤 대사가 있는 상태로 일관성 검사 | 지적 `{ code: "dead_character", severity: "high" }` ≥ 1건 | AC-233-1 |
| GWT-234-1 | FR-234 | 일관성 지적 0건 | 검사 완료 | 결과 `status = clean`, 탭 "이상 없음" | AC-234-1 |
| GWT-235-1 | FR-235 | `checking` | 저작권 최종 `block` | `blocked`, 확정 요청 422 `COPYRIGHT_BLOCKED` | AC-235-1 |
| GWT-240-1 | FR-240 | `in_review` | 구간 2 수정 저장(E-11) | 200, `editing`, 버전 +1(`createdBy = human`), 분량 결과 갱신 | AC-240-1 |
| GWT-241-1 | FR-241 | 비트 4개 본문 | 비트 2 재생성(E-10 `mode = beat`, k=2) 성공 | 새 버전 `segments[0]`·`[2]`·`[3]` 동일, `[1]`만 다름, 상태 `checking` | AC-241-1 |
| GWT-242-1 | FR-242 | `editing` | 전체 재생성 성공 | 새 버전 `source = ai_regenerate_full`, `checking`, 일관성·저작권 작업 각 1건 | AC-242-1 |
| GWT-243-1 | FR-243 | `blocked` | 비트 다시 열기(E-06) | `beats_draft`, 본문 버전 수 불변 | AC-243-1 |
| GWT-244-1 | FR-244 | `editing`, 본문 5,200자, 차단 해시와 다름 | 재검사(E-13) | 202, `checking` | AC-244-1 |
| GWT-245-1 | FR-245 | 본문 현재 v4 | v2로 되돌리기(E-12) | v5(`revertedFromVersionId = v2`), `editing` | AC-245-1 |
| GWT-250-1 | FR-250 | `in_review`, 판정 `pass` | 사유 없이 확정(E-16) | 200, `locked`, `Approval.reason = null`, `episode_summary` 작업 1건 `queued` | AC-250-1 |
| GWT-250-2 | FR-250 | T=100, 1~99화 `locked`, 100화 `in_review`·`pass` | 100화 확정 | 200, `nextEpisode.number = null`, 배너 "마지막 회차를 확정했습니다", 요약 작업 등록 | (EC-EP-06) |
| GWT-251-1 | FR-251 | 12화 `locked` | 본문 저장·비트 저장·재생성·되돌리기·비트 다시 열기 각각 | 모두 409 `EPISODE_INVALID_TRANSITION` | AC-251-1 |
| GWT-252-1 | FR-252 | 12화 확정 | 요약 작업 성공 | `episode_summaries`에 12화 1행, `headline` ≤ 80자, `summary` 300~600자 | AC-252-1 |
| GWT-253-1 | FR-253 | 11화 상태 기록에서 "한도윤" `alive`, 12화 delta에 사망 | 상태 기록 갱신 성공 | `StoryState(as_of = 12)` 한도윤 `dead`·`statusChangedEpisode = 12`, `as_of = 11` 행 불변 | AC-253-1 |
| GWT-254-1 | FR-254 | 12화 요약 작업 `failed` | 13화 비트 생성 → 요약 재실행(E-17) → 성공 후 13화 비트 생성 | 422 `STORY_STATE_NOT_READY` → 202 → 202 | AC-254-1 |
| GWT-260-1 | FR-260 | 시점 12화, 한도윤 12화 사망 | 상태 기록 뷰어 인물 탭 | 생존 칸 "사망", 변경 회차 강조(노란 배경) | AC-260-1 |
| GWT-261-1 | FR-261 | `F-003` 회수 예정 12화, 12화 시점 `planted` | 떡밥 회수 현황 | `overdue_resolve` 표시 | AC-261-1 |
| GWT-262-1 | FR-262 | 공개 정보 다수 | 인물 필터 "이서준" | `knownBy`에 "이서준"이 있는 사실만 | AC-262-1 |
| GWT-270-1 | FR-270 | 12화 `in_review` | ④ 새 내용 승인 | 12화 `beats_draft`, `resetReason.documents = ["arc_structure"]`, 배너 표시 | AC-270-1 |
| GWT-271-1 | FR-271 | 40화까지 확정, 41화 `in_review` | 40화로 줄이기 승인 | 41화 `discarded`, 기본 목록에서 숨김, `includeDiscarded`로 조회, 쓰기 요청 409 `EPISODE_INVALID_TRANSITION` | AC-271-1 |

### 4.3 회차 조정 (FR-3xx, 26개)

| GWT ID | FR | Given | When | Then | 원본 AC |
|---|---|---|---|---|---|
| GWT-301-1 | FR-301 | ④ `approved`, ⑤ `in_review` | 조정 요청(R-02) / 설정 총 회차 변경(P-04) | 422 `PLAN_REVISION_PREREQUISITE` / 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` | AC-301-1 |
| GWT-302-1 | FR-302 | L=40, N=60 요청 | 승인 전 41~43화 확정 후 승인 | 200, `lockedCountAtRequest = 40`, `lockedCountAtApproval = 43`, `remainingRange = { from: 44, to: 60 }` | AC-302-1 |
| GWT-303-1 | FR-303 | T=100, L=40 | `newTotal = 30` 요청 | 422 `TOTAL_BELOW_LOCKED_COUNT`(`minAllowed = 40`), `PlanRevision` 없음 | AC-303-1 |
| GWT-304-1 | FR-304 | T=100, L=40, 41화 `in_review` | 미리보기(R-01) `newTotal = 40` | `episodeImpact.discard = [41]`, `deleteRows.count = 59` | AC-304-1 |
| GWT-310-1 | FR-310 | T=100, L=40 | N=120 승인 | `total_episodes = 120`, 101~120화 `pending` 20행, 1~40화 불변, ④⑤ `stale`, 게이트 닫힘 | AC-310-1 |
| GWT-311-1 | FR-311 | L=40, 아크 1(1~25)·2(26~60)·3(61~100) | N=120 조정안 생성 | 아크 1 `unchanged_locked`, 확정 구간 아크 변경 시 출력 스키마 오류 | AC-311-1 |
| GWT-320-1 | FR-320 | T=100, L=40, 41화 `in_review` | N=60, 압축안 `opt-2` 선택 승인 | 61~100화 행 삭제, 41화 `in_review` 유지, ④⑤ `stale`, `selectedOptionId = "opt-2"` | AC-320-1 |
| GWT-320-2 | FR-320 | 압축안 2개인 줄이기 조정안 | `selectedOptionId` 없이 승인 | 400 `VALIDATION_ERROR` | (EC-PR-15) |
| GWT-321-1 | FR-321 | `F-003` 5화 심음, 회수 예정 80화 | N=60 미리보기 | `F-003.impact = resolve_out_of_range` | AC-321-1 |
| GWT-322-1 | FR-322 | 영향 떡밥 3건 | 압축안 1개가 `F-009` 처리 누락 출력 | 재요청, 소진 시 조정 `failed` | AC-322-1 |
| GWT-322-2 | FR-322 | L=40, N=40(빈 남은 구간) | 조정안 생성 | 옵션 1개("40화에서 완결"), 떡밥 처리는 `drop`·`leave_unresolved`만 | (EC-PR-01) |
| GWT-330-1 | FR-330 | 조정 `generating` | 취소 | `failed`, `total_episodes`·회차 행·④⑤ 불변, 새 요청 202 | AC-330-1 |
| GWT-331-1 | FR-331 | 조정 `proposed`, 41화 `checking` | 승인 | 409 `EPISODE_JOB_RUNNING`, `proposed` 유지 | AC-331-1 |
| GWT-332-1 | FR-332 | 조정 `proposed` | 거절(R-06) | `rejected`, `Approval(decision = reject)` 1건, `total_episodes` 불변 | AC-332-1 |
| GWT-340-1 | FR-340 | 조정 승인 직후, 41화 `beats_draft` | 비트 승인 / 비트 편집 저장 | 422 `WRITING_GATE_CLOSED` / 200 | AC-340-1 |
| GWT-341-1 | FR-341 | L=40, 아크 1(1~25) | ④ 재구성 결과가 아크 1 목표 문장 변경 | 재요청 소진 후 `job:LOCKED_RANGE_MODIFIED`, ④ `stale` 유지 | AC-341-1 |
| GWT-342-1 | FR-342 | L=40, N=60 | ⑤ 재구성 성공 | `### 1화`~`### 40화` 바이트 동일, 41~60화 존재, 61화 이후 없음 | AC-342-1 |
| GWT-343-1 | FR-343 | 41화 `generating` | 조정 요청 → 승인 → 작업 완료 후 승인 | 202 → 409 `EPISODE_JOB_RUNNING` → 200 | AC-343-1 |
| GWT-350-1 | FR-350 | `plan_revisions` 리포지토리 | 코드·단위 테스트 확인 | delete 함수 없음, update는 허용 컬럼만, DB 트리거가 그 밖 컬럼 UPDATE 거부 | AC-350-1 |
| GWT-351-1 | FR-351 | 조정 3건(approved·rejected·failed) | 이력 조회 / `?status=approved` | 3행 최신순 / 1행 | AC-351-1 |
| GWT-352-1 | FR-352 | 승인 후 ④만 재승인된 조정 | 비교 화면 | ④ 탭 diff, ⑤ 탭 "재구성 대기" | AC-352-1 |
| GWT-360-1 | FR-360 | R(100→120) 승인, ④⑤ 재승인, L=50 | R 되돌리기(R-07) | 201, 새 조정 `proposed`, `newTotal = 100`, `revertsRevisionId = R` | AC-360-1 |
| GWT-360-2 | FR-360 | R1 승인 뒤 R2 승인 | R1 되돌리기 | 409 `PLAN_REVISION_NOT_LATEST`(`latestRevisionId = R2`) | AC-360-2 (EC-PR-09) |
| GWT-361-1 | FR-361 | R(100→120) 승인 시 L₀=40, 이후 확정 없음 | 되돌리기 승인 후 ④ 복원 | ④ 새 버전 해시 = R 이전 ④ 승인본 해시, `draft` | AC-361-1 |
| GWT-362-1 | FR-362 | R(100→120) 뒤 L=105 | R 되돌리기 | 422 `TOTAL_BELOW_LOCKED_COUNT`, 버튼 비활성 + 문구 | AC-362-1 |
| GWT-370-1 | FR-370 | 버전 3종 리포지토리 | 코드·DB 확인 | update/delete 함수 없음, `UPDATE document_versions` DB 오류 | AC-370-1 |
| GWT-371-1 | FR-371 | ② v5와 v2 | 이 순서로 비교 선택 | 왼쪽 v2, 오른쪽 v5. 다른 문서의 버전 ID → 404 | AC-371-1 |
| GWT-372-1 | FR-372 | 변경 없는 줄 10줄 연속 | diff 표시 | 앞 3줄·뒤 3줄 표시, "변경 없는 4줄 펼치기" | AC-372-1 |
| GWT-373-1 | FR-373 | ③ `stale`(③ basis의 ② = v2, ② 현재 승인 = v4) | "무엇이 바뀌었나" 클릭 | ② v2 ↔ v4 diff | AC-373-1 |

### 4.4 저작권 게이트 (FR-4xx, 26개)

| GWT ID | FR | Given | When | Then | 원본 AC |
|---|---|---|---|---|---|
| GWT-401-1 | FR-401 | ⑥ 문체 가이드 | 검사 완료 | 항목 6개 중 `plot_similarity.applicable = false`, 나머지 5개 `true` | AC-401-1 |
| GWT-402-1 | FR-402 | 문서 `copyright_check`, `fake` 검색이 재시도 소진 오류 | `proper_noun` 단계 실행 | `copyright_reports` 증가 0, 상태 = `check_entry`, `jobs.error.item = "proper_noun"`, `cause = "search_failed"` | AC-402-1 |
| GWT-402-2 | FR-402 | 회차 `checking` | `plot_similarity` 스키마 위반 3회 | 작업 실패, 회차 `editing`, 보고서 없음 | AC-402-3 |
| GWT-402-3 | FR-402 | 회차 `checking` | 웹 검색 60초 타임아웃(재시도 포함) | 작업 실패 `cause = "timeout"`, 보고서 없음, 회차 `editing`, 파생 판정 `not_checked`(`pass` 아님) | (EC-CR-02, R-EX-CR) |
| GWT-403-1 | FR-403 | 회차 3번째 비트 구간 안의 일치 | 검사 완료 | finding `segmentIndex = 2`, `segmentStart`는 구간 시작 기준 오프셋 | AC-403-1 |
| GWT-410-1 | FR-410 | 사전에 `나 혼자만 레벨업` | 지시문 "나 혼자만 레벨업처럼 써줘" 필터 | `warn`, 발견 1건(`detector = l1_lexicon`, `kind = existing_work`) | AC-410-1 |
| GWT-411-1 | FR-411 | 프로젝트 생성 직후 | `input_filter` 작업 완료 | `copyright_reports`에 `target_type = project_input` 1건(`project_settings_rev = 1`) | AC-411-1 |
| GWT-411-2 | FR-411 | 생성 지시문 있음 | L2 호출이 재시도 후 실패 | 생성 성공, `input_filter_result.status = "l2_failed"`, `verdict = warn` | AC-411-3 |
| GWT-412-1 | FR-412 | 미리보기 발견 1건 | 생성 버튼 클릭 → [수정하기] | 확인 모달 표시, 요청 전송 없음 | AC-412-1 |
| GWT-413-1 | FR-413 | 생성 작업 5종 | fake LLM이 받은 요청 확인 | 모든 `system[0].text`가 `copyright-rules.ko.ts` 상수 포함 | AC-413-1 |
| GWT-420-1 | FR-420 | ② 고유명사 표 7행(지명 3·조직 2·물품 2) | 후보 추출 | 후보 5개(물품 제외) | AC-420-1 |
| GWT-421-1 | FR-421 | 제목 후보 "나 혼자만 레벨업", fake 검색에 같은 제목 URL, LLM `exact`/`work_title` | 판정 | `block`, `rule = R-PN-2` | AC-421-1 |
| GWT-421-2 | FR-421 | 신규 후보 75개 | 검사 | 60개 검색, `notSearched` 15개, 항목 판정 ≥ `warn` | AC-421-4 |
| GWT-421-3 | FR-421 | LLM `exact`/`high`, 제시 URL이 검색 결과에 없음 | 판정 | `warn`(`R-PN-5`) | AC-421-3 |
| GWT-430-1 | FR-430 | fake LLM이 작품 X와 비관용 요소 3개(`cast_setup`·`world_rule`·`plot_sequence`) | 판정 | `block`(`R-PL-1`) | AC-430-1 |
| GWT-440-1 | FR-440 | `"그는 칼을 들었다."`, `"그는칼을 들었다 ."` | 정규화 | 두 결과 동일(`그는칼을들었다.`) | AC-440-1 |
| GWT-441-1 | FR-441 | 다른 프로젝트 확정 회차와 정규화 기준 50자 연속 일치 | 텍스트 유사도 판정 | `block`(`R-TX-1`), `matchLength = 50`. 49자면 `warn`, 19자면 `pass` | AC-441-1, AC-441-2 |
| GWT-442-1 | FR-442 | 기준값 설정 화면 | `{ warn: 50, block: 50 }` 저장(C-05) | 400 `VALIDATION_ERROR`(field `copyrightTextBlockChars`) | AC-442-1 |
| GWT-450-1 | FR-450 | fake LLM `kind = lyrics`, `verbatim = true`, `lineCount = 1` | 인용 판정 | `block`(`R-QT-3`) | AC-450-1 |
| GWT-451-1 | FR-451 | `real_person`, `livingStatus = living`, `usage = negative` | 판정 | `block`(R-TP-3) | AC-451-1 |
| GWT-460-1 | FR-460 | 항목 판정 `[warn, pass, block, warn, pass, pass]` | 집계 | `block` | AC-460-2 |
| GWT-460-2 | FR-460 | 적용 항목 6종 중 5종 결과만 존재 | `aggregateVerdict()` 호출 | 예외(`CHECK_INCOMPLETE`), 보고서 미생성 | (R-EX-CR-3) |
| GWT-461-1 | FR-461 | 최신 `warn` | `reason = "    짧은사유   "`(trim 후 4자)로 승인 | 422 `WARN_REASON_REQUIRED` | AC-461-1 |
| GWT-461-2 | FR-461 | 최신 `warn` | 사유 10자로 승인 | 200, `approvals.reason` = trim 값, `copyright_report_id` = 최신 보고서 | AC-461-2 |
| GWT-462-1 | FR-462 | `blocked` 문서 | 같은 해시 내용을 되돌리기로 만들어 제출 | 422 `BLOCKED_CONTENT_UNCHANGED` | AC-462-2 |
| GWT-462-2 | FR-462 | `blocked` 회차 | 비트 2 재생성 | payload `avoidReportId` = 최신 `block` 보고서, fake LLM 요청에 회피 지시 블록 | AC-462-3 |
| GWT-462-3 | FR-462 | 텍스트 유사도로 `blocked` | 기준 50→200 변경 후 같은 내용 재검사 | 422 `BLOCKED_CONTENT_UNCHANGED` | AC-462-5 |
| GWT-470-1 | FR-470 | 저장된 보고서 | JSON 확인 | 기획안 5.3 항목 6개 모두 존재, `items.length = 6`, `itemCode` 고정 순서 | AC-470-1, AC-470-2 |
| GWT-471-1 | FR-471 | 보고서 존재 | `UPDATE copyright_reports SET verdict = 'pass'` | DB 오류 `append_only_table` | AC-471-1 |
| GWT-471-2 | FR-471 | 보고서 3건 저장 | 체인 확인 | 3번째 `prevReportHash` = 2번째 `reportHash` | AC-471-2 |
| GWT-472-1 | FR-472 | `block` 1건·`warn` 2건 보고서 | 저작권 검토 패널 | 본문 빨강 강조 1개·노랑 2개 | AC-472-1 |
| GWT-480-1 | FR-480 | 다양한 보고서 | 필터 `verdicts=block`, `docTypes=worldbuilding` | ② `block` 보고서만 최신순 | AC-480-1 |
| GWT-481-1 | FR-481 | 보고서 존재 | JSON 내보내기 | 파일 내 각 `reportHash` = DB 값 = 정규 JSON 재계산 값 | AC-481-1 |
| GWT-490-1 | FR-490 | 버전 행 전체 | `created_by` 확인 | 모든 행 `ai` 또는 `human`(NOT NULL) | AC-490-1 |
| GWT-491-1 | FR-491 | 보고서 상세·내보내기 | 화면·매니페스트 확인 | 무보장 고지 긴 문구 포함, 경고 승인 모달에 짧은 문구 포함 | AC-491-1, AC-491-2 |
| GWT-492-1 | FR-492 | MVP 설정 | 검사 완료 | `externalPlagiarism = { status: "not_checked", provider: "none" }`, 최종 판정 영향 없음 | AC-492-1 |

### 4.5 엣지 케이스 수용 기준 (FR 외 교차 시나리오)

FR별 GWT에 포함되지 않은 시스템 엣지 케이스의 대표 기준이다. Step 15의 통합 테스트로 연결한다.

| GWT ID | 엣지 케이스 | Given | When | Then |
|---|---|---|---|---|
| GWT-EC-SYS-01 | EC-SYS-01 | J3 실행 중, fake LLM이 429 2회 후 성공 | 작업 진행 | `succeeded`, `retry_transient` 로그 2줄, 상태 전이는 성공 1회만 |
| GWT-EC-SYS-02 | EC-SYS-02 | J5(문서) 실행 중, fake LLM 529 4회 | 작업 진행(가짜 타이머) | 대기 합계 2+8+30초, 작업 실패, 보고서 0건, 문서 `check_entry` |
| GWT-EC-SYS-06 | EC-SYS-06 | fake LLM 10초 지연 J3 실행 중 | 워커 SIGKILL → 재기동 | 작업 최종 `succeeded` 또는 `failed(JOB_TIMEOUT)`, `episode_versions` 새 행 ≤ 1, 회차 상태가 02 상태표 허용 값 |
| GWT-EC-SYS-07 | EC-SYS-07 | 워커 중지, 하트비트 만료 | `/api/health` 호출, 프로젝트 화면 60초 대기 | 200 `worker = "missing"`, 배너 표시, 새 생성 요청은 202 + `queued` 유지 |
| GWT-EC-SYS-08 | EC-SYS-08 | `queued` 작업 1건, SSE 연결 중 | Redis `FLUSHALL` | 120초 안에 작업 재등록·실행, 클라이언트 `resync` 수신 후 쿼리 전체 재조회, 세션 유지 |
| GWT-EC-SYS-10 | EC-SYS-10 | SSE 연결 중 작업 진행 | 네트워크 10초 차단 후 복구 | `Last-Event-ID` 재연결, 놓친 `job.succeeded` 1회 수신, 같은 `jobId` 토스트 1회 |
| GWT-EC-SYS-11 | EC-SYS-11 | 활성 작업 화면 | SSE 30초 이상 실패 지속 | 10초 간격 `GET /api/jobs/{jobId}` 폴링, 세션 401이면 로그인 화면 이동 |
| GWT-EC-SYS-14 | EC-SYS-14 | `beats_approved` | 같은 `Idempotency-Key`로 E-09 2회 동시 | `jobs` 1행, 두 번째 409 `IDEMPOTENCY_IN_PROGRESS` 또는 첫 응답 재사용 |

---

## 5. MVP 완료 정의 (Definition of Done)

아래 **모두**를 만족해야 MVP 출시 가능으로 판정한다. 각 항목의 측정 방법이 자동화되지 않은 것은 출시 체크리스트(`docs/release-checklist.md`, Step 16에서 작업 등록)에 증빙(테스트 리포트·스크린샷·쿼리 결과)을 첨부한다.

### 5.1 기능
| ID | 기준 | 측정 방법 |
|---|---|---|
| DoD-01 | Step 4~7의 MVP FR 122개가 모두 구현되었다 | 6장 추적 표의 모든 FR에 연결된 테스트가 존재(Step 15 추적 표) |
| DoD-02 | 4장의 GWT 전부와 FR 문서의 모든 `AC-*`가 CI에서 통과한다(실패 0, 건너뜀 0) | CI 테스트 리포트 |
| DoD-03 | 2장 엣지 케이스 80개 각각에 대응하는 자동 테스트가 있고 통과한다(EC-SYS-13 DB 중단 등 CI에서 재현이 어려운 항목은 출시 전 수동 시험 기록으로 대체, 수동 대체는 5개 이하) | Step 15 추적 표, 수동 시험 기록 |
| DoD-04 | 종단 시나리오 E2E 통과: 프로젝트 생성 → ①~⑥ AI 생성·검사·승인 → 1~3화 비트·본문·검사·확정 → 4화 `warn` 사유 확정 → 총 회차 줄이기(N=L+1) 승인 → ④⑤ 재구성·재승인 → 되돌리기 요청·승인 → 검토 기록 JSON 내보내기·해시 체인 검증 성공 | Playwright E2E(`fake` LLM) 1회 + 실제 Claude API 스모크 1회(수동) |
| DoD-05 | 모든 상태 전이(02의 TD-00~15, TE-00~20, TP-00~05)와 가드 에러 코드(02 9.2 22개 + 03~06·08 추가 코드)가 테스트로 1회 이상 실행된다 | 전이·에러 코드 커버리지 리포트(Step 15) |

### 5.2 저작권·증빙
| ID | 기준 | 측정 방법 |
|---|---|---|
| DoD-06 | 게이트 무결성 0건(KPI-5): `block` 최신 보고서로 승인된 `Approval`, `warn`인데 사유 10자 미만인 `Approval`, 현재 버전 보고서 없이 승인된 `Approval`이 0건 | 검증 SQL(Step 15) + DB 트리거 테스트(D-95) |
| DoD-07 | R-EX-CR-1~9가 모두 테스트된다. 특히 웹 검색 실패·타임아웃, LLM 심사 실패(5xx·스키마 위반·거절), 취소, 워커 종료 각각에서 보고서 0건·파생 판정 `not_checked`·승인 422 `COPYRIGHT_REPORT_MISSING` | GWT-402-1~3, GWT-460-2, EC-CR-01~06 테스트 |
| DoD-08 | append-only 11개 테이블에 UPDATE·DELETE가 DB 오류로 거부되고, 해시 체인 검증(C-06)이 1,000건 시드에서 일치를 보고한다 | 통합 테스트 |
| DoD-09 | 무보장 고지가 보고서 상세·검토 기록·내보내기·경고 승인 모달 4곳에 표시된다 | E2E 스냅샷 |

### 5.3 비기능·품질
| ID | 기준 | 측정 방법 |
|---|---|---|
| DoD-10 | `12-nfr`에서 검증 시점이 "CI" 또는 "출시 전"인 NFR이 모두 통과한다(특히 NFR-303 워커 SIGKILL 복구, NFR-304 Redis 유실 120초 재등록) | NFR 측정 리포트(기준 호스트) |
| DoD-11 | 에러 코드 상수(`src/server/errors/codes.ts`)와 08 6.1·6.3 표가 1:1(스냅샷 테스트), 모든 HTTP 에러 응답에 한국어 `message`가 비어 있지 않다 | 스냅샷 테스트 + 계약 테스트 |
| DoD-12 | 3장 문구 규칙: 화면에 노출되는 모든 오류 `message`가 120자 이하이고 스택·SQL·영문 원시 오류를 포함하지 않는다 | 메시지 카탈로그 단위 테스트(길이·금지 패턴 `/Error|at \w+\(|SELECT /`) |
| DoD-13 | 주요 화면(로그인, 프로젝트 목록, 문서 보드, 문서 에디터, 회차 목록, 회차 에디터, 조정 상세, 검토 기록)에서 axe 위반 0건(WCAG 2.2 AA) | E2E axe 검사(D-160) |
| DoD-14 | 정적 검사: `pnpm lint`·`pnpm typecheck` 오류 0, `pnpm audit --prod` high 이상 0 | CI |
| DoD-15 | 원고 비기록: 테스트 실행 중 수집한 구조화 로그에 시드 원고의 20자 이상 연속 문자열이 0건 | 로그 검사 테스트(NFR-602) |

### 5.4 운영 준비
| ID | 기준 | 측정 방법 |
|---|---|---|
| DoD-16 | 백업·복원 훈련 1회 성공(복원 DB에서 해시 체인 검증 일치) | 훈련 기록(D-169) |
| DoD-17 | 워커 하트비트 누락·작업 타임아웃 알림이 웹훅으로 1회 이상 실제 전송됨을 확인 | 수동 시험 기록 |
| DoD-18 | `docs/` 운영 문서: 설치(`.env` 항목), 배포 절차(실행 중 작업 확인), 비밀번호 재설정 CLI, 복원 절차가 있다 | 문서 검토 |

---

## 6. 추적 표

### 6.1 spec-plan Step 14 "포함할 내용" → 위치
| 포함할 내용 | 위치 |
|---|---|
| 엣지 케이스 카탈로그(ID, 상황, 기대 동작, 관련 FR/상태 전이) | 2장 |
| 문서: 승인 문서 편집 시 연쇄 stale / 순환 재생성 / 생성 중 편집 충돌 / 빈·비정상 LLM 출력 | EC-DOC-01·02·03 / EC-DOC-04·05 / EC-DOC-06·07·08 / EC-DOC-09·10·11 |
| 회차: 분량 재조정 반복 실패 / 일관성 검사 실패 후 확정 시도 / 확정 후 설정 문서 변경 / 최종화 처리 | EC-EP-01·02 / EC-EP-03·04 / EC-EP-05 / EC-EP-06·07 |
| 회차 조정: 확정 회차 수와 같은 값으로 축소 / 생성 중 조정 / 연속 조정 후 롤백 | EC-PR-01 / EC-PR-04·05 / EC-PR-09·10·11 |
| 저작권: 웹 검색 실패·타임아웃 시 판정 / LLM 심사 실패 / 경고 사유 미입력 / 차단 후 직접 편집 | EC-CR-01·02·03 / EC-CR-04·05·06 / EC-CR-09 / EC-CR-10·11·12 |
| 시스템: Claude API 레이트 리밋·장애 / 워커 중단 / Redis 유실 / SSE 끊김 | EC-SYS-01~05 / EC-SYS-06·07 / EC-SYS-08·09 / EC-SYS-10·11·12 |
| 오류 메시지·사용자 안내 원칙 | 3장 |
| 기능 영역별 수용 기준(GWT) | 4.1 프로젝트·문서, 4.2 회차 루프, 4.3 회차 조정, 4.4 저작권 게이트 |
| MVP 완료 정의 | 5장 |

### 6.2 MVP FR → GWT 커버리지
| 영역 | MVP FR 목록 | FR 수 | GWT가 있는 FR 수 | GWT 행 수 |
|---|---|---|---|---|
| FR-1xx | 101~108, 110~116, 120~128, 130~132, 140~143, 150~152, 160~161 | 36 | 36 | 42 |
| FR-2xx | 201~204, 210~213, 220~223, 230~235, 240~245, 250~254, 260~262, 270~271 | 34 | 34 | 38 |
| FR-3xx | 301~304, 310~311, 320~322, 330~332, 340~343, 350~352, 360~362, 370~373 | 26 | 26 | 29 |
| FR-4xx | 401~403, 410~413, 420~421, 430, 440~442, 450~451, 460~462, 470~472, 480~481, 490~492 | 26 | 26 | 36 |
| 합계 | — | **122** | **122** | **145** (+ 엣지 교차 8) |

- FR-490(산출은 2단계)·FR-492(MVP는 인터페이스·`none` 구현)는 MVP 범위 부분만 GWT로 검증한다.

### 6.3 엣지 케이스 → 의존 문서 근거
| 영역 | 주요 근거 |
|---|---|
| DOC | 02 2.3(TD-01~15)·3.2·3.3·3.4, 03 FR-120~142, 09 5.1·10.3, D-36·D-47·D-53·D-109·D-128·D-131·D-144 |
| EP | 02 5.2(TE-01~20)·4.3·5.4·8장, 04 FR-203~254, D-38·D-43·D-62·D-64·D-65·D-68·D-70 |
| PR | 02 7.2(TP-00~05)·7.3, 05 FR-302~362, D-39·D-50·D-73~78 |
| CR | 02 1.4·6장, 06 1장·FR-402·421·442·461·462·471, 09 5.1·5.8, D-36·D-37·D-85·D-86·D-89·D-95·D-129 |
| SYS | 01 2.3, 08 1.7·5.5·6.1, 09 5.1~5.7, 12-nfr 4.2·8.2·8.3, D-24·D-108·D-115·D-119·D-120·D-175·D-176 |

---

## 7. 후속 문서 인계
| 대상 | 인계 내용 |
|---|---|
| Step 15(테스트 계획) | ① 4장 GWT 145행 + 4.5 엣지 교차 8행 + FR 문서의 전체 `AC-*`를 테스트 케이스에 매핑하는 추적 표 ② 2장 엣지 케이스 80개 → 테스트 종류(단위/통합/E2E/수동) 지정, 수동 대체 5개 이하(DoD-03) ③ R-EX-CR-3 `aggregateVerdict()` 누락 항목 예외 단위 테스트 ④ DoD-12 메시지 카탈로그 검사 ⑤ EC-DOC-04 `dependencies.ts` 위상 정렬 시작 검사 |
| Step 16(로드맵) | DoD-01~18을 마일스톤 종료 조건으로 사용, `docs/release-checklist.md` 작성 작업 등록 |
| 02·09(개정 불필요) | 이 문서는 새 전이·가드·에러 코드를 추가하지 않았다. EC-SYS-07의 "`queued` 작업 자동 실패 없음"은 09 5.3(reconciler는 `running`만 타임아웃 처리)과 같은 내용을 명시한 것이다 |

---

## 8. 자기 검증 결과

| 검증 기준(spec-plan Step 14) | 결과 | 근거 |
|---|---|---|
| 엣지 케이스가 영역별(문서/회차/조정/저작권/시스템) 최소 4개씩 있고 각각 기대 동작이 있다 | 충족 | DOC 14·EP 16·PR 15·CR 19·SYS 16개(2장 끝 집계), 모든 행에 "기대 동작"·"사용자 안내"·"관련" 열 기재 |
| Step 4~7의 MVP FR마다 최소 1개의 GWT 수용 기준이 있다 | 충족 | 6.2 표: MVP FR 122개 중 122개에 GWT 1개 이상(4.1~4.4) |
| 외부 의존(LLM, 웹 검색) 실패 시 저작권 판정이 "통과"로 처리되지 않는다는 규칙이 명시되어 있다 | 충족 | 1.3 `R-EX-CR` 규칙 1~9, EC-CR-01~06, GWT-402-1~3·GWT-460-2, DoD-07 |
| 의존 문서와 모순이 없다 | 충족 | 전이·가드·에러 코드는 02 9.2·08 6.1·6.3·09 5.8의 값만 사용. 새 상태·전이·에러 코드 없음. 수치(허용 범위 4,500~6,600, 재조정 2회, 사유 10~2,000자, 검색 상한 60개·타임아웃 60초, 재시도 2/8/30초·상한 120초, SSE retry 3초·폴링 10초, reconciler 60초·120초)는 D-15·D-21·D-37·D-65·D-86·D-115·09 5.1·5.3·08 5.5와 동일 |
| 모호한 표현 배제 | 충족 | 모든 기대 동작에 상태값·에러 코드·수치·문구를 기재. 문구 길이 120자·수동 대체 5개 이하 등 판정 기준 수치화 |
