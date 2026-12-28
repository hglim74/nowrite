# 03. 기능 요구사항 — 프로젝트·기획 문서 (FR-1xx)

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 프로젝트 생성부터 기획 문서 6종의 생성·편집·검토·승인·stale 처리, 문서 보드, 집필 게이트, 설정 사전 데이터 추출까지의 기능 요구사항을 FR-1xx로 정의한다.
> **의존 문서**: `spec/00-overview.md`(용어·코드값·범위), `spec/02-state-machines.md`(상태·전이 ID·가드·에러 코드). 이 문서는 두 문서의 식별자를 그대로 쓰며, 상태 전이 규칙을 새로 만들지 않고 **어떤 사용자 기능이 어떤 전이를 일으키는지**를 정한다. 전이 규칙과 이 문서가 다르면 `02-state-machines`가 우선한다.
> **결정 기록**: `decisions.md` D-47~D-58(이 문서에서 정한 기본값).
> **표기**: ①~⑥은 기획 문서 6종(00-overview 7.2), TD-nn은 문서 전이(02 2.3), TE-nn은 회차 전이(02 5.2), `G-*`는 가드(02 1.4). API 필드는 camelCase, 코드값은 snake_case(D-25). 엔드포인트 경로는 Step 9가 확정하며 이 문서의 경로는 가칭이다.

---

## 1. 공통 규칙

### 1.1 우선순위 정의
| 값 | 의미 |
|---|---|
| **MVP** | 1단계 출시에 반드시 포함. 수용 기준을 모두 통과해야 출시 가능 |
| **2단계** | MVP 이후. 이 문서에서는 MVP 구현 시 미리 해 둘 일만 적는다 |

### 1.2 수용 기준 표기
- 각 FR의 수용 기준은 `AC-<FR 번호>-<순번>`으로 번호를 매긴다(예: `AC-102-3`). 형식은 "조건 → 행위 → 기대 결과"이며, 기대 결과는 HTTP 상태·에러 코드·DB 값·화면 문구처럼 **자동 테스트로 확인 가능한 값**으로 쓴다.
- Step 14는 이 수용 기준을 Given-When-Then으로 확장하고, Step 15는 테스트 케이스와 연결한다.

### 1.3 공통 처리 규칙
1. 모든 상태 변경 요청은 `02-state-machines` 1.2(트랜잭션 1개, `projects` 행 `FOR UPDATE`, 커밋 후 큐 등록·SSE `entity.updated`)를 따른다.
2. 가드 평가 순서는 `02-state-machines` 1.3을 따르되, 1단계(대상 존재·소유자 확인 → 404) 직후에 **보관된 프로젝트 확인**(409 `PROJECT_ARCHIVED`, FR-108)을 넣는다.
3. LLM이 관여하는 요청은 HTTP 응답에서 LLM 결과를 기다리지 않는다. `202 { jobId }`를 돌려주고 진행은 SSE로 알린다(00-overview C-4).
4. 입력 검증 실패는 400 `VALIDATION_ERROR`이며 `details.fields`에 `[{ field, code, message }]`를 담는다. `message`는 화면에 그대로 보여 줄 한국어 문장이다(`01-architecture` 7.3).
5. 문자열 입력은 앞뒤 공백을 제거(trim)하고 유니코드 NFC로 정규화한 뒤 길이를 잰다. 이 문서의 "n자"는 별도 표기가 없으면 **유니코드 코드포인트 수(줄바꿈 포함)** 다. 분량 지표인 `char_count`(00-overview 7.3, 줄바꿈 제외)와 구분한다.
6. 승인·생성 등 버튼의 활성/비활성은 편의 기능이다. 서버는 같은 조건을 가드로 다시 검사한다(02 6.3).

---

## 2. FR 목록

| ID | 제목 | 설명(요약) | 우선순위 | 관련 상태 전이 | 수용 기준 요약 |
|---|---|---|---|---|---|
| FR-101 | 프로젝트 생성 마법사 | 6단계 화면으로 장르 템플릿·키워드·총 회차·1회 분량·금지 요소·제목/기획 메모를 입력 | MVP | — | 단계별 검증 실패 시 "다음" 비활성, 마지막 단계에서 생성 요청 |
| FR-102 | 프로젝트 입력 검증 규칙 | 입력 필드별 타입·기본값·허용 범위·오류 문구 | MVP | — | 범위 밖 값은 400 `VALIDATION_ERROR`와 필드별 메시지 |
| FR-103 | 프로젝트 생성 처리 | 프로젝트·문서 6행·회차 행을 한 트랜잭션으로 생성, 입력 필터 작업 등록 | MVP | TD-00, TE-00 | 201 응답 후 문서 6개 `draft`, 회차 `total`개 `pending` |
| FR-104 | 프로젝트 목록 | 활성/보관 탭, 진행 요약 카드, 최근 수정순 | MVP | — | 보관 프로젝트는 기본 목록에서 제외 |
| FR-105 | 프로젝트 조회 | 프로젝트 설정·진행 요약 조회 | MVP | — | 다른 소유자·없는 ID는 404 `PROJECT_NOT_FOUND` |
| FR-106 | 프로젝트 설정 변경 | 장르 템플릿·키워드·금지 요소·기획 메모 변경 시 설정 리비전 +1, ① stale | MVP | TD-14 | 승인된 ①이 `stale`(`project_settings_changed`) |
| FR-107 | 총 회차 사전 변경 | ④⑤에 버전이 없을 때만 설정에서 총 회차 변경 | MVP | TE-00, TE-20(준용) | ④ 버전 존재 시 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` |
| FR-108 | 프로젝트 보관·보관 해제 | "삭제"는 보관(읽기 전용)으로 제공, 물리 삭제 없음 | MVP | — | 보관 프로젝트의 변경 요청은 409 `PROJECT_ARCHIVED` |
| FR-110 | 문서 본문 형식·구조 검사 | Markdown + 고정 H2 섹션, 구조 검사 결과를 경고로 표시 | MVP | — | 필수 섹션 누락 시 경고 목록, 제출·승인은 막지 않음 |
| FR-111 | ① 작품 기획서 필수 섹션 | 7개 필수 + 1개 선택 섹션 | MVP | — | 섹션별 최소 기준 위반 시 경고 |
| FR-112 | ② 세계관 설정 필수 섹션 | 4개 필수 + 1개 선택, 고유명사 사전 표 형식 | MVP | — | 고유명사 5행 미만 시 경고 |
| FR-113 | ③ 인물 설정 필수 섹션 | 4개 필수, 인물 H3·필드 형식 | MVP | — | 주연 0명 또는 5명 이상이면 경고 |
| FR-114 | ④ 전체 구성 필수 섹션 | 5개 필수, 아크 표가 1~총 회차를 빈틈없이 덮음 | MVP | — | 회차 범위 누락·중복 시 경고 |
| FR-115 | ⑤ 회차별 아웃라인 필수 섹션 | 1~총 회차의 회차별 항목 | MVP | — | 누락 회차 번호 목록 경고 |
| FR-116 | ⑥ 문체 가이드 필수 섹션 | 5개 필수, 수치 범위 포함 | MVP | — | 예시 문단 2개 미만 시 경고 |
| FR-120 | 문서 생성 순서·선행 조건 | 직접 의존 문서가 모두 승인돼야 생성·제출·승인 가능 | MVP | TD-01, TD-06, TD-07, TD-11의 `G-DEPS` | 미승인 의존 문서가 있으면 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED` |
| FR-121 | AI 생성·전체 재생성 | 근거 버전을 고정한 생성 작업 등록, 결과를 새 AI 버전으로 저장 후 자동 저작권 검사 | MVP | TD-01, TD-02, TD-03, TD-04 | 성공 시 `copyright_check`, 근거 변경 시 `draft` + 경고 |
| FR-122 | AI 수정 요청(채팅) | 현재 버전 + 자연어 지시로 새 AI 버전 생성 | MVP | TD-01(revise), TD-02, TD-03, TD-04 | 현재 버전 없으면 422 `CONTENT_EMPTY` |
| FR-123 | 생성 작업 진행 표시·취소 | SSE 진행 표시, 취소 시 상태 유지 | MVP | TD-04, TD-10(취소) | 취소 후 `jobs.status = canceled`, 문서 상태 불변 |
| FR-124 | 직접 편집 저장 | Markdown 편집 후 명시적 저장 → 새 사람 버전, `draft` | MVP | TD-05(`human_edit_saved`) | `approved` 문서 저장 시 `draft`, `approved_version_id` 유지 |
| FR-125 | 문서 버전 저장 규칙 | 버전 번호·해시·`created_by`·출처 기록, 불변 보존 | MVP | TD-02, TD-03, TD-05 | 버전 UPDATE·DELETE 경로 없음 |
| FR-126 | 버전 목록·되돌리기 | 버전 이력 조회, 이전 버전 복제로 되돌리기 | MVP | TD-05(`reverted`) | 되돌리기 후 새 버전 `reverted_from` 기록, 상태 `draft` |
| FR-127 | 검토 요청(제출) | `draft` 문서를 저작권 검사에 제출 | MVP | TD-06 | 빈 문서 422 `CONTENT_EMPTY`, 차단 내용 그대로면 422 `BLOCKED_CONTENT_UNCHANGED` |
| FR-128 | 저작권 검사 결과 반영 | 검사 완료·실패를 문서 상태와 화면에 반영 | MVP | TD-08, TD-09, TD-10 | `pass`/`warn` → `in_review`, `block` → `blocked`, 실패 → 진입 전 상태 |
| FR-130 | 문서 승인 | 6.3 조건 충족 시 승인, `warn`이면 사유 10~2,000자 | MVP | TD-11 | `Approval` 생성, 영향받은 하위 문서·회차 목록 응답 |
| FR-131 | 수정 요청 | `in_review` 문서를 사유와 함께 `draft`로 되돌림 | MVP | TD-12 | `Approval(decision=request_changes)` 생성 |
| FR-132 | 승인 이력 조회 | 문서별 `Approval` 이력과 연결 보고서 표시 | MVP | — | 이력은 최신순, 수정·삭제 불가 |
| FR-140 | stale 전파 | 새 내용 승인 시 승인된 전이적 하위 문서를 `stale`로 | MVP | TD-11, TD-13, TE-18 | ② 새 내용 승인 → ③④⑤⑥ `stale` |
| FR-141 | stale 표시 | 사유·원인·변경 내용 비교 링크 표시 | MVP | TD-13, TD-14, TD-15 | 사유별 고정 문구 표시 |
| FR-142 | stale 해소 | 내용 유지 재확인·AI 재생성·직접 편집 3경로 | MVP | TD-07, TD-01, TD-05 | `plan_revision` 사유면 재확인 422 `RECONFIRM_NOT_ALLOWED` |
| FR-143 | 회차 조정에 따른 stale 반영 | 회차 조정 승인 시 ④⑤ `stale`과 새 버전 필수 안내 | MVP | TD-15 | ④⑤ `stale_reason = plan_revision` |
| FR-150 | 문서 보드 | 6종 카드(상태·판정·작업·다음 행동)와 진행 요약 | MVP | 전 전이(표시) | SSE 수신 후 2초 이내 카드 갱신 |
| FR-151 | 집필 게이트 판정·표시 | 6종 모두 `approved`일 때만 열림, 막힌 문서 안내 | MVP | — (파생 값) | 1개라도 비승인 시 `writingGate.open = false` |
| FR-152 | 문서 에디터 화면 | 본문 편집·AI 수정 요청 패널·검사 결과·버전·승인 영역 | MVP | 전 전이(실행) | 상태별 버튼 활성 규칙이 02 6.3과 일치 |
| FR-160 | 설정 사전 데이터 추출 | ② 고유명사 표·③ 인물 항목을 승인본 기준으로 결정적 파싱 | MVP | TD-11(부수효과) | ②③ 승인 트랜잭션 안에서 사전 항목 교체 |
| FR-161 | 설정 사전 검색 | 인물·용어 이름·별칭·설명 검색 | MVP | — | 정확 일치 → 접두 일치 → 부분 일치 → 설명 일치 순 정렬 |

---

## 3. 프로젝트

### FR-101 프로젝트 생성 마법사
- **우선순위**: MVP / **화면**: `/projects/new`(기획안 6장 1 "생성 마법사")
- **설명**: 프로젝트 입력값을 6단계로 나눠 받는다. 각 단계에서 FR-102 규칙으로 즉시 검증한다.

| 단계 | 화면 제목 | 입력 필드(FR-102) | "다음" 활성 조건 |
|---|---|---|---|
| 1 | 장르 선택 | `genreTemplate` — 장르 템플릿 카드 4개(로맨스판타지·현대판타지·무협·판타지). 카드마다 장르 설명 2~3문장과 대표 관습 3개를 표시 | 1개 선택 |
| 2 | 키워드 | `keywords` — 입력 후 Enter 또는 쉼표로 칩 추가, 칩 × 버튼으로 삭제. 선택한 장르 템플릿의 추천 키워드 10개를 클릭 추가용으로 표시 | 1개 이상 10개 이하 |
| 3 | 분량 계획 | `totalEpisodes`, `charsPerEpisode.min`, `charsPerEpisode.max`, 접힌 "고급 설정"에 `lengthTolerance`. 입력값 아래에 "허용 범위 4,500~6,600자"(FR-102 계산식)를 실시간 표시 | 세 값 모두 유효 |
| 4 | 금지 요소 | `forbiddenElements` — 칩 입력(단계 2와 같은 방식). 예시 문구 "예: 회귀, 불륜, 동물 학대 묘사" | 항상(0개 허용) |
| 5 | 제목·기획 메모 | `title`(선택), `ideaMemo`(선택, 글자 수 카운터 "n/2,000") | 각 값이 범위 안 |
| 6 | 확인 | 1~5단계 값 요약 표, 각 행에 "수정" 링크(해당 단계로 이동). "프로젝트 만들기" 버튼 | 1~5단계 모두 유효 |

- 단계 이동: "이전"은 항상 가능하며 입력값을 유지한다. 브라우저 `sessionStorage`에 마법사 입력값을 단계 이동마다 저장하고, 같은 탭에서 새로 고침하면 복원한다. 생성 성공 시 지운다. 서버에는 마법사 임시 저장을 두지 않는다.
- "프로젝트 만들기" 클릭 시 버튼을 비활성화하고 FR-103 요청을 1회만 보낸다. 성공하면 문서 보드(`/projects/{projectId}`)로 이동한다. 400이면 첫 번째 오류 필드가 있는 단계로 이동해 필드별 메시지를 표시한다.

**수용 기준**
- AC-101-1: 단계 2에서 키워드 0개 → "다음" 버튼 `disabled`.
- AC-101-2: 단계 3에서 min 5,000, max 6,000, 허용 오차 10 입력 → "허용 범위 4,500~6,600자" 표시.
- AC-101-3: 단계 5까지 입력 후 새로 고침 → 단계 1~5 입력값이 그대로 복원된다.
- AC-101-4: 단계 6에서 "프로젝트 만들기"를 빠르게 2번 클릭 → 생성 요청은 1건만 전송된다.

### FR-102 프로젝트 입력 검증 규칙
- **우선순위**: MVP
- **설명**: 생성(FR-103)·설정 변경(FR-106·107) 요청에 공통으로 적용하는 필드 규칙. 같은 zod 스키마(`src/server/domain/project/schemas.ts`)를 서버와 클라이언트 폼이 함께 쓴다(`01-architecture` 7.4). 요청 객체는 `z.strictObject`로 모르는 필드를 거절한다.

| 필드(API) | DB 컬럼(가칭) | 타입 | 필수 | 기본값 | 허용 범위·정규화 | 오류 메시지 예 |
|---|---|---|---|---|---|---|
| `title` | `title` | string | 선택 | `"제목 미정 YYYY-MM-DD"`(생성일, KST) | trim 후 1~100자. 빈 문자열·생략 시 기본값 | "제목은 100자 이하로 입력하세요." |
| `genreTemplate` | `genre_template` | enum | 필수 | 없음(사용자가 반드시 선택) | `romance_fantasy` \| `modern_fantasy` \| `wuxia` \| `fantasy`(D-11) | "장르를 선택하세요." |
| `keywords` | `keywords` | string[] | 필수 | 없음 | 1~10개. 항목마다 trim 후 1~30자. 대소문자 무시 중복은 먼저 입력한 것만 남김. 쉼표(`,`)는 항목 안에 넣을 수 없음(구분자) | "키워드는 1~10개 입력하세요." / "키워드는 30자 이하로 입력하세요." |
| `totalEpisodes` | `total_episodes` | integer | 필수 | 100 | 1~500 정수. 소수·문자열 거절(클라이언트는 천 단위 쉼표를 제거 후 전송) | "총 회차는 1~500 사이 정수로 입력하세요." |
| `charsPerEpisode.min` | `chars_per_episode_min` | integer | 필수 | 5,000 | 1,000~20,000 정수, `min ≤ max` | "최소 분량은 1,000~20,000자 사이로 입력하세요." |
| `charsPerEpisode.max` | `chars_per_episode_max` | integer | 필수 | 6,000 | 1,000~20,000 정수, `max ≥ min`(같아도 됨) | "최대 분량은 최소 분량 이상이어야 합니다." |
| `lengthTolerance` | `length_tolerance` | integer(%) | 선택 | 10 | 0~30 정수 | "허용 오차는 0~30% 사이로 입력하세요." |
| `forbiddenElements` | `forbidden_elements` | string[] | 선택 | `[]` | 0~30개. 항목마다 trim 후 1~100자. 중복 제거 규칙은 `keywords`와 같음 | "금지 요소는 30개까지 입력할 수 있습니다." |
| `ideaMemo` | `idea_memo` | string | 선택 | `""` | trim 후 0~2,000자 | "기획 메모는 2,000자 이하로 입력하세요." |

- **허용 분량 범위 계산식**(D-57, 00-overview 7.3 허용 오차·D-21): 허용 하한 = ⌈min × (100 − t) / 100⌉, 허용 상한 = ⌊max × (100 + t) / 100⌋ (t = `lengthTolerance`). 기본값이면 4,500~6,600자. 최댓값 조합(20,000자, 30%)에서도 허용 상한 26,000자로 회차 본문 길이 제한 30,000자(`01-architecture` 7.4) 안에 든다. Step 5의 분량 검사는 이 계산식을 그대로 쓴다.
- **마법사 밖에서 정하는 값**: 텍스트 유사도 기준값(차단 50자·경고 20자, D-07)은 생성 시 전역 기본값으로 채우고, 조정은 Step 7(FR-4xx)이 정의하는 설정 화면에서 한다. 설정 리비전(`settings_rev`)은 생성 시 1이다.
- 총 회차 상한 500의 근거: ⑤ 회차별 아웃라인이 1회당 최대 약 350자(FR-115)일 때 500화 × 350자 = 175,000자로 문서 본문 제한 200,000자 안에 든다(D-49).

**수용 기준**
- AC-102-1: `totalEpisodes = 0`, `501`, `10.5`, `"100"` 각각 → 400 `VALIDATION_ERROR`, `details.fields[0].field = "totalEpisodes"`.
- AC-102-2: `charsPerEpisode = { min: 6000, max: 5000 }` → 400, 필드 `charsPerEpisode.max`.
- AC-102-3: `keywords = ["회귀", " 회귀 ", "복수"]` → 저장값 `["회귀", "복수"]`.
- AC-102-4: `keywords = []` 또는 11개 → 400.
- AC-102-5: `title` 생략, 2026-12-28 생성 → 저장값 `"제목 미정 2026-12-28"`.
- AC-102-6: 요청에 정의되지 않은 필드 `foo` 포함 → 400.
- AC-102-7: `lengthTolerance` 생략 → 저장값 10.

### FR-103 프로젝트 생성 처리
- **우선순위**: MVP / **관련 전이**: TD-00, TE-00
- **설명**: `POST /api/projects`(가칭)가 FR-102 검증 후 **트랜잭션 1개**에서 다음을 만든다(D-33).
  1. `projects` 행: 입력값, `owner_id` = 소유자, `settings_rev = 1`, `archived_at = null`.
  2. `documents` 6행(①~⑥): `status = draft`, `current_version_id = null`, `approved_version_id = null`(TD-00).
  3. `episodes` 행: 1화 ~ `totalEpisodes`화, 모두 `status = pending`(TE-00).
- 커밋 후 프로젝트 입력(`title`, `keywords`, `forbiddenElements`, `ideaMemo`)을 대상으로 `input_filter` 작업을 `check` 큐에 등록한다. 결과는 문서 보드의 경고 배너로만 보여 주며 이후 진행을 막지 않는다(D-56). 감지 항목·판정·배너 문구는 Step 7(FR-4xx)이 정한다.
- 응답: `201 { project, inputFilterJobId }`.

**수용 기준**
- AC-103-1: `totalEpisodes = 120`으로 생성 → `documents` 6행 모두 `draft`·`current_version_id = null`, `episodes` 120행 모두 `pending`, 번호 1~120.
- AC-103-2: 생성 트랜잭션 중 회차 행 삽입이 실패하도록 만들면 → `projects`·`documents` 행도 남지 않는다.
- AC-103-3: 생성 성공 → 같은 프로젝트의 `jobs`에 `type = input_filter`, `status = queued` 행 1건.
- AC-103-4: 입력 필터 작업이 실패해도 → 프로젝트·문서 상태는 바뀌지 않고 ① AI 생성(FR-121)을 요청할 수 있다.

### FR-104 프로젝트 목록
- **우선순위**: MVP / **화면**: `/projects`
- **설명**: 소유자의 프로젝트를 카드 목록으로 보여 준다.
  - 탭: "진행 중"(`archived_at = null`, 기본) / "보관됨"(`archived_at ≠ null`).
  - 정렬: `projects.updated_at` 내림차순. `updated_at`은 프로젝트 행을 잠그는 모든 상태 변경 트랜잭션(02 1.2-2)에서 `now()`로 갱신한다.
  - 페이지 크기 50, 커서 기반 "더 보기".
  - 카드 표시 항목: 제목, 장르 라벨, 총 회차, 확정 회차 수(`locked_count`), 승인 문서 수 "승인 n/6", 집필 게이트 상태("집필 가능" / "기획 중" / "집필 일시 정지"(확정 회차 ≥ 1 또는 진행 중 회차가 있는데 게이트가 닫힘)), 활성 작업 수, 마지막 수정 시각(상대 시간, 예: "3분 전").
  - 빈 상태: "아직 프로젝트가 없습니다" + "첫 프로젝트 만들기" 버튼(`/projects/new`).

**수용 기준**
- AC-104-1: 진행 중 2개·보관 1개 → "진행 중" 탭 카드 2개, "보관됨" 탭 카드 1개.
- AC-104-2: 프로젝트 A의 문서를 편집하면 → 목록 첫 카드가 A.
- AC-104-3: 6종 중 4종 `approved` → 카드에 "승인 4/6", 게이트 "기획 중".

### FR-105 프로젝트 조회
- **우선순위**: MVP
- **설명**: `GET /api/projects/{projectId}`(가칭)는 FR-102의 모든 필드, `settingsRev`, `archivedAt`, `lockedCount`, `writingGate`(FR-151), 문서 6종 요약(type·status·currentVersionNo·파생 판정·활성 작업), 최신 입력 필터 결과 요약을 돌려준다. 화면은 문서 보드(FR-150)이며, 설정은 보드 오른쪽 위 "프로젝트 설정" 버튼으로 여는 패널에서 보고 고친다(FR-106).
- 다른 `owner_id`의 프로젝트와 없는 ID는 구별하지 않고 404 `PROJECT_NOT_FOUND`(`01-architecture` 7.3).

**수용 기준**
- AC-105-1: 존재하지 않는 UUID → 404 `PROJECT_NOT_FOUND`.
- AC-105-2: 응답의 `documents` 배열은 항상 6개이며 순서는 ①②③④⑤⑥.

### FR-106 프로젝트 설정 변경
- **우선순위**: MVP / **관련 전이**: TD-14
- **설명**: `PATCH /api/projects/{projectId}`(가칭)로 설정을 부분 변경한다. FR-102 규칙을 같은 방식으로 적용한다. 필드별 영향은 다음과 같다.

| 필드 | 변경 시 영향 |
|---|---|
| `genreTemplate`, `keywords`, `forbiddenElements`, `ideaMemo` | ① 생성의 입력이므로 **설정 리비전 +1**. ①이 `approved`면 TD-14로 ① → `stale`(`stale_reason = project_settings_changed`). ①이 `approved`가 아니면 상태는 그대로이고, 그 ①을 승인하려 할 때 `G-BASIS`가 옛 리비전 근거를 거절한다(422 `DOCUMENT_BASIS_OUTDATED`). 커밋 후 `input_filter` 작업 재등록(D-42, D-48, D-58) |
| `title` | 문서·회차 상태 영향 없음 |
| `charsPerEpisode`, `lengthTolerance` | 문서 상태 영향 없음. 다음 본문 생성부터 적용(02 3.3) |
| `totalEpisodes` | FR-107 규칙으로만 변경 가능 |

- 값이 실제로 바뀐 필드만 영향 판정에 쓴다. 정규화 후 기존 값과 같으면 리비전을 올리지 않는다(예: 키워드 순서만 바꾼 경우는 "바뀜"으로 본다 — 순서가 프롬프트에 반영되기 때문).
- ①에 활성 생성 작업이 있는 동안 변경하면 변경은 그대로 적용되고, 작업 결과는 TD-03(근거 변경)으로 `draft`에 저장된다.
- 하위 문서(②~⑥)는 ①이 **새 내용으로** 재승인될 때 FR-140으로 stale이 된다(D-42).
- 응답: `200 { project, staleDocuments: ["project_brief"] | [] }`.

**수용 기준**
- AC-106-1: ①~⑥ 모두 `approved`, `forbiddenElements`에 1개 추가 → ① `stale`·`stale_reason = project_settings_changed`, ②~⑥ `approved` 유지, `settingsRev` 1 증가, 집필 게이트 닫힘.
- AC-106-2: `title`만 변경 → `settingsRev` 불변, 문서 상태 불변.
- AC-106-3: ① `in_review`(근거 리비전 1) 상태에서 `keywords` 변경 → ① 상태 `in_review` 유지, ① 승인 요청 시 422 `DOCUMENT_BASIS_OUTDATED`.
- AC-106-4: 같은 키워드 배열로 PATCH → `settingsRev` 불변.

### FR-107 총 회차 사전 변경
- **우선순위**: MVP / **관련 전이**: TE-00·TE-20 부수효과 준용(D-50)
- **설명**: 총 회차는 ④가 만들어지기 전까지만 설정에서 직접 바꿀 수 있다. 그 뒤로는 회차 조정(`PlanRevision`, TP-00, Step 6 FR-3xx)으로만 바꾼다.
  - **허용 조건(모두 참)**: ④ `arc_structure`와 ⑤ `episode_outline`의 `current_version_id`가 모두 null ∧ ④⑤에 활성 작업이 없음. 이 조건에서는 집필 게이트가 한 번도 열린 적이 없으므로 모든 회차가 `pending`이다.
  - 실패: 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`, `message` = "④ 전체 구성이 작성된 뒤에는 총 회차 조정 기능으로 변경하세요."
  - 처리: 같은 트랜잭션에서 늘리면 `pending` 회차 행을 (기존 최대 번호+1 ~ 새 총 회차)로 추가(TE-00과 같은 부수효과), 줄이면 번호 > 새 총 회차인 `pending` 행을 물리 삭제(TE-20과 같은 부수효과). 설정 리비전은 올리지 않는다(①의 입력이 아니다).

**수용 기준**
- AC-107-1: ④ 버전 없음, 100 → 80 → `episodes` 80행(1~80), `total_episodes = 80`.
- AC-107-2: ④에 버전 1개(`draft`) 있음, 100 → 80 → 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`, 회차 행 불변.
- AC-107-3: ④에 생성 작업 `running` → 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`.

### FR-108 프로젝트 보관·보관 해제
- **우선순위**: MVP
- **설명**: 저작권 보고서·`Approval`·버전은 분쟁 증빙이라 지우지 않으므로(00-overview 7.3, `01-architecture` 7.7), 사용자에게 보이는 "삭제"는 **보관**으로 제공한다(D-51). 물리 삭제 기능은 MVP에 없다.
  - 보관(`POST …/archive`): 확인 모달("보관하면 읽기 전용이 됩니다. 저작권 검토 기록은 보존됩니다.") 후 `archived_at = now()`.
    - 가드: 프로젝트에 활성 작업(`jobs.status ∈ {queued, running}`, 입력 필터 포함)과 `generating` 상태의 회차 조정이 없어야 한다. 실패 시 409 `PROJECT_HAS_ACTIVE_JOBS`(`details.jobs`에 작업 ID·type 목록).
  - 보관 해제(`POST …/unarchive`): `archived_at = null`. 상태값은 보관 전 그대로다.
  - 보관된 프로젝트: 조회·검토 기록 내보내기는 가능, 모든 변경 요청(설정 변경, 생성, 편집, 제출, 승인, 회차·회차 조정 행위)은 409 `PROJECT_ARCHIVED`. 화면은 상단에 "보관된 프로젝트 — 읽기 전용" 배너와 "보관 해제" 버튼을 표시하고 편집·생성 버튼을 숨긴다.

**수용 기준**
- AC-108-1: 활성 작업 없음 → 보관 200, 목록 "보관됨" 탭으로 이동.
- AC-108-2: ① 생성 작업 `queued` → 보관 409 `PROJECT_HAS_ACTIVE_JOBS`.
- AC-108-3: 보관 프로젝트에서 ① 편집 저장 → 409 `PROJECT_ARCHIVED`, 버전 생성 없음.
- AC-108-4: 보관 → 해제 → 문서 상태가 보관 전과 같다.

---

## 4. 기획 문서 형식과 필수 섹션

### FR-110 문서 본문 형식·구조 검사
- **우선순위**: MVP
- **설명**:
  1. **형식**: 기획 문서 본문은 Markdown(CommonMark + GFM 표) 문자열 1개다(D-47). 문서마다 FR-111~116에 정한 **필수 섹션을 H2(`## `) 제목으로**, 표에 적힌 제목 문자열 그대로 둔다. 섹션 순서는 표 순서를 권장하되 검사하지 않는다. 필수 섹션 외의 H2 섹션을 추가해도 된다.
  2. **길이 제한**: 본문은 200,000자 이하(02 TD-05, `01-architecture` 7.4). 초과 저장은 400 `VALIDATION_ERROR`.
  3. **구조 검사**: 순수 함수 `validateDocumentStructure(type, markdown, project)`가 버전 저장 시마다 실행되어 경고 목록을 버전에 저장한다. 경고 형식: `{ code, section, message }`. 코드값: `section_missing`(필수 섹션 없음), `section_empty`(제목만 있고 내용 없음), `min_count`(항목 수 미달), `max_count`(항목 수 초과), `format_invalid`(표·필드 형식 불일치), `range_invalid`(회차 범위 누락·중복·초과), `duplicate_entry`(같은 이름 중복).
  4. **경고의 효력**: 구조 경고는 **제출(TD-06)·승인(TD-11)을 막지 않는다**. 상태 전이 가드는 `02-state-machines`에 정의된 것만 쓴다. 에디터·보드·승인 버튼 옆에 경고 수를 표시하고, 승인 클릭 시 경고가 1개 이상이면 확인 모달("구조 경고 3건이 있습니다. 그대로 승인할까요?")을 띄운다.
  5. **AI 출력은 구조를 충족해야 한다**: AI 생성·수정 결과가 `section_missing` 또는 `format_invalid` 경고를 1개라도 내면 LLM 출력 스키마 오류로 보고 Step 10의 재시도 규칙을 적용한다. 재시도를 모두 소진하면 TD-04(생성 실패)다. `min_count`·`max_count` 등 나머지 경고는 결과를 저장하고 경고로 표시한다.
  6. **장르 템플릿에 따른 섹션 설명 문구**: 섹션 제목은 장르와 무관하게 고정이다. 장르 템플릿은 섹션 안 작성 지침과 예시만 바꾼다(예: ② "규칙 체계" 섹션은 무협이면 무공·내공 체계, 현대판타지면 각성·등급 체계를 쓰도록 안내). 지침 문구는 Step 11.
  7. 필드 형식 규칙(인물·회차 항목 공통): 항목 제목은 H3(`### `), 필드는 `- **필드명**: 값` 한 줄 형식이다. 값이 여러 개면 쉼표로 구분한다.

**수용 기준**
- AC-110-1: ② 본문에 `## 고유명사 사전`이 없음 → 저장된 버전의 경고에 `{ code: "section_missing", section: "고유명사 사전" }` 포함, 같은 버전을 제출하면 202로 성공(경고가 제출을 막지 않음).
- AC-110-2: AI 생성 결과에 ③ `## 관계도`가 없음 → 그 결과는 버전으로 저장되지 않고 재시도된다.
- AC-110-3: 200,001자 본문 저장 → 400 `VALIDATION_ERROR`.

### FR-111 ① 작품 기획서(`project_brief`) 필수 섹션
- **우선순위**: MVP / **입력**: 프로젝트 설정(장르 템플릿·키워드·금지 요소·기획 메모·총 회차·제목)

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `title_candidates` | 제목 후보 | 작품 제목 후보 목록. 프로젝트 `title`이 기본값이 아니면 1번 후보로 포함 | 목록 항목 3~5개 |
| `logline` | 로그라인 | 주인공·목표·갈등이 드러나는 1~2문장 | 1~300자 |
| `genre` | 장르 | 메인 장르(템플릿 라벨)와 하위장르 태그 | 하위장르 1~3개 |
| `target_readers` | 타깃 독자 | 연령대, 선호 취향, 주 이용 플랫폼 유형 | 비어 있지 않음 |
| `tone` | 톤 | 톤 키워드와 각 1문장 설명 | 톤 키워드 3~5개 |
| `core_appeal` | 핵심 재미 요소 | 독자가 계속 읽게 만드는 요소 | 목록 항목 3~5개 |
| `differentiation` | 차별점 | 장르 관습 대비 다른 점, 항목마다 "관습 → 이 작품" 형식 | 목록 항목 2~4개 |
| `synopsis` (선택) | 시놉시스 | 전체 줄거리 개요 | 있으면 300~2,000자 |

- 금지 요소(`forbiddenElements`)가 어느 섹션에도 나오지 않아야 한다. 등장 여부 판정은 저작권 검사가 아니라 Step 11 프롬프트 규칙과 Step 5 일관성 검사의 책임이며, 이 FR은 섹션 구조만 정한다.

### FR-112 ② 세계관 설정(`worldbuilding`) 필수 섹션
- **우선순위**: MVP / **근거**: ①

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `era_setting` | 시대·장소 | 시대 배경, 주요 무대 지역 | 무대 지역 2개 이상(목록 항목) |
| `social_structure` | 사회 구조 | 신분·계급, 정치 체제, 주요 세력·조직 | 세력·조직 2개 이상 |
| `rules_system` | 규칙 체계 | 마법·능력·무공 등 세계 규칙: 원천, 등급(단계), 제약과 대가 | "제약" 또는 "대가"를 적은 항목 1개 이상 |
| `glossary` | 고유명사 사전 | GFM 표. 헤더는 정확히 `| 용어 | 분류 | 설명 | 별칭 |`(별칭 열은 생략 가능). 분류 값은 `인물`·`지명`·`조직`·`능력`·`물품`·`사건`·`기타` 중 하나. 별칭은 쉼표 구분 | 데이터 행 5개 이상, 분류 값 7종 외 사용 시 `format_invalid`, 같은 용어 2회 이상 `duplicate_entry` |
| `history` (선택) | 역사·연표 | 주요 과거 사건과 시점 | — |

- 고유명사 사전은 설정 사전(FR-160)과 저작권 고유명사 충돌 검사(Step 7)의 입력이다.

### FR-113 ③ 인물 설정(`characters`) 필수 섹션
- **우선순위**: MVP / **근거**: ①②

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `main_characters` | 주연 | 인물마다 `### 이름` + 필드: 역할, 나이, 외형, 성격, 목표, 결핍, 말투, 말투 예시 | 인물 1~4명. 필드 8개 모두 존재. "말투 예시"는 대사 2개 이상(따옴표로 묶은 문장 수) |
| `supporting_characters` | 조연 | 인물마다 `### 이름` + 필드: 역할, 나이, 성격, 목표, 주인공과의 관계, 말투 예시 | 인물 2명 이상. 필드 6개 모두 존재 |
| `relationships` | 관계도 | GFM 표 `| 인물 A | 인물 B | 관계 | 변화 방향 |` | 데이터 행 3개 이상. 표의 인물 이름이 주연·조연 H3 이름에 없으면 `format_invalid` |
| `growth_arcs` | 성장 곡선 | 주연마다 `### 이름` + 필드: 시작 상태, 전환점(아크 또는 회차 구간), 도달 상태 | 주연 전원 포함 |

- 주연·조연 H3 항목은 설정 사전(FR-160)의 인물 항목이 된다. 두 섹션을 합쳐 같은 이름이 2번 나오면 `duplicate_entry`.

### FR-114 ④ 전체 구성(`arc_structure`) 필수 섹션
- **우선순위**: MVP / **근거**: ①②③, 프로젝트 `total_episodes`

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `act_division` | 아크 분할 | GFM 표 `| 아크 | 이름 | 회차 범위 | 핵심 목표 |`. 회차 범위 형식 `시작-끝`(예: `1-25`) | 아크 1개 이상. 범위들이 1~`total_episodes`를 빈틈·겹침 없이 오름차순으로 덮어야 함(위반 시 `range_invalid`, 누락·중복 회차 번호를 메시지에 표시) |
| `major_events` | 주요 사건 | 아크마다 `### 아크 이름` + 사건 목록, 사건마다 `(n화)` 위치 표기 | 아크마다 사건 3개 이상 |
| `twists` | 반전 | 반전 목록, 항목마다 위치 `(n화)` | 1개 이상, 위치 ≤ `total_episodes` |
| `ending_direction` | 결말 방향 | 결말의 방향과 주요 인물의 최종 상태 | 100~1,500자 |
| `foreshadowing_list` | 떡밥 목록 | GFM 표 `| ID | 떡밥 | 심는 회차 | 회수 회차 |`. ID 형식 `F-001`부터 3자리 일련번호 | 행 3개 이상. 심는 회차 < 회수 회차 ≤ `total_episodes`. ID 중복 `duplicate_entry` |

- 떡밥 ID는 ⑤ "회수할 떡밥" 필드, `StoryState.foreshadowing`(Step 5), 회차 조정의 미회수 떡밥 목록(Step 6)이 같은 값으로 참조한다.
- 회차 조정 후 재생성 시 확정 구간 내용 유지 규칙은 Step 6이 정한다(02 7.3).

### FR-115 ⑤ 회차별 아웃라인(`episode_outline`) 필수 섹션
- **우선순위**: MVP / **근거**: ④, 프로젝트 `total_episodes`

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `episodes` | 회차별 아웃라인 | 회차마다 `### n화: 회차 제목` + 필드: 핵심 사건, 등장인물, 절단 신공, 회수할 떡밥(떡밥 ID 쉼표 구분 또는 `없음`), 심을 떡밥(선택, 같은 형식) | 1~`total_episodes` 모든 번호가 정확히 1번씩(누락·중복·초과 번호는 `range_invalid`). 필수 필드 4개 존재. 회차 항목 1개당 350자 이하(초과 시 `max_count`). 떡밥 ID가 ④ 승인본 떡밥 목록에 없으면 `format_invalid` |

- 총 회차가 클 때 AI 생성은 ④ 아크 단위로 나눠 실행하고 하나의 버전으로 합쳐 저장한다(분할 규칙은 Step 10).
- n화 항목이 없는 상태로 승인된 경우의 비트 생성 동작은 Step 5가 정한다.

### FR-116 ⑥ 문체 가이드(`style_guide`) 필수 섹션
- **우선순위**: MVP / **근거**: ①③

| 섹션 키 | H2 제목 | 내용 기준 | 검사(경고) 규칙 |
|---|---|---|---|
| `pov_tense` | 시점·시제 | 시점 1개(`1인칭 주인공`·`1인칭 관찰자`·`3인칭 제한`·`3인칭 전지` 중), 시제 1개(`과거`·`현재` 중) | 필드 `- **시점**:`·`- **시제**:` 값이 허용 목록 안 |
| `sentence_length` | 문장 길이 | 평균 문장 길이 목표 범위(자), 문단당 문장 수 범위 | 필드 `- **평균 문장 길이**: 20-40자` 형식의 정수 범위 1개 이상 |
| `dialogue_ratio` | 대사 비율 | 본문 대비 대사 비율 목표 범위 | `- **대사 비율**: 30-50%` 형식, 0~100 범위 |
| `forbidden_expressions` | 금지 표현 | 피할 표현·말버릇 목록. 프로젝트 `forbiddenElements` 전체를 포함 | 목록 항목 3개 이상, `forbiddenElements` 중 빠진 항목이 있으면 `min_count` |
| `sample_paragraphs` | 예시 문단 | 이 문체로 쓴 문단. 서술 위주 1개 이상, 대사 포함 1개 이상 | `### 예시 n` 2개 이상, 각 300~800자 |

- Step 5의 분량·일관성 검사와 본문 생성 프롬프트는 `pov_tense`·`dialogue_ratio`의 값을 그대로 쓴다.

**FR-111~116 공통 수용 기준**
- AC-111-1~AC-116-1: 각 문서 type의 "검사 규칙" 열 위반 예 1개씩(예: ① 제목 후보 2개, ② 고유명사 4행, ③ 주연 5명, ④ 범위 `1-25, 27-100`, ⑤ 37화 누락, ⑥ 예시 1개) → 해당 경고 코드가 정확히 생성된다.
- AC-114-2: `total_episodes = 100`, 아크 범위 `1-30, 31-70, 71-100` → `range_invalid` 없음.
- AC-115-2: ⑤에 `### 12화` 2회 → `range_invalid` 메시지에 "12화 중복".

---

## 5. 문서 생성·편집·버전

### FR-120 문서 생성 순서·선행 조건
- **우선순위**: MVP / **관련 전이**: TD-01·TD-06·TD-07·TD-11의 `G-DEPS`
- **설명**: 작업 순서는 ① → ② → ③ → {④ → ⑤, ⑥}이다(02 3.1). 직접 의존 문서가 **모두 `approved`** 여야 그 문서를 AI 생성·AI 수정 요청·제출·재확인·승인할 수 있다.

| 문서 | 생성·제출·승인에 필요한 `approved` 문서 |
|---|---|
| ① | 없음(프로젝트 설정만) |
| ② | ① |
| ③ | ①, ② |
| ④ | ①, ②, ③ |
| ⑤ | ④ |
| ⑥ | ①, ③ (④⑤와 병행 가능) |

- 직접 편집(TD-05)은 의존 문서 상태와 무관하게 언제든 가능하다(빈 문서에 사람이 처음부터 쓸 수도 있다). 단 제출 시 `G-DEPS`를 검사한다.
- 실패 응답: 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`, `details.documents = ["project_brief"]` 형식(미승인 직접 의존 문서 type 목록).
- 화면: 조건 미충족 문서의 "AI 생성" 버튼은 비활성이며 "①② 승인 후 생성할 수 있습니다"처럼 미승인 문서 번호를 표시한다.

**수용 기준**
- AC-120-1: ① `approved`, ② `in_review` → ③ AI 생성 요청 422, `details.documents = ["worldbuilding"]`.
- AC-120-2: ①②③ `approved`, ④ `draft` → ⑥ AI 생성 요청 202(④ 미승인과 무관).
- AC-120-3: ① `draft` → ② 직접 편집 저장 200(상태 `draft`), ② 제출 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`.

### FR-121 AI 생성·전체 재생성
- **우선순위**: MVP / **관련 전이**: TD-01(mode=`generate`), TD-02, TD-03, TD-04
- **설명**:
  - 요청: `POST …/documents/{docType}/generate`(가칭), 본문 `{ mode: "generate", instruction?: string }`. `instruction`은 선택 "추가 지시"(trim 후 0~4,000자, `01-architecture` 7.4). 현재 버전이 있으면 그 내용은 입력에 넣지 않고 처음부터 다시 쓴다(= 전체 재생성).
  - 허용 상태: `draft`, `in_review`, `approved`, `blocked`, `stale`. `copyright_check`는 검사 작업이 활성이라 409 `JOB_ALREADY_RUNNING`.
  - 가드: `G-NOJOB` → `G-DEPS`(TD-01).
  - 이미 버전이 있는 문서(특히 `approved`·`in_review`)에서 요청하면 화면은 먼저 확인 모달("새 버전이 만들어지고 이 문서는 다시 저작권 검토·승인을 받아야 합니다. 승인본은 버전 이력에 남습니다.")을 띄운다.
  - 작업 등록: `jobs`(type=`document_generation`, `queued`), payload에 `mode`, `instruction`, **근거 버전 맵**(직접 의존 문서의 현재 `approved_version_id`, ①은 `{ project_settings_rev }`)을 고정한다. 응답 `202 { jobId }`.
  - **생성 맥락**(D-55): 프로젝트 설정(장르 템플릿·키워드·금지 요소·기획 메모·총 회차·1회 분량) + payload 근거 맵의 **직접 의존 문서 승인본 전문** + 장르 템플릿의 해당 문서 지침. 의존 문서의 미승인 현재 버전은 넣지 않는다. 조립·캐싱은 Step 10, 프롬프트는 Step 11. `instruction`은 Step 7 입력 필터의 검사 대상이다.
  - 결과 처리(워커):
    - 근거 버전이 현재 승인본과 같고 결과 해시가 과거 `block` 해시와 다르면 → TD-02: AI 버전 저장, `copyright_check`, 저작권 검사 자동 등록.
    - 다르면 → TD-03: AI 버전 저장, `draft`, `job.succeeded`의 `details.warning`(`basis_outdated` 또는 `blocked_content_unchanged`). 화면 문구: `basis_outdated` = "생성 중에 앞 문서가 바뀌었습니다. 내용을 확인하고 다시 생성하거나 검토 요청하세요." / `blocked_content_unchanged` = "생성 결과가 이전에 차단된 내용과 같습니다. 지시를 바꿔 다시 생성하세요."
    - 실패 → TD-04: 상태·내용 불변, 화면에 오류 요약 토스트와 "다시 시도" 버튼.

**수용 기준**
- AC-121-1: ① `draft`(버전 없음) AI 생성 → 202, 작업 성공 후 ① `copyright_check`, 버전 1(`created_by = ai`, `source = ai_generate`), `copyright_check` 작업 1건 등록.
- AC-121-2: ③ 생성 작업 실행 중 ②가 새 버전으로 재승인됨 → ③ 결과는 `draft`로 저장, `job.succeeded.details.warning = "basis_outdated"`.
- AC-121-3: 생성 작업이 재시도 소진으로 실패 → 문서 상태·`current_version_id` 불변, `jobs.status = failed`.
- AC-121-4: 같은 문서에 작업 `queued` 상태에서 재요청 → 409 `JOB_ALREADY_RUNNING`.
- AC-121-5: `instruction` 4,001자 → 400 `VALIDATION_ERROR`.

### FR-122 AI 수정 요청(채팅)
- **우선순위**: MVP / **관련 전이**: TD-01(mode=`revise`), TD-02, TD-03, TD-04 / **화면**: 문서 에디터 오른쪽 패널(기획안 6장 3)
- **설명**:
  - 요청: 본문 `{ mode: "revise", instruction: string }`. `instruction`은 trim 후 1~4,000자 필수.
  - 가드: `G-NOJOB` → `G-DEPS` → `current_version_id ≠ null`(아니면 422 `CONTENT_EMPTY`)(TD-01).
  - LLM 입력: FR-121의 생성 맥락 + **현재 버전 전문** + 이번 지시문. 이전 지시문·대화 이력은 넣지 않는다(요청마다 독립, D-55).
  - 패널 표시: 이 문서의 AI 버전 중 `source = ai_revise`인 것을 시간순 말풍선으로 보여 준다. 말풍선 1개 = 사용자 지시문 + 결과 버전 번호 링크("v7 생성됨 · 변경 보기"). "변경 보기"는 직전 버전과의 diff를 연다(diff 표시 규칙은 Step 6 FR-3xx).
  - 결과 처리·실패 처리는 FR-121과 같다.
  - 수정 요청(FR-131)으로 `draft`가 된 직후에는 입력창에 그 `reason`을 미리 채워 둔다(사용자가 편집 후 전송).

**수용 기준**
- AC-122-1: 버전 없는 ② revise 요청 → 422 `CONTENT_EMPTY`.
- AC-122-2: `instruction = "   "` → 400 `VALIDATION_ERROR`.
- AC-122-3: `approved` ③에 revise 성공 → 새 버전(`source = ai_revise`, `instruction` 저장), 상태 `copyright_check`, `approved_version_id`는 이전 승인 버전 유지.

### FR-123 생성 작업 진행 표시·취소
- **우선순위**: MVP / **관련 전이**: TD-04(생성 취소), TD-10(검사 취소)
- **설명**:
  - 문서에 활성 작업이 있으면 보드 카드·에디터에 작업 종류("AI 생성 중", "AI 수정 중", "저작권 검사 중"), 경과 시간(초), SSE `job.progress`의 진행 정보(생성: 출력 글자 수, 검사: 완료 항목 수 "3/6")를 표시한다. 이벤트 형식은 Step 9.
  - 활성 작업이 있는 동안 편집·생성·제출·승인 버튼은 비활성이다(`G-NOJOB`).
  - "취소" 버튼: `POST /api/jobs/{jobId}/cancel`(가칭). 생성 작업 취소는 TD-04(`canceled`, 상태 불변), 검사 작업 취소는 TD-10(`check_entry`로 복귀, 보고서 없음).
  - 작업이 끝나면 SSE `job.succeeded`/`job.failed` + `entity.updated`로 화면을 다시 읽는다.

**수용 기준**
- AC-123-1: ① 생성 `running` 중 취소 → `jobs.status = canceled`, ① 상태·버전 불변, 버튼 다시 활성.
- AC-123-2: `stale`에서 재확인으로 시작한 검사를 취소 → 문서 `stale` 복귀.

### FR-124 직접 편집 저장
- **우선순위**: MVP / **관련 전이**: TD-05(`human_edit_saved`)
- **설명**:
  - 에디터는 Markdown 원문 편집 영역과 미리보기 탭을 제공한다. 저장은 **"저장" 버튼(또는 Ctrl/Cmd+S)으로만** 서버에 반영한다. 서버 자동 저장은 하지 않는다(버전 남발 방지).
  - 브라우저 `localStorage`에 편집 중 내용을 5초마다 임시 저장하고, 같은 문서를 다시 열 때 저장되지 않은 임시본이 있으면 "저장하지 않은 편집 내용이 있습니다. 복원할까요?"를 묻는다. 저장 성공 시 임시본을 지운다. 저장하지 않은 변경이 있는 채로 페이지를 떠나면 `beforeunload` 경고를 띄운다.
  - 요청: `PUT …/documents/{docType}/content`(가칭) `{ content }`. 가드: `G-NOJOB` → 200,000자 이하(TD-05).
  - **변경 없는 저장**: 정규화(줄바꿈 `\r\n`·`\r` → `\n`) 후 내용 해시가 현재 버전과 같으면 버전을 만들지 않고 상태도 바꾸지 않으며 `200 { changed: false }`를 돌려준다(D-53).
  - 변경이 있으면: 새 버전(`created_by = human`, `source = human_edit`), `current_version_id` 갱신, 상태 `draft`. `approved_version_id`·`basis`는 유지(02 2.4).
  - `approved`·`in_review`·`blocked`·`stale` 문서의 첫 편집 저장 전에는 확인 모달("저장하면 이 문서는 초안이 되어 다시 검토 요청·승인이 필요합니다. 승인 전까지 집필 게이트가 닫힙니다.")을 띄운다. 모달은 문서를 열 때마다 1회만 띄운다.
  - 빈 본문 저장은 허용한다(제출 시 `G-NONEMPTY`가 막는다).
  - 저장 응답에 구조 검사 경고(FR-110)를 포함해 에디터에 표시한다.

**수용 기준**
- AC-124-1: `approved` ② 편집 저장 → ② `draft`, 새 버전 `created_by = human`, `approved_version_id` 불변, 집필 게이트 닫힘, ③~⑥ 상태 불변.
- AC-124-2: 현재 버전과 같은 내용 저장 → `changed: false`, 버전 수·상태 불변.
- AC-124-3: `copyright_check` 상태에서 저장 → 409 `JOB_ALREADY_RUNNING`.

### FR-125 문서 버전 저장 규칙
- **우선순위**: MVP / **관련 전이**: TD-02, TD-03, TD-05
- **설명**: 모든 문서 내용 변경은 새 `DocumentVersion`을 만든다. 버전은 append-only이며 UPDATE·DELETE 경로를 만들지 않는다(`01-architecture` 7.7).

| 필드(가칭) | 값 |
|---|---|
| `versionNo` | 문서별 1부터 1씩 증가하는 정수. 화면 표기 "v3" |
| `content` | Markdown 전문(줄바꿈 `\n`으로 정규화) |
| `contentHash` | `content`의 UTF-8 바이트 SHA-256(hex). `G-NOT-BLOCKED-HASH`, stale 전파(승인 해시 비교), 변경 없음 판정에 사용 |
| `charCount` | `content`의 `char_count`(00-overview 7.3) |
| `createdBy` | `ai` \| `human`. 되돌리기는 원본 버전의 값을 복사(D-54) |
| `source` | `ai_generate` \| `ai_revise` \| `human_edit` \| `revert` |
| `instruction` | AI 요청의 지시문(없으면 null) |
| `revertedFromVersionId` | `source = revert`일 때 원본 버전 ID |
| `basisSnapshot` | AI 버전은 payload 근거 맵, 사람·되돌리기 버전은 저장 시점 문서의 `basis` 복사 |
| `jobId`, `model` | AI 버전만. 실제 응답 모델 ID(`LlmResult.model`) |
| `structureWarnings` | FR-110 경고 배열 |
| `createdAt` | 저장 시각 |

- 이 필드들은 사람 수정 비율 산출(2단계, D-14)의 원천 데이터다.

**수용 기준**
- AC-125-1: 같은 문서에 생성 → 편집 → AI 수정 → `versionNo` 1, 2, 3, `createdBy` ai, human, ai.
- AC-125-2: `document_versions` 리포지토리에 update/delete 함수가 없다(코드 리뷰·린트 규칙으로 확인).

### FR-126 버전 목록·되돌리기
- **우선순위**: MVP / **관련 전이**: TD-05(`reverted`)
- **설명**:
  - 에디터 "버전" 탭: 버전 목록(최신순)에 `versionNo`, `source` 라벨("AI 생성"·"AI 수정"·"직접 편집"·"되돌리기(v2)"), `createdAt`, `charCount`, 그 버전의 파생 판정(02 6.2), "승인본" 배지(`approved_version_id`와 같으면)를 표시한다.
  - 임의 두 버전 선택 → diff 보기. diff 표시 방식은 Step 6 FR-3xx(D-13)를 따른다.
  - "이 버전으로 되돌리기": `POST …/documents/{docType}/revert` `{ versionId }`. 가드 `G-NOJOB` → TD-05. 처리: 대상 버전 내용을 복제한 새 버전(`source = revert`, `revertedFromVersionId`), 상태 `draft`. 대상 내용 해시가 현재 버전과 같으면 FR-124의 변경 없음 처리(`changed: false`).
  - 승인본으로 되돌린 뒤 제출·승인하면 해시가 같아 stale 전파가 없다(02 3.3). 화면에서 승인본 행에 "승인본으로 되돌리기(하위 문서 영향 없음)" 문구를 표시한다.

**수용 기준**
- AC-126-1: v5(current)에서 v2로 되돌리기 → v6 생성(`revertedFromVersionId = v2`, `content` = v2 내용), 상태 `draft`.
- AC-126-2: 다른 문서의 버전 ID로 요청 → 404 `DOCUMENT_VERSION_NOT_FOUND`.

### FR-127 검토 요청(제출)
- **우선순위**: MVP / **관련 전이**: TD-06
- **설명**: `draft` 문서의 "검토 요청" 버튼 → `POST …/documents/{docType}/submit`. 가드 `G-NOJOB` → `G-NONEMPTY` → `G-DEPS` → `G-NOT-BLOCKED-HASH`. 성공 시 `basis` = 직접 의존 문서의 현재 승인 버전, `check_entry = draft`, 상태 `copyright_check`, 저작권 검사 작업 등록, `202 { jobId }`.
- 버튼은 `draft`이면서 현재 버전이 있을 때만 보인다. AI 생성 직후(TD-02)는 자동으로 검사에 들어가므로 이 버튼이 필요 없다.
- 실패 문구: `CONTENT_EMPTY` = "내용이 비어 있어 검토를 요청할 수 없습니다." / `BLOCKED_CONTENT_UNCHANGED` = "저작권 차단을 받은 내용과 같습니다. 걸린 부분을 수정하세요."

**수용 기준**
- AC-127-1: 버전 없는 `draft` 제출 → 422 `CONTENT_EMPTY`.
- AC-127-2: `blocked` 버전과 같은 내용을 편집 저장해 `draft`로 만든 뒤 제출 → 422 `BLOCKED_CONTENT_UNCHANGED`.
- AC-127-3: 정상 제출 → 202, 상태 `copyright_check`, `basis`가 현재 승인 버전 맵으로 갱신.

### FR-128 저작권 검사 결과 반영
- **우선순위**: MVP / **관련 전이**: TD-08, TD-09, TD-10
- **설명**: 검사 항목·판정·보고서 내용은 Step 7(FR-4xx)이 정한다. 이 FR은 문서 쪽 반영만 정한다.
  - `pass`/`warn` → `in_review`(TD-08). `block` → `blocked`(TD-09), 차단 해시 등록. 검사 실패·취소 → `check_entry`(`draft`/`stale`)로 복귀(TD-10), 보고서 없음, 화면 토스트 "저작권 검사에 실패했습니다. 다시 검토 요청하세요."
  - 보고서의 대상 버전이 현재 버전과 다르면 결과는 저장만 하고 전이하지 않는다(TD-08 가드).
  - 에디터 "저작권 검토" 영역: 파생 판정 배지(`not_checked`/`checking`/`pass`/`warn`/`block`), 항목별 판정 6종, 걸린 구간을 본문 미리보기에서 강조, "보고서 전체 보기" 링크. `blocked`이면 상단에 "저작권 차단 — 걸린 부분을 수정하거나 AI로 다시 생성한 뒤 재검사하세요" 배너.

**수용 기준**
- AC-128-1: 최종 판정 `warn` → 문서 `in_review`, 승인 버튼 활성(사유 모달 필요).
- AC-128-2: 최종 판정 `block` → 문서 `blocked`, 승인 버튼 비활성, 이유 "저작권 차단 — 수정 후 재검사가 필요합니다".
- AC-128-3: 검사 작업 실패, `check_entry = draft` → 문서 `draft`, `copyright_reports` 행 증가 없음.

---

## 6. 승인·수정 요청

### FR-130 문서 승인
- **우선순위**: MVP / **관련 전이**: TD-11(+ TD-13 전파, TE-18 회차 리셋)
- **설명**:
  - 버튼 활성 조건·비활성 이유 문구는 02 6.3 "문서 승인" 행을 그대로 따른다.
  - **승인 영향 미리보기**: 문서 조회 응답에 `approvalImpact = { propagates: boolean, staleDocuments: [type…], resetEpisode: number | null }`를 포함한다. `propagates`는 "현재 버전 해시 ≠ `approved_content_hash` ∧ `approved_content_hash ≠ null`"이다. `propagates = true`이고 `staleDocuments`나 `resetEpisode`가 있으면 승인 클릭 시 확인 모달("승인하면 ③④⑤⑥이 재검토 필요 상태가 되고, 진행 중인 12화가 비트 초안으로 돌아갑니다.")을 띄운다.
  - **판정별 흐름**(02 6.3): `pass` → 선택 사유 입력란(0~2,000자)과 함께 바로 요청. `warn` → 사유 입력 모달(경고 항목·근거 요약, 카운터 "n/2,000", trim 후 10자 미만이면 확인 버튼 비활성).
  - 요청: `POST …/documents/{docType}/approve` `{ reason?: string }`. 가드: `G-NOJOB` → `G-NO-EPISODE-JOB` → `G-REPORT` → `G-REASON` → `G-DEPS` → `G-BASIS`.
  - 성공 처리(한 트랜잭션): `Approval`(target=`document`, decision=`approve`, approver=소유자, reason, `copyright_report_id` = 최신 보고서, 승인한 `versionId`), `approved_version_id`·`approved_content_hash` 갱신, `stale_reason`·`stale_source = null`, 조건 충족 시 FR-140 stale 전파와 TE-18, ②③이면 FR-160 설정 사전 갱신.
  - 응답: `200 { document, staleDocuments: [type…], resetEpisodes: [number…], writingGate }`. 화면은 `staleDocuments`가 있으면 토스트 "③④⑤⑥이 재검토 필요 상태가 되었습니다"를 띄운다.

**수용 기준**
- AC-130-1: 판정 `warn`, `reason = "확인함"`(3자) → 422 `WARN_REASON_REQUIRED`, `Approval` 미생성.
- AC-130-2: 판정 `warn`, 사유 10자 이상 → 200, `Approval.reason` 저장, `copyright_report_id` = 최신 보고서 ID.
- AC-130-3: 회차 3화가 `generating` → 409 `EPISODE_JOB_RUNNING`.
- AC-130-4: `blocked` 상태에서 승인 요청 → 422 `COPYRIGHT_BLOCKED`.
- AC-130-5: 6종 중 마지막 문서 승인 → 응답 `writingGate.open = true`.
- AC-130-6: 현재 버전을 대상으로 한 보고서가 없음(`in_review`가 될 수 없지만 방어) → 422 `COPYRIGHT_REPORT_MISSING`.

### FR-131 수정 요청
- **우선순위**: MVP / **관련 전이**: TD-12
- **설명**: `in_review` 문서의 "수정 요청" 버튼 → 사유 입력 모달(선택, 0~2,000자, 예시 문구 "예: 주인공의 결핍을 더 구체적으로") → `POST …/request-changes` `{ reason? }`. 가드 `G-NOJOB` → 사유 ≤ 2,000자. 처리: `Approval`(decision=`request_changes`, reason, `copyright_report_id` = 현재 버전 대상 최신 보고서) 생성, 상태 `draft`.
- 이후 화면은 "AI 수정 요청"(사유가 입력창에 미리 채워짐, FR-122), "AI로 다시 생성", "직접 편집" 세 버튼을 강조한다.

**수용 기준**
- AC-131-1: `in_review`에서 사유 없이 요청 → 200, 상태 `draft`, `Approval.decision = request_changes`, `reason = null`.
- AC-131-2: `approved`에서 요청 → 409 `DOCUMENT_INVALID_TRANSITION`.
- AC-131-3: 사유 2,001자 → 400 `VALIDATION_ERROR`.

### FR-132 승인 이력 조회
- **우선순위**: MVP
- **설명**: 에디터 "승인 이력" 탭에 이 문서의 `Approval`을 최신순으로 보여 준다. 행 항목: 시각, 결정("승인"/"수정 요청"), 대상 버전 번호, 연결 보고서의 최종 판정 배지와 보고서 링크, 사유(없으면 "—"). 수정·삭제 UI는 없다(02 6.4). 프로젝트 전체 이력·내보내기는 Step 7 검토 기록 화면.

**수용 기준**
- AC-132-1: 수정 요청 1회 → 승인 1회 후 탭 → 2행, 첫 행 "승인".

---

## 7. stale 처리

### FR-140 stale 전파
- **우선순위**: MVP / **관련 전이**: TD-11 → TD-13, TE-18
- **설명**: 02 3.2를 그대로 구현한다.
  - 문서 X 승인 시 새 승인 해시 ≠ 직전 `approved_content_hash`이고 직전 값이 null이 아니면, X의 **전이적 하위 문서** 중 `approved`인 문서를 `stale`(`stale_reason = upstream_changed`, `stale_source` = X type)로, 이미 `stale`인 문서는 `stale_source`만 X로 갱신한다.
  - 비승인 하위 문서는 상태를 바꾸지 않는다(D-34).
  - 같은 트랜잭션에서 진행 중 회차를 TE-18로 `beats_draft`로 되돌린다(D-40).
  - 전이적 하위 집합은 `dependencies.ts`의 직접 의존 맵에서 계산한다(02 3.1).

**수용 기준**
- AC-140-1: 6종 `approved`, ② 편집 → 제출 → `pass` → 승인 → ③④⑤⑥ `stale`(`stale_source = worldbuilding`), ① `approved`.
- AC-140-2: ①을 승인본으로 되돌린 뒤 재승인 → 하위 문서 상태 불변.
- AC-140-3: ② 재승인 시 ⑤가 이미 `stale`(`stale_source = arc_structure`) → ⑤ `stale_source = worldbuilding`.
- AC-140-4: ④ 새 내용 승인 시 12화 `in_review` → 12화 `beats_draft`, 응답 `resetEpisodes = [12]`.
- AC-140-5: ② 새 내용 승인 시 ③이 `in_review` → ③ `in_review` 유지, 이후 ③ 승인 시 422 `DOCUMENT_BASIS_OUTDATED`.

### FR-141 stale 표시
- **우선순위**: MVP / **관련 전이**: TD-13, TD-14, TD-15
- **설명**: `stale` 문서의 보드 카드·에디터 상단에 사유별 고정 문구를 표시한다.

| `stale_reason` | 문구(예) | 추가 링크 |
|---|---|---|
| `upstream_changed` | "②(세계관 설정)이 새 내용으로 승인되어 이 문서를 다시 확인해야 합니다." | "무엇이 바뀌었나": `stale_source` 문서의 (이 문서 `basis`에 기록된 버전) ↔ (현재 승인 버전) diff |
| `project_settings_changed` | "프로젝트 설정(장르 템플릿·키워드·금지 요소·기획 메모)이 바뀌어 다시 확인해야 합니다." | "설정 보기": 프로젝트 설정 패널 |
| `plan_revision` | "총 회차가 100화 → 120화로 조정되었습니다. 남은 구간을 다시 작성한 새 버전이 필요합니다(내용 유지 재확인 불가)." | "조정 내역": 해당 `PlanRevision` 상세 |

- `stale` 문서의 본문은 마지막 승인본이며(02 2.1), 에디터는 "승인본(v4)을 보고 있습니다" 표시를 한다.

**수용 기준**
- AC-141-1: ③ `stale`(`upstream_changed`, source=②) → 문구에 "②(세계관 설정)" 포함, diff 링크가 ② basis 버전과 현재 승인 버전을 가리킨다.
- AC-141-2: ④ `stale`(`plan_revision`) → "내용 유지하고 재확인" 버튼이 보이지 않는다.

### FR-142 stale 해소
- **우선순위**: MVP / **관련 전이**: TD-07, TD-01→TD-02, TD-05→TD-06
- **설명**: 02 3.4의 세 경로를 버튼으로 제공한다.

| 버튼 | 경로 | 조건 |
|---|---|---|
| "내용 유지하고 재확인" | `POST …/reconfirm` → TD-07 → 검사 → TD-08 → 승인(FR-130) | `stale_reason ≠ plan_revision`(위반 시 422 `RECONFIRM_NOT_ALLOWED`), `G-NOJOB`, `G-DEPS`. 저작권 재검사를 반드시 거친다 |
| "AI로 다시 생성" / "AI 수정 요청" | FR-121 / FR-122 | `G-DEPS` |
| "직접 편집" | FR-124 → FR-127 | 제출 시 `G-DEPS` |

- **해소 순서 안내**: 보드는 `stale`·비승인 문서 중 직접 의존 문서가 모두 `approved`인 문서에만 "지금 처리할 수 있음" 표시를 하고, 나머지에는 "④ 해소 후 처리할 수 있습니다"처럼 선행 문서를 표시한다. 권장 순서는 의존 그래프의 위상 순서 ①→②→③→④→⑤, ⑥(③ 뒤)이다.
- 재확인 경로로 승인하면 해시가 같아 추가 전파가 없다(02 3.2).

**수용 기준**
- AC-142-1: ③ `stale`(`upstream_changed`), ①② `approved` → 재확인 202, ③ `copyright_check`, `check_entry = stale`, 검사 `pass` 후 승인 → `approved`, 하위 추가 전파 없음.
- AC-142-2: ⑤ `stale`, ④ `stale` → ⑤ 재확인 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`, 보드에 "④ 해소 후 처리할 수 있습니다".
- AC-142-3: ④ `stale`(`plan_revision`) 재확인 → 422 `RECONFIRM_NOT_ALLOWED`.

### FR-143 회차 조정에 따른 stale 반영
- **우선순위**: MVP / **관련 전이**: TD-15
- **설명**: 회차 조정의 요청·승인 흐름은 Step 6(FR-3xx)이 정한다. 이 FR은 문서 쪽 결과만 정한다.
  - 조정 승인(TP-03) 시 ④⑤가 `stale`(`plan_revision`, `stale_source` = PlanRevision ID)이 되고 집필 게이트가 닫힌다. 이미 `stale`이어도 사유를 덮어쓴다.
  - ④⑤는 새 버전(AI 재생성·AI 수정·직접 편집)으로만 해소한다(D-35). ④ AI 재생성 요청 payload에 PlanRevision ID와 남은 구간 범위를 넣으며, 확정 구간 유지 규칙은 Step 6·10이 정한다.
  - ⑤의 구조 검사(FR-115)는 새 `total_episodes` 기준으로 실행한다.

**수용 기준**
- AC-143-1: 조정 승인 → ④⑤ `stale_reason = plan_revision`, `writingGate.open = false`, ①②③⑥ 상태 불변.
- AC-143-2: ⑤ 이전 버전 회차 수 100, 새 총 회차 120인 상태에서 ⑤ 현재 버전을 그대로 제출 → 구조 경고 `range_invalid`("101~120화 누락").

---

## 8. 문서 보드·에디터·집필 게이트

### FR-150 문서 보드
- **우선순위**: MVP / **화면**: `/projects/{projectId}`(기획안 6장 2)
- **설명**:
  - **레이아웃**: 의존 그래프 순서로 6개 카드를 배치한다(1행 ①②③, 2행 ④⑤⑥, ⑤는 ④ 오른쪽, ⑥은 ③ 아래). 카드 사이에 의존 화살표를 그린다.
  - **카드 표시 항목**: 번호·이름, 상태 배지, 현재 버전 번호와 승인본 번호("v5 · 승인본 v4"), 파생 저작권 판정 배지, 구조 경고 수, 활성 작업 표시(FR-123), `stale` 사유 한 줄(FR-141), 마지막 수정 시각, 다음 행동 버튼.
  - **상태 배지 문구·색**: `draft` "초안"(회색) / `copyright_check` "저작권 검토 중"(파랑) / `in_review` "검토 대기"(노랑) / `approved` "승인됨"(초록) / `blocked` "차단됨"(빨강) / `stale` "재검토 필요"(주황). 색만으로 구분하지 않도록 배지마다 아이콘을 함께 표시한다.
  - **다음 행동 버튼**(첫 번째로 맞는 조건 1개):

| 조건 | 버튼 |
|---|---|
| 활성 작업 있음 | "진행 중…"(비활성) + "취소" |
| 직접 의존 문서 중 미승인이 있고 버전 없음 | "<미승인 문서 번호> 승인 후 가능"(비활성, 예: "② 승인 후 가능") |
| `draft`, 버전 없음 | "AI 생성" |
| `draft`, 버전 있음 | "검토 요청" |
| `in_review` | "검토·승인" (에디터 열기) |
| `blocked` | "수정하기" (에디터 열기) |
| `stale` | "재검토" (에디터 열기) |
| `approved` | "열기" |

  - **상단 요약 영역**: 프로젝트 제목·장르, "승인 n/6" 진행 막대, 집필 게이트 배너(FR-151), 입력 필터 경고 배너(FR-103, 경고가 있을 때만), 진행 중 회차 조정 배너(`generating`/`proposed`가 있으면 "총 회차 조정안 검토 대기" + 링크).
  - **실시간 갱신**: SSE `entity.updated`·`job.*` 수신 시 해당 프로젝트 조회를 다시 읽어 2초 이내 카드에 반영한다.

**수용 기준**
- AC-150-1: ① `approved`, ②③ `draft`(버전 없음) → ② 버튼 "AI 생성", ③ 버튼 "② 승인 후 가능"(비활성).
- AC-150-2: 다른 탭에서 ① 승인 → 열려 있는 보드의 ① 배지가 2초 이내 "승인됨"으로 바뀐다.
- AC-150-3: 문서 6종 각 상태의 배지 문구가 위 표와 일치한다.

### FR-151 집필 게이트 판정·표시
- **우선순위**: MVP / **관련**: 02 4장(파생 값, `isWritingGateOpen`)
- **설명**:
  - 판정: 6종 모두 `status = approved`이면 열림, 아니면 닫힘. 저장하지 않고 조회 시마다 계산한다.
  - API 표현: `writingGate = { open: boolean, blockingDocuments: [{ type, status, staleReason? }] }`. 프로젝트 조회(FR-105)·문서 승인 응답(FR-130)·회차 관련 응답(Step 9)에 포함한다. 회차 행위가 게이트로 거절될 때의 422 `WRITING_GATE_CLOSED`의 `details.documents`도 같은 배열이다.
  - 보드 배너 3종:
    - 열림: "집필 게이트 열림 — 회차를 작성할 수 있습니다" + "회차 목록으로" 버튼.
    - 닫힘(확정 회차 0이고 진행 중 회차 없음): "기획 문서 6종을 모두 승인하면 회차 작성을 시작할 수 있습니다 (남은 문서: ④ 검토 대기, ⑤ 초안, ⑥ 초안)".
    - 닫힘(확정 회차 ≥ 1 또는 진행 중 회차 있음): "집필 일시 정지 — ②가 수정 중입니다. ②를 다시 승인하면 이어서 작성할 수 있습니다." 미승인 문서가 여러 개면 위상 순서로 처음 것을 문구에 쓰고 나머지는 "외 n개".
  - 회차 목록 화면은 게이트가 닫혀도 조회는 가능하다(02 4.2).

**수용 기준**
- AC-151-1: 5종 `approved`, ⑥ `in_review` → `open = false`, `blockingDocuments = [{ type: "style_guide", status: "in_review" }]`.
- AC-151-2: 6종 `approved` 후 ② 편집 → `open = false`, 확정 회차가 1개 이상이면 배너 "집필 일시 정지".
- AC-151-3: 6종 `approved` → `open = true`.

### FR-152 문서 에디터 화면
- **우선순위**: MVP / **화면**: `/projects/{projectId}/documents/{docType}`(기획안 6장 3)
- **설명**:
  - **구성**: 상단 바(문서 이름, 상태 배지, 버전 표시, 파생 판정 배지, 주요 버튼) / 가운데 본문(편집·미리보기 탭, 왼쪽에 H2 섹션 목차와 섹션별 구조 경고 아이콘) / 오른쪽 패널 탭 4개: "AI 수정 요청"(FR-122), "저작권 검토"(FR-128), "버전"(FR-126), "승인 이력"(FR-132).
  - **상태별 버튼**:

| 상태 | 활성 버튼 |
|---|---|
| `draft` | 저장, AI 생성(재생성), AI 수정 요청(버전 있을 때), 검토 요청(버전 있을 때) |
| `copyright_check` | 검사 취소(편집 영역 읽기 전용) |
| `in_review` | 승인(02 6.3 조건), 수정 요청, 저장(→`draft`), AI 생성·AI 수정 요청 |
| `approved` | 저장(→`draft`), AI 생성·AI 수정 요청 |
| `blocked` | 저장(→`draft`), AI 생성·AI 수정 요청. 승인 버튼은 비활성으로 표시하고 이유 "저작권 차단" |
| `stale` | 내용 유지하고 재확인(사유가 `plan_revision`이 아닐 때), 저장(→`draft`), AI 생성·AI 수정 요청 |

  - 활성 작업이 있으면 위 버튼이 모두 비활성이고 "취소"만 활성이다. 의존 문서 미승인 시 AI 생성·AI 수정 요청·검토 요청·재확인·승인이 비활성이며 FR-120 문구를 툴팁으로 표시한다.
  - 문서 이동: 상단에 ①~⑥ 탭을 두어 저장하지 않은 변경이 없을 때 바로 이동한다(있으면 확인 모달).
  - 의존 문서 참조: "근거 문서" 드롭다운에서 직접 의존 문서의 승인본을 읽기 전용 분할 화면으로 열 수 있다.

**수용 기준**
- AC-152-1: `blocked` 문서 → 승인 버튼 `disabled`, 툴팁 "저작권 차단 — 수정 후 재검사가 필요합니다".
- AC-152-2: `copyright_check` 문서 → 편집 영역 읽기 전용, "검사 취소"만 활성.
- AC-152-3: `stale`(`plan_revision`) → "내용 유지하고 재확인" 버튼 없음.

---

## 9. 설정 사전 데이터

### FR-160 설정 사전 데이터 추출
- **우선순위**: MVP / **관련 전이**: TD-11 부수효과(②③)
- **설명**: 설정 사전(기획안 6장 6)의 인물·용어 항목을 LLM 없이 **승인본 Markdown을 결정적으로 파싱**해 만든다(D-52).
  - **추출 시점**: ② 또는 ③이 승인(TD-11)될 때 같은 트랜잭션에서, 그 문서를 출처로 하는 기존 사전 항목을 모두 지우고 새 승인본에서 다시 만든다. 다른 시점(편집·생성·stale)에는 바꾸지 않는다. 따라서 사전은 **항상 각 문서의 `approved_version_id` 기준**이다.
  - **추출 규칙**:

| 출처 | 대상 | 항목 생성 규칙 |
|---|---|---|
| ② `## 고유명사 사전` 표 | 데이터 행마다 1개 | `name` = 용어, `kind` = 분류 매핑(`인물`→`person`, `지명`→`place`, `조직`→`organization`, `능력`→`ability`, `물품`→`item`, `사건`→`event`, `기타`→`other`, 그 밖의 값 → `other`), `description` = 설명, `aliases` = 별칭 열을 쉼표로 나눠 trim한 배열 |
| ③ `## 주연` H3 | 인물마다 1개 | `name` = H3 텍스트, `kind = person`, `role = main`, `description` = "성격" 필드, `attributes` = 필드 8개(필드명→값) |
| ③ `## 조연` H3 | 인물마다 1개 | `role = supporting`, 나머지는 주연과 같음(필드 6개) |

  - **항목 필드(가칭)**: `id`, `projectId`, `name`, `normalizedName`(NFC·소문자·공백 제거), `kind`, `role`(인물만), `aliases[]`, `description`(최대 2,000자, 초과분 잘라 "…" 표시), `attributes`(JSON), `sourceDocumentType`, `sourceVersionId`, `sourceSection`.
  - **파싱 실패**: 형식이 맞지 않는 행·항목은 건너뛰고 승인은 정상 진행한다. 건너뛴 내용은 그 버전의 구조 경고(`format_invalid`)로 이미 표시된다(FR-110).
  - **중복**: ②와 ③에 같은 `normalizedName`이 있으면 둘 다 보존한다(검색 결과에서 ③ 항목을 먼저 보여 준다).
  - **다른 기능의 사용**: 저작권 고유명사 충돌 검사(Step 7)는 이 항목과 ① 제목 후보를 입력으로 쓰고, 본문 생성 맥락의 설정 발췌(Step 10)는 이 항목으로 회차 비트에 등장하는 인물·용어를 찾는다.

**수용 기준**
- AC-160-1: ② 승인본 고유명사 표 7행(분류 `지명` 3, `조직` 2, `능력` 2) → 사전 항목 7개, `kind`별 3·2·2.
- AC-160-2: ② 편집 후 `draft` 상태 → 사전 항목은 이전 승인본 기준 그대로.
- AC-160-3: ③ 재승인(주연 2→3명) → ③ 출처 항목이 새 승인본 기준으로 교체, ② 출처 항목 불변.
- AC-160-4: 분류가 `종족`인 행 → `kind = other`로 생성.

### FR-161 설정 사전 검색
- **우선순위**: MVP / **화면**: `/projects/{projectId}/story-state`의 "설정 사전" 탭
- **설명**:
  - 검색어: trim 후 1~50자. NFC·소문자·공백 제거로 정규화해 `normalizedName`·별칭과 비교하고, 설명은 부분 일치로 비교한다.
  - 필터: `kind`(전체·인물·지명·조직·능력·물품·사건·기타), 인물은 역할(주연·조연·기타).
  - 정렬: ① 이름·별칭 정확 일치 → ② 접두 일치 → ③ 부분 일치 → ④ 설명만 일치. 같은 순위 안에서는 ③ 출처 우선, 그다음 이름 가나다순. 최대 50건, 초과 시 "검색 결과가 50건을 넘습니다. 검색어를 좁히세요."
  - 빈 검색어: 필터 조건에 맞는 전체 항목을 이름 가나다순으로 페이지(50건)마다 보여 준다.
  - 결과 항목 표시: 이름, 분류 배지, 별칭, 설명, 출처("② 세계관 설정 v3 승인본" 링크 → 에디터에서 해당 섹션으로 이동). 출처 문서가 `stale`이면 "출처 문서 재검토 필요" 배지.
  - 인물의 회차별 상태(위치·부상·관계)와 떡밥 회수 현황은 Step 5가 같은 화면의 다른 탭으로 정의한다.

**수용 기준**
- AC-161-1: 항목 "천마신교"(별칭 "마교"), 검색어 "마교" → 1순위로 "천마신교".
- AC-161-2: 검색어 51자 → 400 `VALIDATION_ERROR`.
- AC-161-3: 이름 "이서준"(③)과 설명에 "이서준"이 들어간 ② 항목 → ③ 항목이 먼저.

---

## 10. 추적 표

### 10.1 문서 상태 전이 → FR 매핑 (02-state-machines 2.3)
| 전이 | 이벤트 | 담당 FR |
|---|---|---|
| TD-00 | `project_created` | FR-103 |
| TD-01 | `generate_requested` | FR-121(generate), FR-122(revise), FR-120(`G-DEPS`), FR-142(stale 해소 경로) |
| TD-02 | `generation_succeeded`(근거 최신) | FR-121, FR-122, FR-125 |
| TD-03 | `generation_succeeded`(근거 변경·차단 해시 동일) | FR-121, FR-122, FR-125 |
| TD-04 | `generation_failed` | FR-121, FR-123 |
| TD-05 | `human_edit_saved` / `reverted` | FR-124, FR-126, FR-125, FR-142 |
| TD-06 | `submit` | FR-127, FR-120 |
| TD-07 | `reconfirm` | FR-142 |
| TD-08 | `check_completed`(pass/warn) | FR-128 |
| TD-09 | `check_completed`(block) | FR-128 |
| TD-10 | `check_failed` | FR-128, FR-123(취소) |
| TD-11 | `approve` | FR-130, FR-140, FR-160 |
| TD-12 | `request_changes` | FR-131 |
| TD-13 | `upstream_approved_changed` | FR-140, FR-141 |
| TD-14 | `project_settings_changed` | FR-106, FR-141 |
| TD-15 | `plan_revision_approved` | FR-143, FR-141 |

이 문서가 일으키는 회차 전이: TE-00(FR-103, FR-107), TE-18(FR-130·FR-140), TE-20 부수효과 준용(FR-107).

### 10.2 spec-plan Step 4 "포함할 내용" → 위치
| 포함할 내용 | 위치 |
|---|---|
| FR-1xx 목록(ID·제목·설명·우선순위·관련 전이·수용 기준 요약) | 2장 |
| 생성 마법사 입력과 검증 규칙 | FR-101, FR-102 |
| 프로젝트 목록·조회·삭제(보관) | FR-104, FR-105, FR-108 |
| 문서 6종별 필수 항목 | FR-110~FR-116 |
| 문서 생성 순서와 선행 문서 승인 요구 조건 | FR-120 |
| AI 생성, AI 수정 요청, 직접 편집, 재생성, 버전 저장 | FR-121~FR-126 |
| 문서 승인/수정 요청 흐름과 Approval 기록 | FR-127, FR-128, FR-130~FR-132 |
| stale 표시·해소, 문서 보드 표시 | FR-140~FR-143, FR-150 |
| 집필 게이트 개방 조건 | FR-151 |
| 설정 사전 데이터 추출 | FR-160, FR-161 |

### 10.3 기획안 화면 → FR
| 기획안 6장 화면 | FR |
|---|---|
| 1 생성 마법사 | FR-101, FR-102, FR-103 |
| 2 문서 보드 | FR-150, FR-151 |
| 3 문서 에디터(AI 수정 요청 채팅·버전 비교) | FR-152, FR-122, FR-126 |
| 6 설정 사전(인물·용어 검색 부분) | FR-160, FR-161 |

---

## 11. 이 문서에서 새로 정의한 에러 코드
`02-state-machines` 9.2 목록에 더해 Step 9가 엔드포인트에 매핑한다.

| 코드 | HTTP | 클래스 | 발생 FR |
|---|---|---|---|
| `PROJECT_NOT_FOUND` | 404 | `NotFoundError` | FR-105 외 프로젝트 하위 전체(`01-architecture` 7.3에 이미 예시) |
| `DOCUMENT_NOT_FOUND` | 404 | `NotFoundError` | `docType`이 6종 코드값이 아닐 때 |
| `DOCUMENT_VERSION_NOT_FOUND` | 404 | `NotFoundError` | FR-126(다른 문서의 버전 ID 포함) |
| `PROJECT_ARCHIVED` | 409 | `ConflictError` | FR-108, 1.3-2 |
| `PROJECT_HAS_ACTIVE_JOBS` | 409 | `ConflictError` | FR-108 |
| `TOTAL_EPISODES_CHANGE_NOT_ALLOWED` | 422 | `GateError` | FR-107 |

---

## 12. 후속 문서 인계 사항
| 대상 Step | 인계 내용 |
|---|---|
| Step 5 (회차) | 분량 허용 범위 계산식(FR-102), ⑤ 회차 항목 형식과 누락 시 비트 생성 동작(FR-115), ⑥ 시점·대사 비율 값(FR-116), 설정 사전의 인물 상태 탭(FR-161) |
| Step 6 (회차 조정·버전) | 버전 diff 표시 규칙(FR-122·126·141이 참조), ④ 남은 구간 재생성 시 확정 구간 유지(FR-143), 총 회차 사전 변경과의 경계(FR-107) |
| Step 7 (저작권) | 프로젝트 입력·생성 지시문의 입력 필터 경고 UX(FR-103·106·121), 고유명사 충돌 검사 입력 = 설정 사전 + ① 제목 후보(FR-160), 유사도 기준값 설정 화면(FR-102) |
| Step 8 (데이터 모델) | `projects`(`settings_rev`, `archived_at`, `idea_memo`, `chars_per_episode_min/max`, `length_tolerance`), `document_versions`(FR-125 필드), 설정 사전 항목 테이블(FR-160), `Approval.version_id` |
| Step 9 (API) | 이 문서의 가칭 엔드포인트, `approvalImpact`·`writingGate` 응답 형식, 11장 에러 코드 |
| Step 10·11 | 문서 생성 맥락(D-55), AI 출력 구조 검사 실패 = 출력 스키마 오류(FR-110), ⑤ 아크 단위 분할 생성(FR-115), 장르 템플릿별 섹션 지침(FR-110-6) |
| Step 14 | 두 탭 동시 편집 충돌 처리(00-overview 2.2), 이 문서의 AC를 Given-When-Then으로 확장 |

---

## 13. 자기 검증 결과

| 검증 기준(spec-plan Step 4) | 결과 | 근거 |
|---|---|---|
| 모든 FR이 고유 ID, 우선순위(MVP/2단계), 검증 가능한 수용 기준을 가진다 | 충족 | 2장 표의 FR 36개(FR-101~108, 110~116, 120~128, 130~132, 140~143, 150~152, 160~161) 모두 고유 ID·우선순위 MVP. 각 FR 본문에 `AC-` 수용 기준이 있고, FR-111~116은 공통 수용 기준(AC-111-1~AC-116-1, AC-114-2, AC-115-2)으로 문서별 위반 예와 기대 경고 코드를 명시 |
| 문서 6종 각각에 대해 필수 섹션 목록이 정의되어 있다 | 충족 | FR-111(①, 필수 7)·FR-112(②, 필수 4)·FR-113(③, 필수 4)·FR-114(④, 필수 5)·FR-115(⑤, 필수 1·회차별 필드 4)·FR-116(⑥, 필수 5). 각 섹션에 H2 제목·내용 기준·검사 규칙(수치) 명시. 00-overview 7.2 "주요 내용" 열 항목 전부 포함 |
| 프로젝트 생성 입력 필드 전부에 타입·기본값·허용 범위가 명시되어 있다 | 충족 | FR-102 표: `title`, `genreTemplate`, `keywords`, `totalEpisodes`, `charsPerEpisode.min/max`, `lengthTolerance`, `forbiddenElements`, `ideaMemo` 9개 필드 모두 타입·필수 여부·기본값·허용 범위·오류 문구 |
| Step 3의 문서 상태 전이가 각각 최소 하나의 FR에 매핑된다 | 충족 | 10.1 표: TD-00~TD-15 16개 전이 모두 1개 이상 FR에 매핑 |
| 의존 문서와 모순 없음 | 충족 | 상태 코드값 6종·전이 ID·가드 순서·에러 코드·`warn` 사유 10~2,000자·stale 전파 조건(해시 변경 + 직전 승인 존재)·재확인 금지(`plan_revision`)·게이트 조건을 02와 동일하게 사용. 구조 검사는 경고로만 두어 02에 없는 가드를 추가하지 않음(FR-110-4). 00-overview A-6("총 회차 1 이상, 분량 하한 1자 이상")과 FR-102 범위(1~500, 1,000~20,000)가 양립. 1회 분량 기본 5,000~6,000자·허용 오차 ±10%·허용 범위 4,500~6,600자(D-15, D-21) 일치. 총 회차 사전 변경(FR-107)은 회차가 모두 `pending`인 조건에서만 TE-00·TE-20의 부수효과를 준용하며, 그 외 총 회차 변경은 TP-00으로만 가능해 02 7장과 충돌하지 않음 |
