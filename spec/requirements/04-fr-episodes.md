# 04. 기능 요구사항 — 회차 생성 루프 (FR-2xx)

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 회차 생성 루프(비트 → 본문 → 자동 검사 → 사람 검토 → 확정 → 요약·상태 기록 갱신)의 기능 요구사항을 FR-2xx로 정의한다. 회차 목록·회차 에디터·상태 기록 뷰어 화면 요구사항, 본문 생성 맥락 구성 규칙, 분량·일관성 검사, 확정 시 갱신 데이터(`EpisodeSummary`, `state_delta`, `StoryState`)를 포함한다.
> **의존 문서**: `spec/00-overview.md`(용어·코드값·KPI), `spec/02-state-machines.md`(회차 상태·전이 ID·가드·에러 코드), `spec/requirements/03-fr-project-documents.md`(공통 규칙·문서 형식·분량 계산식·설정 사전). 이 문서는 상태 전이 규칙을 새로 만들지 않고 **어떤 사용자 기능이 어떤 회차 전이(TE-nn)를 일으키는지**와 그 입력·출력·화면을 정한다. 전이 규칙과 이 문서가 다르면 `02-state-machines`가 우선한다.
> **결정 기록**: `decisions.md` D-59~D-71(이 문서에서 정한 기본값).
> **표기**: 03 문서 머리말 표기를 그대로 쓴다. ①~⑥은 기획 문서 6종, TE-nn은 회차 전이(02 5.2), TD-nn은 문서 전이(02 2.3), `G-*`는 가드(02 1.4). "n화"는 현재 대상 회차 번호다. 엔드포인트 경로는 가칭이며 Step 9가 확정한다. "n자"는 별도 표기가 없으면 03 1.3-5 정의(유니코드 코드포인트, 줄바꿈 포함)이고, 분량은 `char_count`(00-overview 7.3, 줄바꿈 제외)로 잰다.

---

## 1. 공통 규칙

### 1.1 우선순위·수용 기준 표기
- 우선순위 값(MVP/2단계)과 수용 기준 번호(`AC-<FR 번호>-<순번>`, "조건 → 행위 → 기대 결과")는 03 1.1·1.2와 같다.

### 1.2 공통 처리 규칙
1. 03 1.3의 공통 처리 규칙 1~6을 그대로 적용한다(트랜잭션 1개·`projects` 행 `FOR UPDATE`, 보관 프로젝트 409 `PROJECT_ARCHIVED`, LLM 요청은 `202 { jobId }`, 400 `VALIDATION_ERROR`의 `details.fields`, NFC 정규화, 버튼 활성은 편의 기능).
2. 회차 대상 요청의 가드 평가 순서(02 1.3): ① 프로젝트·회차 존재·소유자 → 404 `PROJECT_NOT_FOUND`/`EPISODE_NOT_FOUND` ② 보관 프로젝트 → 409 `PROJECT_ARCHIVED` ③ `G-NOJOB` → 409 `JOB_ALREADY_RUNNING` ④ 현재 상태에서 허용되는 이벤트인지 → 409 `EPISODE_INVALID_TRANSITION`(`blocked`에서 확정 요청이면 422 `COPYRIGHT_BLOCKED`) ⑤ 전이 표에 적힌 가드 순서.
3. URL의 회차 식별자는 `episodeNumber`(1부터)다(`01-architecture` 7.1). 같은 번호의 `discarded` 행과 활성 행이 함께 있을 수 있으므로(02 TE-19) `episodeNumber`는 **`discarded`가 아닌 행**을 가리키고, 폐기 회차는 `?includeDiscarded=true&episodeId=` 조회로만 연다.
4. 회차 작업 종류(`jobs.type`): `beat_generation`, `episode_generation`(분량 재조정 포함), `consistency_check`, `copyright_check`, `episode_summary`, `state_extraction`. 큐 배정은 `01-architecture` 2.4(`generation`/`check`/`maintenance`), 모델은 D-16을 따른다. 분량 재조정은 별도 작업이 아니라 `episode_generation` 작업 안의 LLM 호출(`LlmTask = length_adjustment`)이다.
5. 회차 쪽 버전(비트 버전·본문 버전)은 문서 버전과 같이 append-only이며 UPDATE·DELETE 경로를 두지 않는다(`01-architecture` 7.7). 모든 버전은 `createdBy`(`ai`|`human`)와 원문을 저장한다(D-14).

---

## 2. FR 목록

| ID | 제목 | 설명(요약) | 우선순위 | 관련 상태 전이 | 수용 기준 요약 |
|---|---|---|---|---|---|
| FR-201 | 회차 목록 화면 | 회차별 상태·분량·검사 결과·다음 행동과 진행 요약 | MVP | 전 회차 전이(표시) | 50행 페이지, 진행 중 회차가 있는 페이지로 기본 이동 |
| FR-202 | 회차 조회 | 회차 상태·현재 비트·현재 본문·검사 결과·가능한 행동 조회 | MVP | — | `discarded` 행은 기본 조회에서 제외 |
| FR-203 | 순차 진행 규칙 | 진행 중 회차는 최대 1개, n−1화 확정·상태 기록 갱신 후 n화 진행 | MVP | TE-01·TE-07·TE-17의 `G-ORDER`, TE-01·TE-07의 `G-STATE-READY` | 위반 시 422 `EPISODE_ORDER_VIOLATION` / `STORY_STATE_NOT_READY` |
| FR-204 | 회차 에디터 화면 | 비트 패널·본문 편집·검사 결과·버전·맥락 보기 | MVP | 전 회차 전이(실행) | 상태별 버튼이 02 6.3과 일치 |
| FR-210 | 비트 형식 | 비트 3~6개, 비트별 목적·등장인물·사건 요약 등 필드와 길이 제한 | MVP | — | 필드 길이 초과 저장 400 |
| FR-211 | 비트 생성·재생성 | ⑤ n화 항목을 장면 3~6개로 분해하는 AI 작업 | MVP | TE-01, TE-02, TE-03 | 성공 시 `beats_draft`, 비트 버전 `created_by = ai` |
| FR-212 | 비트 편집 | 폼으로 비트 추가·삭제·순서 변경·수정 후 저장 | MVP | TE-05 | `beats_approved`에서 저장하면 `beats_draft` |
| FR-213 | 비트 승인 | `G-BEATS` 충족 시 비트 승인, `Approval(target=episode_beats)` | MVP | TE-06 | 비트 2개면 422 `BEATS_INVALID` |
| FR-220 | 본문 생성 시작 | 승인된 비트로 본문 생성 작업 등록 | MVP | TE-07 | `generating`, `pre_job_status = beats_approved` |
| FR-221 | 본문 생성 맥락 구성 | 맥락 항목 12종의 선택 규칙·최대 크기·축소 순서 | MVP | TE-07, TE-08(작업 내부) | 맥락 명세(`contextManifest`)가 버전에 저장 |
| FR-222 | 본문 버전·비트 구간 | 본문을 비트별 구간 배열로 저장, 버전 필드 | MVP | TE-09, TE-14 | 구간 수 = 비트 수 |
| FR-223 | 회차 작업 진행 표시·취소 | 단계별 진행 표시, 취소 시 복귀 | MVP | TE-03, TE-10, TE-13 | 본문 생성 취소 → `pre_job_status` |
| FR-230 | 자동 검사 실행·결과 반영 | 분량 측정·일관성 검사·저작권 검사를 묶어 실행하고 결과 반영 | MVP | TE-09, TE-11, TE-12, TE-13, TE-15 | `pass`/`warn` → `in_review`, `block` → `blocked`, 실패 → `editing` |
| FR-231 | 분량 검사 | `char_count`와 허용 범위 비교, 결과 형식 | MVP | TE-09, TE-11(기록) | 기본값에서 4,499자 → `below` |
| FR-232 | 분량 자동 재조정 | 허용 범위 밖이면 늘리기/줄이기 최대 2회 | MVP | TE-09(작업 내부) | 2회 후에도 밖이면 경고와 함께 `checking` 진행 |
| FR-233 | 일관성 검사 항목 | 11개 검사 항목, 판정 방법, 심각도 | MVP | TE-09, TE-15(실행) | 죽은 인물 대사 → `dead_character` 높음 |
| FR-234 | 일관성 검사 결과 형식·표시 | 결과·지적 항목 JSON 형식, 본문 강조 표시 | MVP | TE-11, TE-13 | 지적은 확정을 막지 않음 |
| FR-235 | 회차 저작권 검사 반영 | 회차 본문 저작권 검사 결과의 회차 쪽 반영 | MVP | TE-11, TE-12, TE-13 | `block` → 확정 버튼 비활성 |
| FR-240 | 본문 직접 편집 | 명시적 저장, 30,000자 이하, 변경 없음 처리 | MVP | TE-14 | `in_review` 편집 저장 → `editing` |
| FR-241 | 비트 단위 재생성 | 비트 k 구간만 다시 생성 | MVP | TE-08(mode=`beat`), TE-09, TE-10 | k 밖의 구간 내용 불변 |
| FR-242 | 전체 재생성 | 현재 비트로 본문 전체 재생성 | MVP | TE-08(mode=`full`), TE-09, TE-10 | 새 AI 버전, 자동 검사 재실행 |
| FR-243 | 비트 다시 열기 | 본문 단계에서 비트 수정으로 돌아감 | MVP | TE-16 | `beats_draft`, 본문 버전 보존 |
| FR-244 | 재검사 제출 | `editing` 본문을 자동 검사에 다시 제출 | MVP | TE-15 | 차단 내용 그대로면 422 `BLOCKED_CONTENT_UNCHANGED` |
| FR-245 | 본문 버전 목록·되돌리기 | 본문 버전 이력, 이전 버전 복제로 되돌리기 | MVP | TE-14(`source = revert`) | 되돌리기 후 `editing` |
| FR-250 | 회차 확정 | 확정 조건·경고 확인·`Approval`·잠금 | MVP | TE-17 | `locked`, `locked_at`, 요약 작업 등록 |
| FR-251 | 확정 취소 정책 | MVP는 잠금 해제 없음, 확정 회차 수정 요청 거절 | MVP | (없음, 종료 상태) | 확정 회차 편집 409 `EPISODE_INVALID_TRANSITION` |
| FR-252 | 회차 요약 생성 | 확정본으로 `EpisodeSummary`(요약·`state_delta`) 생성 | MVP | TE-17 후속 작업 | 필드 수준 정의 |
| FR-253 | 상태 기록 갱신 | `state_delta`를 적용해 `StoryState`(as_of = n) 생성 | MVP | TE-17 후속 작업 | `as_of_episode = n` 스냅샷 1행 |
| FR-254 | 요약·상태 기록 실패 처리·재실행 | 실패 시 n+1화 차단 표시, "요약 다시 실행" | MVP | — (02 5.4) | 재실행 성공 후 n+1화 비트 생성 가능 |
| FR-260 | 상태 기록 뷰어 — 인물 상태 | 회차 시점별 인물 위치·생존·부상·관계 | MVP | — | 시점 선택 시 해당 `as_of` 스냅샷 표시 |
| FR-261 | 떡밥 회수 현황 | ④ 떡밥 목록 × 실제 심기·회수 상태, 지연 표시 | MVP | — | 회수 예정 회차 확정 후 미회수 → `overdue_resolve` |
| FR-262 | 공개 정보 목록 | 공개된 사실과 아는 인물 | MVP | — | 공개 회차·대상 필터 |
| FR-270 | 근거 문서 변경에 따른 회차 리셋 표시 | TE-18 결과 안내 | MVP | TE-18 | `beats_draft` + "근거 문서 변경" 배너 |
| FR-271 | 회차 조정에 따른 회차 폐기·삭제 표시 | TE-19·TE-20 결과 반영 | MVP | TE-00, TE-19, TE-20 | 폐기 회차는 읽기 전용 |

---

## 3. 회차 목록·조회·순차 진행

### FR-201 회차 목록 화면
- **우선순위**: MVP / **화면**: `/projects/{projectId}/episodes`(기획안 6장 4)
- **설명**:
  - **상단 요약 영역**: "확정 n / 총 N화" 진행 막대, 누적 확정 분량 합계(`char_count` 합, 예: "확정 분량 213,400자"), 집필 게이트 배너(03 FR-151의 3종 문구 그대로), 상태 기록 배너(FR-254: "12화 요약·상태 기록 갱신 중…" / 실패 시 "12화 요약 생성에 실패했습니다. 13화를 시작하려면 다시 실행하세요" + "요약 다시 실행" 버튼), 진행 중 회차 조정 배너(03 FR-150과 같은 문구).
  - **표 열**(한 행 = 회차 1개):

| 열 | 내용 | 값 출처 |
|---|---|---|
| 번호 | "12화" | `Episode.number` |
| 제목 | ⑤ 승인본의 `### n화: 회차 제목`에서 파싱. 항목이 없으면 "(아웃라인 없음)" | ⑤ `approved_version_id` |
| 상태 | 상태 배지(아래 표) | `Episode.status` |
| 비트 | 현재 비트 수 "4개", 없으면 "—" | 현재 비트 버전 |
| 분량 | 현재 본문 `char_count`와 허용 범위 대비 상태 아이콘(범위 안 ✓ / 미달 ↓ / 초과 ↑). 예: "5,420자 ✓". 본문 없으면 "—" | FR-231 결과 |
| 일관성 | 현재 본문 기준 지적 수 "높음 1 · 중간 2", 지적 없음 "이상 없음", 검사 전 "—" | FR-234 결과 |
| 저작권 | 현재 본문 버전의 파생 판정 배지(`not_checked`/`checking`/`pass`/`warn`/`block`, 02 6.2) | 최신 보고서 |
| 작업 | 활성 작업 종류·경과 시간(FR-223) | `jobs` |
| 확정 | 확정 시각(KST, "2026-12-28 14:05"), 미확정 "—" | `locked_at` |
| 다음 행동 | 아래 "다음 행동" 표의 버튼 1개 | 파생 |

  - **상태 배지**: `pending` "대기"(회색) / `beats_draft` "비트 작성 중"(회색) / `beats_approved` "본문 생성 대기"(하늘) / `generating` "본문 생성 중"(파랑) / `checking` "자동 검사 중"(파랑) / `in_review` "검토 대기"(노랑) / `editing` "재검사 필요"(주황) / `blocked` "차단됨"(빨강) / `locked` "확정"(초록) / `discarded` "폐기"(회색, 취소선). 배지마다 아이콘을 함께 표시한다(03 FR-150과 같은 접근성 규칙).
  - **다음 행동**(위에서부터 첫 번째로 맞는 조건 1개):

| 조건 | 버튼 |
|---|---|
| 활성 작업 있음 | "진행 중…"(비활성) + "취소" |
| `locked` | "읽기" |
| `discarded` | "읽기(폐기됨)" |
| `pending`이고 번호 ≠ 확정 회차 수 + 1 | 없음("—") |
| 진행 중 회차인데 집필 게이트 닫힘 | "집필 일시 정지"(비활성, 툴팁에 막힌 문서) |
| `pending`이고 `G-STATE-READY` 실패 | "이전 회차 상태 기록 갱신 대기"(비활성) |
| `pending` | "비트 생성" |
| `beats_draft` | "비트 검토" |
| `beats_approved` | "본문 생성" |
| `in_review` | "검토·확정" |
| `editing` | "수정·재검사" |
| `blocked` | "차단 해소" |

  - **페이지·필터**: 페이지 크기 50행, 번호 오름차순. 처음 열면 진행 중 회차(없으면 확정 회차 수 + 1화)가 있는 페이지로 이동하고 그 행을 강조한다. 필터: "전체"(기본) / "확정" / "미확정". `discarded` 행은 기본 숨김이고 "폐기 회차 보기" 토글로 표시한다(D-71).
  - **실시간 갱신**: SSE `entity.updated`·`job.*` 수신 시 목록을 다시 읽어 2초 이내 반영한다(03 FR-150과 같은 기준).
  - 집필 게이트가 닫혀도 목록·회차 조회는 가능하다(02 4.2).

**수용 기준**
- AC-201-1: 총 100화, 1~11화 `locked`, 12화 `in_review` → 첫 페이지(1~50화) 표시, 12화 행 강조, 다음 행동 "검토·확정", 13화 다음 행동 "—", 요약 영역 "확정 11 / 총 100화".
- AC-201-2: 12화 `char_count = 4,320`, 허용 범위 4,500~6,600 → 분량 열 "4,320자 ↓".
- AC-201-3: 게이트 닫힘(② `draft`), 12화 `beats_approved` → 12화 다음 행동 "집필 일시 정지"(비활성).
- AC-201-4: 41화 `discarded` 행과 41화 `pending` 행이 함께 있음 → 기본 목록에 41화 1행(`pending`), 토글을 켜면 2행.

### FR-202 회차 조회
- **우선순위**: MVP
- **설명**: `GET /api/projects/{projectId}/episodes/{episodeNumber}`(가칭)는 다음을 돌려준다.
  - 회차: `id`, `number`, `status`, `prejobStatus`(작업 중일 때만), `lockedAt`, `lockedVersionId`, `title`(FR-201 규칙), `resetReason`(FR-270, 없으면 null).
  - 현재 비트 버전 전체(FR-210 형식)와 비트 버전 번호.
  - 현재 본문 버전(FR-222 형식)과 그 버전의 분량 결과(FR-231)·일관성 결과(FR-234)·파생 저작권 판정(02 6.2)·최신 보고서 요약.
  - `writingGate`(03 FR-151 형식), 활성 작업, `storyStateReady`(n−1화 기준 `G-STATE-READY` 결과 boolean).
  - `allowedActions`: 지금 가드를 모두 통과하는 행위 목록(`generate_beats`, `edit_beats`, `approve_beats`, `start_generation`, `regenerate_full`, `regenerate_beat`, `edit_body`, `submit_check`, `reopen_beats`, `lock`, `cancel_job`). 각 비활성 행위에는 `disabledReason`(에러 코드와 화면 문구)을 함께 준다. 서버는 실제 요청 때 가드를 다시 평가한다.
- 목록 조회 `GET …/episodes?page=&filter=&includeDiscarded=`는 FR-201 표의 열 값만 돌려준다(본문 전문 제외).

**수용 기준**
- AC-202-1: 없는 번호(총 100화에서 101화) → 404 `EPISODE_NOT_FOUND`.
- AC-202-2: 12화 `in_review`, 게이트 닫힘 → `allowedActions`에 `lock`이 없고 `disabledReason.lock.code = "WRITING_GATE_CLOSED"`.
- AC-202-3: 응답에 본문이 있으면 `body.segments.length` = 현재 비트 수(본문을 만든 비트 버전 기준).

### FR-203 순차 진행 규칙
- **우선순위**: MVP / **관련 전이**: `G-ORDER`(TE-01, TE-07, TE-17), `G-STATE-READY`(TE-01, TE-07)
- **설명**: 회차는 한 회씩 순서대로만 진행·확정한다(D-10, 00-overview A-4).
  1. **n화 진행 시작 조건**: n = 1이거나 n−1화가 `locked`(`G-ORDER`), 그리고 n = 1이거나 n−1화의 `EpisodeSummary`가 있고 최신 `StoryState.as_of_episode ≥ n−1`(`G-STATE-READY`, D-41).
  2. **진행 중 회차는 프로젝트에 최대 1개**이며 번호는 항상 "확정 회차 수 + 1"이다(02 5.1). 따라서 n+1화 이후의 `pending` 회차에는 비트 생성 버튼을 표시하지 않는다(FR-201).
  3. **여러 회 일괄 생성 없음**: 한 요청은 회차 1개에만 작용한다. 여러 회차를 한 번에 생성·검토·확정하는 API를 만들지 않는다(00-overview 5.1 비범위).
  4. 실패 문구: `EPISODE_ORDER_VIOLATION` = "11화를 먼저 확정해야 12화를 진행할 수 있습니다." / `STORY_STATE_NOT_READY` = "11화 요약·상태 기록을 갱신하는 중입니다. 완료 후 진행할 수 있습니다."

**수용 기준**
- AC-203-1: 1~10화 `locked`, 11화 `in_review` → 12화 비트 생성 요청 422 `EPISODE_ORDER_VIOLATION`.
- AC-203-2: 11화 `locked` 직후 요약 작업 `queued` → 12화 비트 생성 422 `STORY_STATE_NOT_READY`.
- AC-203-3: 11화 요약·상태 기록 완료(`as_of_episode = 11`) → 12화 비트 생성 202.
- AC-203-4: 1화(확정 회차 0) → `G-ORDER`·`G-STATE-READY` 통과, 게이트가 열려 있으면 비트 생성 202.

### FR-204 회차 에디터 화면
- **우선순위**: MVP / **화면**: `/projects/{projectId}/episodes/{episodeNumber}`(기획안 6장 5)
- **설명**:
  - **구성**: 상단 바(회차 번호·제목, 상태 배지, 본문 버전 "v3", 분량 "5,420 / 4,500~6,600자", 파생 저작권 판정 배지, 주요 버튼, 이전·다음 회차 이동) / 왼쪽 "비트" 패널(FR-210~213, 비트 카드 목록, 비트 카드 클릭 시 본문의 해당 구간으로 스크롤) / 가운데 본문(FR-222의 비트 구간을 블록으로 표시, 블록 사이에 "비트 2 · 시장 골목 추격" 구분선, 편집 탭과 읽기 탭) / 오른쪽 패널 탭 4개: "자동 검사"(분량 FR-231 + 일관성 FR-234), "저작권 검토"(FR-235), "버전"(FR-245), "맥락 보기"(FR-221 `contextManifest`).
  - **상태별 활성 버튼**(활성 작업이 있으면 "취소"만 활성):

| 상태 | 활성 버튼 |
|---|---|
| `pending` | 비트 생성(게이트·순서·상태 기록 조건 충족 시) |
| `beats_draft` | 비트 저장, 비트 재생성, 비트 승인(02 6.3 "비트 승인" 조건) |
| `beats_approved` | 본문 생성, 비트 저장(→`beats_draft`), 비트 재생성 |
| `generating`·`checking` | 취소(본문 읽기 전용) |
| `in_review` | 확정(02 6.3 "회차 확정" 조건), 본문 저장(→`editing`), 비트 k 재생성, 전체 재생성, 비트 다시 열기 |
| `editing` | 재검사, 본문 저장, 비트 k 재생성, 전체 재생성, 비트 다시 열기. 확정 버튼은 비활성 + 이유 "재검사가 필요합니다" |
| `blocked` | 본문 저장(→`editing`), 비트 k 재생성, 전체 재생성, 비트 다시 열기. 확정 버튼은 비활성 + 이유 "저작권 차단" |
| `locked`·`discarded` | 없음(읽기 전용). `locked`면 "확정본 · 수정 불가" 배지 |

  - 게이트가 닫히면 게이트 필요 행위(02 4.2) 버튼을 비활성으로 두고 툴팁에 `WRITING_GATE_CLOSED`의 막힌 문서 목록을 표시한다. 게이트가 필요 없는 비트 편집·본문 편집·비트 다시 열기는 계속 활성이다.
  - 저장하지 않은 편집이 있는 채로 다른 회차로 이동하거나 페이지를 떠나면 확인 모달·`beforeunload` 경고를 띄운다(03 FR-124와 같은 규칙).

**수용 기준**
- AC-204-1: `editing` → 확정 버튼 `disabled`, 툴팁 "재검사가 필요합니다", 재검사 버튼 활성.
- AC-204-2: `checking` → 본문 편집 영역 읽기 전용, "취소"만 활성.
- AC-204-3: 게이트 닫힘, `in_review` → 본문 저장·비트 다시 열기 활성, 확정·재생성 비활성.

---

## 4. 비트

### FR-210 비트 형식
- **우선순위**: MVP
- **설명**: 비트는 회차 아웃라인(⑤ n화 항목)을 장면 단위로 나눈 항목이다(00-overview 7.3). 비트 집합은 비트 버전(가칭 `EpisodeBeatsVersion`) 1개에 JSON 배열로 저장한다(D-60).

| 필드(API) | 타입 | 필수 | 허용 범위 | 설명 |
|---|---|---|---|---|
| `index` | integer | 서버가 부여 | 1부터 연속 | 배열 순서. 저장 시 서버가 1..k로 다시 매긴다 |
| `title` | string | 선택 | 0~40자 | 장면 이름(예: "시장 골목 추격"). 본문 구분선에 표시 |
| `purpose` | string | 필수 | 1~200자 | 이 장면의 목적(이야기상 기능) |
| `characters` | string[] | 필수 | 1~10개, 항목마다 1~30자 | 등장인물 이름. 설정 사전(03 FR-160) 이름·별칭과 맞춘다 |
| `summary` | string | 필수 | 1~500자 | 사건 요약 |
| `location` | string | 선택 | 0~50자 | 장소 |
| `timeHint` | string | 선택 | 0~50자 | 작중 시간(예: "같은 날 밤") |
| `targetChars` | integer | 선택 | 300~10,000 | 이 장면의 목표 분량. 없거나 합계가 맞지 않으면 FR-220 규칙으로 분배 |
| `foreshadowing` | object | 선택 | `{ plant: string[], resolve: string[] }`, 떡밥 ID(`F-001` 형식) 각 0~10개 | 이 장면에서 심을·회수할 떡밥 |

- **저장 시 검증**(400 `VALIDATION_ERROR`): 비트 1~10개, 위 필드 길이·형식. 3~6개 조건과 필수 필드 비어 있음은 **저장은 허용하고 승인·본문 생성에서 `G-BEATS`가 막는다**(02 1.4). 화면은 3~6개를 벗어나면 비트 패널 상단에 "비트는 3~6개여야 승인할 수 있습니다(현재 7개)" 경고를 표시한다.
- **비치명 경고**(저장·승인을 막지 않음, 비트 버전의 `warnings`에 저장): `unknown_character`(설정 사전·`StoryState`에 없는 인물 이름), `unknown_foreshadowing`(④ 승인본 떡밥 목록에 없는 ID), `dead_character`(`StoryState`에서 `status = dead`인 인물이 `characters`에 있음), `target_sum_mismatch`(`targetChars`가 모든 비트에 있는데 합계가 허용 분량 범위(03 FR-102 계산식) 밖).

**수용 기준**
- AC-210-1: `purpose` 201자 → 400, `details.fields[0].field = "beats[2].purpose"`.
- AC-210-2: 비트 7개 저장 → 200, 승인 요청 시 422 `BEATS_INVALID`(`details.violations`에 `{ code: "count", actual: 7 }`).
- AC-210-3: `characters`에 사전에 없는 "김무명" → 저장 200, `warnings`에 `{ code: "unknown_character", beatIndex: 1, value: "김무명" }`.

### FR-211 비트 생성·재생성
- **우선순위**: MVP / **관련 전이**: TE-01, TE-02, TE-03
- **설명**:
  - 요청: `POST …/episodes/{n}/beats/generate`(가칭) `{ instruction?: string }`. `instruction`은 trim 후 0~4,000자, Step 7 입력 필터 검사 대상(03 FR-121과 같은 규칙).
  - 허용 상태: `pending`, `beats_draft`, `beats_approved`. 가드: `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-STATE-READY`(TE-01). 응답 `202 { jobId }`.
  - 비트가 이미 있으면 화면은 확인 모달("현재 비트를 새로 생성한 비트로 바꿉니다. 이전 비트는 버전 이력에 남습니다.")을 띄운다.
  - **비트 생성 맥락**(최대 60,000자, 초과 시 FR-221 축소 순서 중 해당 항목 적용):
    1. 프로젝트 설정(장르 템플릿, 금지 요소, 1회 분량 목표 범위) — 2,000자 이하
    2. ⑤ 승인본의 n−1·n·n+1화 항목 — 2,000자 이하
    3. ④ 승인본 중 n이 속한 아크 행·그 아크의 주요 사건·떡밥 목록 중 심는/회수 회차가 n인 행 — 8,000자 이하
    4. ③ 승인본 중 ⑤ n화 "등장인물" 필드에 나온 인물 H3 전문 — 15,000자 이하
    5. ⑥ 승인본 `시점·시제` 섹션 — 1,000자 이하
    6. 최신 `StoryState`(as_of = n−1)의 요약형(FR-221 항목 11의 "비트 등장 외 인물" 형식을 전 인물에 적용) — 10,000자 이하
    7. n−1화 확정본 마지막 2,000자(직전 회차 끝 장면에서 이어지게 함), 최근 확정 5화의 `EpisodeSummary.summary` — 합계 5,000자 이하
    8. `instruction` — 4,000자 이하
  - **AI 출력 규칙**: 비트 3~6개, 필수 필드(`purpose`·`characters`·`summary`)가 모두 있고 `targetChars` 합계가 허용 분량 범위 안이어야 한다. 위반하면 LLM 출력 스키마 오류로 보고 Step 10 재시도 규칙을 적용하며, 재시도를 모두 소진하면 TE-03(실패)이다. ⑤ n화 "회수할 떡밥" ID는 어느 비트의 `foreshadowing.resolve`에 반드시 들어가야 하고, 빠지면 스키마 오류와 같게 처리한다.
  - **결과 처리**(워커): 성공 → TE-02: 비트 버전 저장(`createdBy = ai`, `source = ai_generate`, `jobId`, `model`, `instruction`, 근거 = 6종 `approved_version_id` 맵 + `storyStateAsOf = n−1`), 상태 `beats_draft`, FR-210 경고 계산. 실패·취소 → TE-03: 상태·비트 불변, `job.failed` 토스트 "비트 생성에 실패했습니다" + "다시 시도".
  - **⑤ n화 항목이 없을 때**(⑤가 구조 경고 `range_invalid`를 가진 채 승인된 경우, 03 FR-115): 비트 생성을 거절하지 않는다. 맥락 항목 2를 "n화 항목 없음"으로 두고 ④ 아크 정보와 n−1·n+1화 항목으로 생성하며, `job.succeeded.details.warning = "outline_missing"`, 화면 문구 "⑤에 12화 아웃라인이 없어 앞뒤 회차와 전체 구성을 근거로 비트를 만들었습니다. ⑤를 보완하려면 ⑤를 수정·재승인하세요."를 비트 패널 상단에 표시한다(D-62).

**수용 기준**
- AC-211-1: 12화 `pending`, 조건 충족 → 202, 작업 성공 후 `beats_draft`, 비트 버전 1(`createdBy = ai`), 비트 3~6개.
- AC-211-2: AI 출력 비트 7개 → 버전 저장 없이 재시도, 재시도 소진 시 상태 `pending` 유지, `jobs.status = failed`.
- AC-211-3: ⑤에 12화 항목 없음 → 202, 성공 시 `details.warning = "outline_missing"`.
- AC-211-4: `beats_approved`에서 재생성 성공 → `beats_draft`(TE-02), 이전 비트 승인 `Approval`은 그대로 보존.
- AC-211-5: 게이트 닫힘 → 422 `WRITING_GATE_CLOSED`.

### FR-212 비트 편집
- **우선순위**: MVP / **관련 전이**: TE-05
- **설명**:
  - 비트 패널은 비트마다 폼 카드(필드 FR-210)를 보여 주고, "비트 추가"(맨 아래 또는 카드 사이), "삭제", 드래그 순서 변경을 제공한다. 저장은 **"비트 저장" 버튼(Ctrl/Cmd+S)으로만** 반영하고, 브라우저 `localStorage` 임시 저장·복원 규칙은 03 FR-124와 같다.
  - 요청: `PUT …/episodes/{n}/beats` `{ beats: Beat[] }`. 허용 상태 `beats_draft`, `beats_approved`(그 밖의 상태는 409 `EPISODE_INVALID_TRANSITION`). 가드 `G-NOJOB`(TE-05). 게이트 불필요(02 4.2).
  - 정규화(trim·NFC, `index` 재부여) 후 직전 비트 버전과 JSON이 같으면 버전을 만들지 않고 `200 { changed: false }`(D-53과 같은 규칙).
  - 변경이 있으면 비트 버전(`createdBy = human`, `source = human_edit`) 저장, 상태 `beats_draft`. `beats_approved`에서 저장하면 비트 승인이 무효가 되므로 저장 전 확인 모달("저장하면 비트를 다시 승인해야 합니다")을 띄운다.

**수용 기준**
- AC-212-1: `beats_approved`에서 비트 1개 수정 저장 → `beats_draft`, 비트 버전 +1(`createdBy = human`).
- AC-212-2: 내용 변경 없이 저장 → `changed: false`, 버전 수 불변.
- AC-212-3: `in_review`에서 비트 저장 → 409 `EPISODE_INVALID_TRANSITION`(본문 단계에서는 FR-243으로 먼저 비트를 다시 연다).

### FR-213 비트 승인
- **우선순위**: MVP / **관련 전이**: TE-06
- **설명**: `POST …/episodes/{n}/beats/approve` `{ reason?: string }`(0~2,000자). 가드 `G-NOJOB` → `G-GATE` → `G-BEATS`. 처리: `Approval`(target=`episode_beats`, decision=`approve`, approver=소유자, reason, 승인한 비트 버전 ID) 생성, 상태 `beats_approved`. 비트는 저작권 검사 대상이 아니다(D-44).
  - `G-BEATS` 위반 시 `details.violations` 형식: `[{ code: "count", actual }]` 또는 `[{ code: "field_empty", beatIndex, field }]`. 화면은 위반 비트 카드에 빨간 테두리와 문구를 표시한다.
  - 승인 클릭 시 FR-210 비치명 경고가 1개 이상이면 확인 모달("경고 2건: 사전에 없는 인물 '김무명' 외 1건. 그대로 승인할까요?")을 띄운다.

**수용 기준**
- AC-213-1: 비트 4개, 필수 필드 모두 있음 → 200, `beats_approved`, `Approval.target_type = episode_beats`.
- AC-213-2: 비트 3번 `characters = []` → 422 `BEATS_INVALID`, `violations = [{ code: "field_empty", beatIndex: 3, field: "characters" }]`.
- AC-213-3: `beats_approved`에서 다시 승인 요청 → 409 `EPISODE_INVALID_TRANSITION`.

---

## 5. 본문 생성

### FR-220 본문 생성 시작
- **우선순위**: MVP / **관련 전이**: TE-07
- **설명**:
  - 요청: `POST …/episodes/{n}/body/generate` `{ instruction?: string }`(0~4,000자, 입력 필터 대상). 허용 상태 `beats_approved`. 가드 `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-STATE-READY` → `G-BEATS`(TE-07). 처리: `pre_job_status = beats_approved`, 상태 `generating`, `jobs`(type=`episode_generation`, mode=`full`) 생성. 응답 `202 { jobId }`.
  - **payload 고정값**: 비트 버전 ID, 6종 문서 `approved_version_id` 맵, `storyStateAsOf = n−1`(n = 1이면 0), 프로젝트 분량 설정(`charsPerEpisode.min/max`, `lengthTolerance`)과 계산된 허용 범위, `instruction`. 작업 중에는 문서 승인이 `G-NO-EPISODE-JOB`으로 막히므로(02 4.3-5) 근거 문서가 생성 중에 바뀌지 않는다.
  - **비트별 목표 분량 분배**: 목표 총량 T = ⌊(min + max) / 2⌋(기본값 5,500자). 모든 비트에 `targetChars`가 있으면 각 값을 비율 유지로 T에 맞게 스케일(각 값 × T / 합계, 반올림, 마지막 비트에 반올림 오차 보정)하고, 하나라도 없으면 T를 비트 수로 균등 분배한다. 분배 결과는 버전의 `beatTargets`에 저장한다.
  - **본문 출력 형식**: LLM은 비트 순서대로 구간을 출력하고 구간 사이에 구분 마커 `<<<BEAT k>>>`를 넣는다. 워커는 마커로 나눠 구간 배열을 만들고 마커는 본문에 남기지 않는다. 구간 수 ≠ 비트 수이면 출력 스키마 오류로 재시도한다.

**수용 기준**
- AC-220-1: `beats_approved` → 202, 상태 `generating`, `pre_job_status = beats_approved`, `jobs.type = episode_generation`.
- AC-220-2: 비트 4개 `targetChars` 1,000·1,000·1,000·2,000, 기본 분량 설정 → `beatTargets` = 1,100·1,100·1,100·2,200(합 5,500).
- AC-220-3: `beats_draft`에서 요청 → 409 `EPISODE_INVALID_TRANSITION`.

### FR-221 본문 생성 맥락 구성
- **우선순위**: MVP / **관련 전이**: TE-07·TE-08 작업 내부
- **설명**: 본문 생성(전체·비트 단위) 때 LLM에 넣는 맥락(00-overview 7.3 "생성 맥락")의 항목·선택 규칙·최대 크기다. 조립 코드는 `src/server/jobs/context/episode-context.ts`, 프롬프트 문구·캐싱 경계는 Step 10·11이 정한다. **모든 문서 발췌는 payload에 고정한 승인 버전에서만** 가져오며 미승인 현재 버전은 넣지 않는다.

| # | 항목 | 선택 규칙 | 최대 크기 | 캐시 |
|---|---|---|---|---|
| 1 | 시스템 고정 규칙 | 모방·인용 금지, 실존 작품·인물 언급 금지(Step 7 입력 필터 규칙과 같음), 출력 형식(FR-220 마커) | 3,000자 | 예 |
| 2 | 프로젝트 설정 | 장르 템플릿 라벨, 키워드, **금지 요소 전체**, 목표 분량 범위·허용 범위·비트별 목표 분량 | 2,000자 | 아니오 |
| 3 | ⑥ 문체 가이드 | 승인본의 `시점·시제`·`문장 길이`·`대사 비율`·`금지 표현` 섹션 전문 + `예시 문단` 중 앞의 2개 | 12,000자 | 예 |
| 4 | ① 작품 기획서 발췌 | `로그라인`·`장르`·`톤` 섹션 | 3,000자 | 예 |
| 5 | ② 세계관 발췌 | `규칙 체계` 섹션 전문(최대 6,000자) + 설정 사전(03 FR-160) 중 이름·별칭이 비트 `characters`·`summary`·`location` 또는 ⑤ n화 항목에 나오는 항목의 설명 + 남은 한도 안에서 비트 요약을 질의로 한 pgvector 유사 청크 상위 5개 | 12,000자 | 아니오 |
| 6 | ③ 인물 발췌 | 비트 `characters`에 나온 인물의 H3 전문(주연은 등장하지 않아도 항상 포함) + `관계도` 표에서 그 인물이 포함된 행 | 15,000자 | 아니오 |
| 7 | ④ 전체 구성 발췌 | n이 속한 아크 행과 그 아크의 `주요 사건`, 위치가 n−2 ~ n+5화인 `반전`, `떡밥 목록` 중 심는 회차 ≤ n+5이고 아직 회수되지 않은 행(`StoryState` 기준) | 8,000자 | 아니오 |
| 8 | ⑤ 회차별 아웃라인 발췌 | n−1·n·n+1화 항목(없으면 "항목 없음") | 2,000자 | 아니오 |
| 9 | 직전 회차 원문 | n−1, n−2, n−3화 확정본(`locked_version_id`) 전문. **기본 3화**, 세 편 합계가 60,000자를 넘으면 가장 오래된 회차를 빼서 2화(D-63). n ≤ 3이면 있는 만큼 | 60,000자 | 아니오 |
| 10 | 이전 회차 요약 | 항목 9에 넣지 않은 1 ~ (항목 9의 가장 오래된 회차 − 1)화. 그중 **최근 30화는 `summary`**(회당 ≤ 600자), 그보다 이전은 `headline`(회당 ≤ 80자) | 60,000자 | 아니오 |
| 11 | 상태 기록 | 최신 `StoryState`(as_of = n−1, n = 1이면 FR-253의 as_of 0 파생값). 비트 등장 인물은 전 필드, 그 밖의 인물은 `name`·`status`·`location` 1줄, `facts` 전체 중 `knownBy`에 비트 등장 인물이 있거나 `category = world`인 것, `foreshadowing` 중 `status = planted`인 것 | 20,000자 | 아니오 |
| 12 | 이번 회차 비트 | 승인된 비트 버전 전체(FR-210 필드)와 `instruction` | 10,000자 | 아니오 |
| — | 비트 단위 재생성 추가 입력(FR-241) | 현재 본문의 구간 k−1·k+1 전문, 나머지 구간은 비트 `summary`로 대체 | 30,000자 | 아니오 |

- **전체 상한**: 위 항목 합계 최대 207,000자(비트 단위 재생성은 237,000자). 조립 후 Claude 토큰 계산 API로 입력 토큰을 재서 **160,000 토큰 이하**여야 한다(초기값, 설정 `EPISODE_CONTEXT_MAX_INPUT_TOKENS`로 조정, Step 10)(D-64).
- **축소 순서**(항목별 한도 초과 또는 토큰 상한 초과 시, 위에서부터 하나씩 적용하고 다시 잰다):
  1. 항목 10의 `headline` 구간을 가장 오래된 회차부터 제거
  2. 항목 10의 `summary` 구간을 30화 → 15화로 줄임(나머지는 `headline`으로 전환 후 1번 규칙 재적용)
  3. 항목 9를 3화 → 2화
  4. 항목 5의 pgvector 청크 제거
  5. 항목 11의 "그 밖의 인물" 줄 제거(비트 등장 인물·주연은 유지)
  6. 항목 3의 예시 문단을 1개로
  - 6단계 뒤에도 초과하면 작업을 비재시도 오류 `CONTEXT_TOO_LARGE`로 실패시킨다(TE-10). 화면 문구 "생성 맥락이 너무 큽니다. 비트 수나 등장인물을 줄여 다시 시도하세요."
- **항목별 한도 초과 시 자르는 방식**: 문서 발췌는 H2/H3 단위로 넣고, 한 단위가 남은 한도를 넘으면 그 단위는 넣지 않고 다음 단위로 넘어간다(문장 중간 절단 금지). 원문·요약은 회차 단위로 넣고 뺀다.
- **맥락 명세(`contextManifest`)**: 생성된 AI 본문 버전에 넣은 항목을 기록한다. 형식: `[{ item: 1..12, source: "document"|"episode"|"summary"|"story_state"|"project"|"dictionary", ref: "characters@v4#이서준" | "episode:11@v3" | "story_state:as_of=11", chars: number, truncated: boolean }]`와 `reductions: [1, 3]`(적용한 축소 단계), `inputTokens`. 에디터 "맥락 보기" 탭이 이 목록을 보여 준다.

**수용 기준**
- AC-221-1: 12화 생성, 9~11화 확정본이 각 5,500자 → 항목 9에 9·10·11화 전문, 항목 10에 1~8화 `summary`.
- AC-221-2: 1화 생성 → 항목 9·10 비어 있음, 항목 11은 as_of 0 파생 상태(③ 전 인물 `status = alive`).
- AC-221-3: 40화 생성 → 항목 10에 7~36화 `summary`(30화), 1~6화 `headline`.
- AC-221-4: ② `approved_version_id` = v3인 상태에서 12화 생성 → `contextManifest`의 ② 항목 `ref`가 `worldbuilding@v3`으로 시작한다(문서 발췌 6종 모두 각 `approved_version_id`와 일치).
- AC-221-5: 토큰 상한을 1,000으로 낮춘 테스트 설정 → 축소 6단계 후 작업 `failed`, 오류 코드 `CONTEXT_TOO_LARGE`, 회차 상태 `pre_job_status`로 복귀.

### FR-222 본문 버전·비트 구간
- **우선순위**: MVP / **관련 전이**: TE-09, TE-14
- **설명**: 회차 본문은 비트별 구간 배열로 저장한다. 표시·`char_count` 계산·저작권/일관성 검사에 쓰는 본문 전문은 `segments`를 `"\n\n"`으로 이어 붙인 문자열이다(D-61).

| 필드(가칭) | 값 |
|---|---|
| `versionNo` | 회차별 1부터 증가. 화면 "v3" |
| `segments` | `string[]`, 길이 = 이 본문을 만든 비트 버전의 비트 수. 각 구간은 줄바꿈 `\n` 정규화 |
| `body` | `segments.join("\n\n")`(파생, 저장 여부는 Step 8) |
| `contentHash` | `body`의 UTF-8 SHA-256(hex). `G-NOT-BLOCKED-HASH`·변경 없음 판정에 사용 |
| `charCount` | `body`의 `char_count`(00-overview 7.3). 구간별 `segmentCharCounts[]`도 저장 |
| `createdBy` | `ai` \| `human`. 되돌리기는 원본 값 복사(D-54와 같은 규칙) |
| `source` | `ai_generate`(TE-07 전체) \| `ai_regenerate_full`(TE-08 full) \| `ai_regenerate_beat`(TE-08 beat) \| `human_edit` \| `revert` |
| `beatIndex` | `ai_regenerate_beat`일 때 k |
| `instruction` | AI 요청 지시문(없으면 null) |
| `beatsVersionId` | 근거 비트 버전 |
| `beatTargets` | 비트별 목표 분량(FR-220) |
| `basisSnapshot` | 6종 `approved_version_id` 맵 + `storyStateAsOf` |
| `contextManifest` | FR-221(AI 버전만) |
| `lengthAdjustments` | FR-232 시도 기록(AI 버전만) |
| `revertedFromVersionId` | `source = revert`일 때 원본 |
| `jobId`, `model` | AI 버전만 |
| `createdAt` | 저장 시각 |

- 본문 길이 상한: `body` 30,000자(02 TE-14, `01-architecture` 7.4). AI 결과가 30,000자를 넘으면 출력 스키마 오류로 재시도한다.
- 비트 구간 구조는 사람 편집 후에도 유지된다(FR-240). 비트 수를 바꾸려면 비트 다시 열기(FR-243) → 본문 새로 생성.

**수용 기준**
- AC-222-1: 비트 4개로 생성 → `segments.length = 4`, `charCount` = 각 구간 `char_count` 합(구분자 `\n\n`은 줄바꿈이라 0자).
- AC-222-2: `episode_versions` 리포지토리에 update/delete 함수가 없다.

### FR-223 회차 작업 진행 표시·취소
- **우선순위**: MVP / **관련 전이**: TE-03, TE-10, TE-13
- **설명**:
  - 진행 표시(SSE `job.progress`, 2초에 1회 이하): 비트 생성 "비트 생성 중 · 18초"; 본문 생성 단계 "본문 생성 중(출력 3,200자)" → "분량 재조정 1/2(늘리기)" → "저장 중"; 자동 검사 "자동 검사 중 · 일관성 완료 · 저작권 3/6". 이벤트 필드 형식은 Step 9.
  - 취소: `POST /api/jobs/{jobId}/cancel`(03 FR-123과 같은 엔드포인트). 비트 생성 취소 → TE-03(상태 불변). 본문 생성 취소 → TE-10(`pre_job_status`로 복귀, 부분 결과 폐기). 자동 검사 취소 → TE-13(`editing`, 완료된 쪽 결과 저장).
  - 회차 작업이 실행 중(`generating`/`checking`)이면 문서 승인·회차 조정 승인이 409 `EPISODE_JOB_RUNNING`으로 막힌다는 안내를 문서 보드 상단에 "12화 작업이 끝난 뒤 문서를 승인할 수 있습니다"로 표시한다(02 4.3-5).

**수용 기준**
- AC-223-1: 12화 `generating`(진입 전 `in_review`) 중 취소 → `in_review`, 본문 버전 수 불변, `jobs.status = canceled`.
- AC-223-2: `checking` 중 취소 → `editing`.
- AC-223-3: 본문 생성 성공 후 분량 재조정 호출이 재시도 소진으로 실패 → 실패로 보지 않고 마지막 성공 결과 저장, `checking` 진행, 분량 결과 `adjustmentFailed = true`(02 8장).

---

## 6. 자동 검사

### FR-230 자동 검사 실행·결과 반영
- **우선순위**: MVP / **관련 전이**: TE-09, TE-11, TE-12, TE-13, TE-15
- **설명**: 자동 검사는 **분량 검사(FR-231)·일관성 검사(FR-233)·저작권 검사(FR-235)** 3개다(00-overview 7.3).
  - **분량 검사**는 LLM 없이 결정적으로 계산하며 버전 저장 시점(TE-09, TE-14)에 결과를 만든다. 분량 재조정(FR-232)은 `episode_generation` 작업 안에서 끝난다.
  - **일관성·저작권 검사**는 TE-09(생성 성공) 또는 TE-15(재검사 제출) 커밋 후 `check` 큐에 `consistency_check`·`copyright_check` 작업 2개로 등록하고 **병렬로** 실행한다. 둘 다 끝나야 결과를 반영한다.
  - **반영 규칙**(02 TE-11~TE-13):

| 일관성 | 저작권 | 다음 상태 | 비고 |
|---|---|---|---|
| 완료 | 완료, 최종 `pass`/`warn` | `in_review` | 일관성 지적·분량 이탈은 경고만(D-38) |
| 완료 | 완료, 최종 `block` | `blocked` | 차단 해시 등록 |
| 실패·취소 | 무관 | `editing` | 완료된 저작권 보고서는 저장, 재검사 필요 |
| 무관 | 실패·취소 | `editing` | 저작권 보고서 없음 → 확정 불가(`G-REPORT`) |

  - 결과의 대상 버전이 현재 버전과 다르면(방어) 결과는 저장만 하고 전이하지 않는다(02 TE-11 가드).
  - 생성 결과 해시가 과거 `block` 해시와 같으면 검사를 등록하지 않고 `editing`으로 간다(TE-09). 화면 문구 "생성 결과가 이전에 차단된 본문과 같습니다. 지시를 바꿔 다시 생성하거나 직접 수정하세요."

**수용 기준**
- AC-230-1: 일관성 지적 3건(높음 1), 저작권 `warn` → `in_review`, 확정 버튼 활성(사유 모달 필요).
- AC-230-2: 저작권 `block` → `blocked`, 일관성 결과도 저장.
- AC-230-3: 일관성 작업 실패, 저작권 `pass` → `editing`, 저작권 보고서 1건 저장, 재검사 버튼 활성.

### FR-231 분량 검사
- **우선순위**: MVP / **관련 전이**: TE-09·TE-14 저장 시 계산, TE-11에서 표시
- **설명**:
  - **글자 수 정의**: `char_count` = 공백(스페이스·탭) 포함, 줄바꿈(`\n`, `\r`) 제외 유니코드 코드포인트 수(D-15, 00-overview 7.3). 구현은 `src/server/domain/episode/length.ts`의 순수 함수 `countChars(text)`, `judgeLength(charCount, settings)`.
  - **허용 범위**: 03 FR-102 계산식(D-57). 허용 하한 = ⌈min × (100 − t) / 100⌉, 허용 상한 = ⌊max × (100 + t) / 100⌋. 기본값(5,000~6,000자, t = 10) → 4,500~6,600자.
  - **판정**: `within`(허용 하한 ≤ `char_count` ≤ 허용 상한) / `below`(하한 미만) / `above`(상한 초과). 목표 범위(min~max) 안인지는 보조 표시(`inTarget: boolean`)다.
  - **적용 설정 시점**: 생성은 payload에 고정한 분량 설정을 쓴다. 사람 편집·재검사(TE-14·TE-15) 때는 그 시점 프로젝트 설정으로 다시 계산한다(1회 분량 변경은 다음 생성부터 적용, 02 3.3).
  - **결과 형식**(버전마다 저장):
    ```json
    { "charCount": 6812, "targetMin": 5000, "targetMax": 6000, "tolerance": 10,
      "allowedMin": 4500, "allowedMax": 6600, "status": "above", "inTarget": false,
      "deltaToAllowed": 212, "segmentCharCounts": [1700, 1650, 1702, 1760],
      "adjustmentFailed": false }
    ```
    `deltaToAllowed`는 `below`면 허용 하한까지 모자란 글자 수, `above`면 허용 상한을 넘은 글자 수, `within`이면 0.
  - **표시**: 상단 바 "6,812 / 4,500~6,600자"를 `above`·`below`면 주황으로, "자동 검사" 탭에 "허용 상한보다 212자 깁니다. 직접 줄이거나 전체 재생성하세요." 같은 문구와 비트별 분량 막대(목표 대비)를 표시한다.
  - **효력**: 분량 이탈은 **확정을 막지 않는 경고**다(D-38). 확정 모달에 경고로 나온다(FR-250).

**수용 기준**
- AC-231-1: `"안녕 하세요\n반가워"` → `char_count = 9`.
- AC-231-2: 기본 설정에서 4,499자 → `below`, `deltaToAllowed = 1`; 4,500자 → `within`, `inTarget = false`; 6,600자 → `within`; 6,601자 → `above`.
- AC-231-3: 설정 min 3,000·max 3,000·t 0 → 허용 범위 3,000~3,000.
- AC-231-4: `in_review`에서 프로젝트 분량 설정을 바꾼 뒤 본문 편집 저장 → 분량 결과가 새 설정으로 계산된다.

### FR-232 분량 자동 재조정
- **우선순위**: MVP / **관련 전이**: TE-09(작업 내부), 02 8장
- **설명**:
  - 본문 생성(전체·비트 단위) 결과의 판정이 `below`·`above`이면 같은 작업 안에서 LLM(`LlmTask = length_adjustment`, 모델은 D-16 본문 생성 모델)에 늘리기/줄이기를 요청한다. **최대 2회**(D-15). 판정이 `within`이 되면 즉시 멈춘다.
  - **재조정 입력**: 현재 결과 전문, 현재 `char_count`, 목표 글자 수 = 목표 범위 중간값 ⌊(min+max)/2⌋, 방향(`expand`/`shrink`), 비트별 현재 분량과 목표 분량(FR-220)의 차이 표, FR-221 항목 1·2·3·12. 지시 규칙: 사건·대사의 의미와 비트 구조(마커)를 유지하고, 늘리기는 목표 대비 가장 짧은 비트부터 묘사를 보강, 줄이기는 가장 긴 비트부터 압축(Step 11 프롬프트).
  - **비트 단위 재생성(FR-241)의 재조정**: 전체 본문 판정을 기준으로 하되 **구간 k만** 늘리기/줄이기 대상이다. 구간 k의 목표 = 허용 범위에 들어가는 데 필요한 글자 수(현재 전체 − 현재 구간 k + 구간 k 목표가 목표 범위 중간값이 되도록).
  - **저장 규칙**: 재조정 2회 후에도 범위 밖이면 **마지막 결과**를 저장하고(02 TE-09) 분량 결과에 경고를 남긴 채 `checking`으로 진행한다. 재조정 호출 자체가 실패하면 직전 성공 결과를 저장하고 `adjustmentFailed = true`(02 8장). 재조정 중 출력이 마커 구조를 깨면 그 시도는 실패로 보고 직전 결과를 유지한다.
  - **시도 기록**(`lengthAdjustments`, KPI-3 산출 원천): `{ initialCharCount, attempts: [{ attempt: 1, direction: "expand", before: 4120, after: 4890, status: "within" }] }`. 시도가 없으면 `attempts = []`.
  - 로그: 2회 후에도 범위 밖이면 `warn` 레벨 로그(`01-architecture` 7.5 "분량 재조정 한도 초과").

**수용 기준**
- AC-232-1: 초기 결과 4,120자(기본 설정) → 재조정 1회 4,890자(`within`)에서 멈춤, `attempts.length = 1`.
- AC-232-2: 초기 7,400자 → 1회 6,900자 → 2회 6,700자 → 6,700자 버전 저장, 분량 결과 `above`, 상태 `checking`, `attempts.length = 2`.
- AC-232-3: 초기 결과가 `within` → 재조정 LLM 호출 0회.
- AC-232-4: 비트 2 재생성 후 전체 `above` → 재조정 결과에서 구간 1·3·4 내용이 재생성 전과 바이트 단위로 같다.

### FR-233 일관성 검사 항목
- **우선순위**: MVP / **관련 전이**: TE-09·TE-15 후 `consistency_check` 작업
- **설명**: 본문이 승인 문서·상태 기록·이전 회차와 모순되는지 확인한다(00-overview 7.3). 모델은 `claude-sonnet-5-5`(D-16). 일부 항목은 LLM 호출 전 **결정적 사전 검사**로 후보를 찾고 LLM이 확정한다(D-66).
  - **검사 입력**: 현재 본문(구간별), 승인된 비트 버전, 최신 `StoryState`(as_of = n−1), 설정 사전 중 본문에 이름·별칭이 나온 항목, ③ 해당 인물 H3, ② `규칙 체계`, ④ `떡밥 목록`, ⑤ n화 항목, ⑥ `시점·시제`·`대사 비율`, 프로젝트 금지 요소, 직전 3화 `EpisodeSummary.summary`. 크기 한도는 FR-221의 같은 항목 한도를 따른다.

| # | 코드값(`code`) | 검사 항목 | 판정 방법 | 기본 심각도 | 예 |
|---|---|---|---|---|---|
| 1 | `setting_conflict` | 세계관 설정 충돌 | LLM: ② 규칙 체계·고유명사 설명과 모순되는 서술 | high | 내공 3성 인물이 "9성 무공"을 펼침(② 규칙: 3성은 5성 이상 무공 불가) |
| 2 | `character_trait_conflict` | 인물 설정 충돌 | LLM: ③ 나이·외형·성격·말투·능력과 모순 | medium | ③ "존댓말만 씀" 인물이 반말 대사 |
| 3 | `dead_character` | 죽은 인물 재등장 | 사전 검사: `StoryState.characters[].status = dead`인 인물 이름·별칭이 본문에 나옴 → LLM이 회상·언급·꿈과 실제 행동·대사를 구분 | high | 10화에 사망한 "한도윤"이 12화에서 대사를 함 |
| 4 | `location_conflict` | 위치 모순 | LLM: 인물의 등장 위치가 `StoryState` 위치·비트 `location`과 다른데 이동 서술이 없음 | medium | 직전 상태 "북부 요새"인 인물이 이동 서술 없이 "수도 시장"에 등장 |
| 5 | `timeline_conflict` | 시간 모순 | LLM: `StoryState.timeline`·직전 회차 요약과 작중 시간 순서·경과가 모순 | medium | 직전 회차 "밤"에 끝났는데 이번 회차가 "같은 날 아침"으로 시작 |
| 6 | `injury_conflict` | 부상·신체 상태 모순 | LLM: `StoryState.characters[].injuries`·`condition`을 무시한 행동 | medium | 오른팔 골절 상태 인물이 오른손으로 검을 휘두름(치유 서술 없음) |
| 7 | `relationship_conflict` | 관계 모순 | LLM: `StoryState` 관계·③ 관계도와 모순되는 태도·호칭 | low | 원수 관계 인물끼리 이유 없이 친밀한 호칭 |
| 8 | `knowledge_conflict` | 공개 정보 모순 | LLM: 인물이 `StoryState.facts[].knownBy`에 없는 비밀을 아는 것처럼 행동 | medium | 정체를 모르는 인물이 주인공을 본명으로 부름 |
| 9 | `foreshadowing_error` | 떡밥 처리 오류 | 사전 검사: ⑤ n화 "회수할 떡밥"·비트 `foreshadowing` 목록 작성 → LLM이 본문 처리 여부 판정. 세부 `subtype`: `missing_resolution`(회수 예정인데 회수 안 됨), `unplanted_resolution`(심지 않은 떡밥 회수), `already_resolved`(이미 회수된 떡밥을 다시 회수), `missing_plant`(심을 예정인데 안 심음) | `missing_resolution`·`unplanted_resolution` high, 나머지 medium | ⑤ 12화 회수 예정 `F-003`이 본문에 없음 |
| 10 | `forbidden_element` | 금지 요소 등장 | 사전 검사: 금지 요소 각 항목을 NFC·공백 제거로 정규화해 본문과 부분 문자열 일치 → high. LLM이 표현을 바꾼 등장(동의어·묘사)을 판정 → medium | high / medium | 금지 요소 "회귀"인데 "시간을 되돌려 다시 살게 되었다" 서술 |
| 11 | `style_deviation` | 문체 이탈 | 결정적: 대사 비율(따옴표 `"…"`, `“…”`, `「…」` 안 글자 수 / `char_count`)이 ⑥ `대사 비율` 범위 밖 → low. LLM: ⑥ 시점 위반(예: 3인칭 제한인데 다른 인물 속마음 서술) → low | low | ⑥ 대사 비율 30-50%인데 본문 18% |

  - **심각도 정의**: `high` = 명백한 모순, 확정 전 수정을 권장 / `medium` = 모순 가능성이 높아 확인 필요 / `low` = 문체·사소한 불일치. **어떤 심각도도 확정을 막지 않는다**(D-38).
  - 지적 수 상한: 1회 검사당 30건. 초과분은 심각도 높은 순으로 30건만 저장하고 `truncated = true`.
  - LLM 출력은 FR-234 형식 JSON이어야 하며, 형식 위반은 출력 스키마 오류로 Step 10 재시도 규칙을 적용한다. 재시도 소진 시 작업 실패(TE-13).

**수용 기준**
- AC-233-1: `StoryState`에서 "한도윤" `status = dead`(10화), 12화 본문에 한도윤의 대사 → 지적 `{ code: "dead_character", severity: "high" }` 1건 이상.
- AC-233-2: 같은 조건에서 "한도윤의 유품을 쥐었다"(언급만) → `dead_character` 지적 없음.
- AC-233-3: 금지 요소 "불륜", 본문에 "불륜" 문자열 → `forbidden_element` high, LLM 응답과 무관하게 생성(결정적 사전 검사 결과는 LLM이 제거할 수 없다).
- AC-233-4: ⑥ 대사 비율 30-50%, 본문 대사 비율 18% → `style_deviation` low, `message`에 "18%".
- AC-233-5: ⑤ 12화 회수 예정 `F-003`, 본문에 처리 없음 → `foreshadowing_error`, `subtype = missing_resolution`, high.

### FR-234 일관성 검사 결과 형식·표시
- **우선순위**: MVP / **관련 전이**: TE-11, TE-13
- **설명**:
  - **결과 레코드**(가칭 `ConsistencyCheckResult`, 검사 1회 = 1건, 삭제·수정하지 않음):
    ```json
    { "id": "…", "episodeId": "…", "episodeVersionId": "…", "jobId": "…",
      "status": "issues_found",            // clean | issues_found
      "counts": { "high": 1, "medium": 2, "low": 0 },
      "truncated": false, "model": "claude-sonnet-5-5", "checkedAt": "2026-12-28T05:12:00Z",
      "storyStateAsOf": 11,
      "findings": [ /* ConsistencyFinding */ ] }
    ```
  - **지적 항목**(`ConsistencyFinding`):

| 필드 | 타입 | 설명 |
|---|---|---|
| `id` | string | 결과 안에서 `C-01`부터 |
| `code` | enum | FR-233 코드값 11종 |
| `subtype` | string \| null | `foreshadowing_error`만 사용 |
| `severity` | `high` \| `medium` \| `low` | FR-233 |
| `beatIndex` | integer \| null | 지적 위치가 속한 비트 구간 |
| `start`, `end` | integer | `body` 안 코드포인트 오프셋(강조 표시용). 위치를 특정할 수 없으면 둘 다 null |
| `excerpt` | string | 본문 해당 부분 인용, 1~200자 |
| `evidence` | object | `{ source: "document" \| "story_state" \| "episode" \| "project", ref: string, quote: string(≤200자) }`. `ref` 예: `"worldbuilding@v3#규칙 체계"`, `"story_state:as_of=11#characters/한도윤/status"`, `"episode:10@v2"`, `"project#forbiddenElements"` |
| `message` | string | 무엇이 모순인지 한국어 1~300자 |
| `suggestion` | string \| null | 수정 제안 0~300자 |
| `deterministic` | boolean | 결정적 사전 검사로 만든 지적이면 true |

  - LLM이 낸 `start`/`end`는 워커가 `excerpt`를 본문에서 찾아 다시 계산한다. `excerpt`가 본문에 없으면 `start = end = null`로 저장한다.
  - **표시**: "자동 검사" 탭에 심각도 순(같으면 위치 순) 목록. 각 항목은 코드 라벨(예: "죽은 인물 재등장"), 심각도 배지, `message`, 근거 인용과 근거 링크(문서 에디터·이전 회차·상태 기록 뷰어로 이동), 제안. 항목 클릭 시 본문의 `start~end`를 강조한다. 본문 편집 후에는 결과 상단에 "이 결과는 v3 기준입니다. 재검사하면 갱신됩니다"를 표시한다.
  - 지적 무시·해결 표시 기능은 MVP에 두지 않는다. 지적은 다음 검사 결과로만 바뀐다.
  - KPI-6 산출 근거: `evidence.source = "episode"`인 지적은 이전 확정 회차와의 충돌로 집계한다(00-overview KPI-6).

**수용 기준**
- AC-234-1: 지적 0건 → `status = clean`, 탭에 "이상 없음".
- AC-234-2: LLM이 본문에 없는 `excerpt`를 반환 → 저장된 지적의 `start = null`.
- AC-234-3: 검사 결과는 재검사 후에도 이전 결과 행이 남는다(행 수 증가).

### FR-235 회차 저작권 검사 반영
- **우선순위**: MVP / **관련 전이**: TE-11, TE-12, TE-13
- **설명**: 회차 본문의 검사 항목·판정·보고서 내용은 Step 7(FR-4xx)이 정한다. 이 FR은 회차 쪽 반영만 정한다.
  - 검사 대상은 현재 본문 버전 전문(`CopyrightTarget.targetType = "episode"`)이다. 비트는 검사하지 않는다(D-44).
  - `pass`/`warn` → `in_review`(일관성도 완료일 때), `block` → `blocked` + 차단 해시 등록, 실패 → `editing`.
  - "저작권 검토" 탭: 파생 판정 배지, 항목별 판정, 걸린 구간을 본문에서 강조, "보고서 전체 보기". `blocked`이면 상단 배너 "저작권 차단 — 걸린 부분을 수정하거나 다시 생성한 뒤 재검사하세요".
  - 보고서는 검사한 버전 1개에만 유효하다(02 6.1). 본문을 편집하면 파생 판정은 `not_checked`가 되고 확정하려면 재검사(FR-244)가 필요하다.

**수용 기준**
- AC-235-1: 판정 `block` → `blocked`, 확정 요청 422 `COPYRIGHT_BLOCKED`.
- AC-235-2: `in_review`(`pass`)에서 본문 편집 저장 → 파생 판정 `not_checked`, 상태 `editing`.

---

## 7. 사람 검토

### FR-240 본문 직접 편집
- **우선순위**: MVP / **관련 전이**: TE-14
- **설명**:
  - 가운데 본문 영역에서 비트 구간 블록을 각각 편집한다(구분선은 편집 불가). 구간 사이에 텍스트를 옮기려면 잘라내기·붙여넣기를 쓴다. 저장은 "저장" 버튼(Ctrl/Cmd+S)으로만 하고 서버 자동 저장은 없다. `localStorage` 5초 임시 저장·복원·`beforeunload` 규칙은 03 FR-124와 같다.
  - 요청: `PUT …/episodes/{n}/body` `{ segments: string[] }`. 허용 상태 `in_review`, `editing`, `blocked`. 가드 `G-NOJOB` → 본문(`segments.join("\n\n")`) 30,000자 이하(초과 400)(TE-14). `segments.length`가 현재 버전과 다르면 400 `VALIDATION_ERROR`(`field = "segments"`, "비트 구간 수를 바꿀 수 없습니다").
  - 정규화(`\r\n`·`\r` → `\n`, 구간 앞뒤 빈 줄 제거) 후 해시가 현재 버전과 같으면 `200 { changed: false }`(D-53).
  - 변경이 있으면 본문 버전(`createdBy = human`, `source = human_edit`) 저장, 분량 결과 재계산(FR-231), 상태 `editing`. `in_review`·`blocked`에서 첫 저장 전 확인 모달("저장하면 재검사를 받아야 확정할 수 있습니다")을 문서를 열 때마다 1회 띄운다.
  - 빈 구간 저장은 허용한다. 본문 전체가 0자면 재검사 제출 시 `G-NONEMPTY`가 막는다.
  - 게이트 불필요(02 4.2). 게이트가 닫혀 있어도 저장할 수 있다.

**수용 기준**
- AC-240-1: `in_review` 본문 구간 2 수정 저장 → `editing`, 버전 +1(`createdBy = human`), 분량 결과 갱신.
- AC-240-2: 30,001자 → 400 `VALIDATION_ERROR`, 버전 생성 없음.
- AC-240-3: 같은 내용 저장 → `changed: false`.
- AC-240-4: `locked`에서 저장 → 409 `EPISODE_INVALID_TRANSITION`.

### FR-241 비트 단위 재생성
- **우선순위**: MVP / **관련 전이**: TE-08(mode=`beat`), TE-09, TE-10
- **설명**: 기획안 4.2의 "부분만 다시 생성"을 MVP에서 비트 단위로 한정한 기능이다(D-12). 문단 단위 재생성은 2단계다.
  - 요청: `POST …/episodes/{n}/body/regenerate` `{ mode: "beat", beatIndex: k, instruction?: string }`(0~4,000자). 허용 상태 `in_review`, `editing`, `blocked`. 가드 `G-NOJOB` → `G-GATE` → 1 ≤ k ≤ 비트 수(아니면 400)(TE-08). 처리: `pre_job_status` = 현재 상태, `generating`, 작업 등록(mode=`beat`, beatIndex).
  - 생성 맥락: FR-221 항목 1~12 + "비트 단위 재생성 추가 입력"(구간 k−1·k+1 전문). 구간 k의 목표 분량은 `beatTargets[k]`.
  - 결과: 현재 본문 버전의 `segments`를 복사하고 **구간 k만** 새 결과로 바꾼 새 버전(`createdBy = ai`, `source = ai_regenerate_beat`, `beatIndex = k`) → 분량 재조정(FR-232, 구간 k만) → TE-09(자동 검사). 버전 전체의 `createdBy`는 `ai`이고, 사람 수정 비율 산출(2단계)은 버전 간 diff로 한다(D-14).
  - 화면: 비트 카드와 본문 구분선에 "이 장면 다시 생성" 버튼. 클릭 시 지시 입력 팝오버(선택, 예시 "긴장감을 더 높여서").

**수용 기준**
- AC-241-1: 비트 4개 본문, k = 2 → 새 버전 `segments[0]`·`[2]`·`[3]`이 이전 버전과 같고 `[1]`만 다름, 상태 `checking`.
- AC-241-2: k = 5(비트 4개) → 400 `VALIDATION_ERROR`.
- AC-241-3: `blocked`에서 k 재생성 성공 → `checking`, 저작권 재검사 등록.

### FR-242 전체 재생성
- **우선순위**: MVP / **관련 전이**: TE-08(mode=`full`), TE-09, TE-10
- **설명**: 요청 `{ mode: "full", instruction?: string }`. 허용 상태·가드는 FR-241과 같다(k 검사 제외). 현재 승인된 비트 버전으로 FR-220·FR-221과 같은 규칙으로 본문 전체를 새로 만든다. 결과 버전 `source = ai_regenerate_full`. 현재 본문 내용은 입력에 넣지 않는다.
  - 화면 확인 모달: "본문 전체를 새로 생성합니다. 현재 본문(v4)은 버전 이력에 남습니다."

**수용 기준**
- AC-242-1: `editing`에서 전체 재생성 성공 → 새 버전 `source = ai_regenerate_full`, 상태 `checking`, 일관성·저작권 작업 각 1건 등록.
- AC-242-2: 생성 실패 → `editing` 복귀(`pre_job_status`), 버전 수 불변.

### FR-243 비트 다시 열기
- **우선순위**: MVP / **관련 전이**: TE-16
- **설명**: `POST …/episodes/{n}/beats/reopen`. 허용 상태 `in_review`, `editing`, `blocked`. 가드 `G-NOJOB`. 처리: 상태 `beats_draft`. 현재 비트 버전을 그대로 초안으로 두고, 본문 버전·검사 결과는 이력으로 보존한다. 이후 비트 편집(FR-212) → 승인(FR-213) → 본문 생성(FR-220)으로 본문을 새로 만든다.
  - 확인 모달: "비트를 다시 수정하면 본문을 새로 생성해야 합니다. 현재 본문(v4)은 버전 이력에 남습니다."
  - `beats_draft`·`beats_approved`에서는 에디터 본문 영역에 마지막 본문 버전을 읽기 전용으로 "이전 본문(v4)" 접힘 영역에 보여 준다.

**수용 기준**
- AC-243-1: `blocked`에서 비트 다시 열기 → `beats_draft`, 본문 버전 수 불변.
- AC-243-2: 다시 연 뒤 비트를 승인하고 본문 생성 → 새 본문 버전 `versionNo` = 이전 최대 + 1.

### FR-244 재검사 제출
- **우선순위**: MVP / **관련 전이**: TE-15
- **설명**: `editing` 상태의 "재검사" 버튼 → `POST …/episodes/{n}/body/submit-check`. 가드 `G-NOJOB` → `G-GATE` → `G-NONEMPTY` → `G-NOT-BLOCKED-HASH`. 처리: 상태 `checking`, 일관성·저작권 작업 등록, 분량 결과는 현재 버전 값(TE-14에서 계산됨)을 그대로 쓴다. 응답 `202 { jobIds: { consistency, copyright } }`.
  - 실패 문구: `CONTENT_EMPTY` = "본문이 비어 있어 재검사할 수 없습니다." / `BLOCKED_CONTENT_UNCHANGED` = "저작권 차단을 받은 본문과 같습니다. 걸린 부분을 수정하세요."

**수용 기준**
- AC-244-1: `editing`, 본문 5,200자 → 202, `checking`.
- AC-244-2: 차단 버전과 같은 내용으로 되돌린 `editing` → 422 `BLOCKED_CONTENT_UNCHANGED`.
- AC-244-3: `in_review`에서 요청 → 409 `EPISODE_INVALID_TRANSITION`.

### FR-245 본문 버전 목록·되돌리기
- **우선순위**: MVP / **관련 전이**: TE-14(`source = revert`)
- **설명**:
  - "버전" 탭: 본문 버전 목록(최신순)에 `versionNo`, `source` 라벨("AI 생성"·"AI 전체 재생성"·"AI 비트 2 재생성"·"직접 편집"·"되돌리기(v2)"), `createdAt`, `charCount`·분량 판정, 파생 저작권 판정, 일관성 지적 수, "확정본" 배지. 임의 두 버전 diff 표시는 Step 6 FR-3xx(D-13).
  - "이 버전으로 되돌리기": `POST …/episodes/{n}/body/revert` `{ versionId }`. 허용 상태·가드는 FR-240과 같고, 대상 버전의 `segments.length`가 현재 비트 수와 다르면 422 `EPISODE_VERSION_INCOMPATIBLE`("비트 구성이 다른 버전입니다"). 처리: 대상 버전 내용을 복제한 새 버전(`source = revert`, `revertedFromVersionId`, `createdBy` = 원본 값), 상태 `editing`(D-70). 해시가 현재와 같으면 `changed: false`.

**수용 기준**
- AC-245-1: v4(current)에서 v2로 되돌리기 → v5(`revertedFromVersionId = v2`), `editing`.
- AC-245-2: 비트 4개 본문 v2 → 비트 다시 열기 → 비트 5개로 수정·승인 → 본문 생성(v3, 구간 5개) → `in_review`에서 v2 되돌리기 요청 → 422 `EPISODE_VERSION_INCOMPATIBLE`, 버전 수 불변.

---

## 8. 확정과 상태 기록 갱신

### FR-250 회차 확정
- **우선순위**: MVP / **관련 전이**: TE-17
- **설명**:
  - 버튼 활성 조건·비활성 이유는 02 6.3 "회차 확정" 행을 그대로 따른다.
  - **확정 확인 모달**(항상 표시): 제목 "12화를 확정합니다", 고정 문구 "확정하면 본문과 비트를 수정할 수 없습니다(잠금 해제 불가).", 그리고 해당할 때만 경고 목록: 분량 이탈("허용 범위보다 212자 깁니다"), 일관성 지적 수("높음 1 · 중간 2", 높음 항목의 `message` 최대 3개), 저작권 `warn`(경고 항목 요약). 저작권 `warn`이면 같은 모달에 사유 입력란(trim 후 10~2,000자, 카운터 "n/2,000", 10자 미만이면 확정 버튼 비활성)을, `pass`면 선택 사유 입력란(0~2,000자)을 둔다(02 6.3 경고 승인 흐름).
  - 요청: `POST …/episodes/{n}/lock` `{ reason?: string }`. 가드 `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-NONEMPTY` → `G-REPORT` → `G-REASON`(TE-17).
  - 성공 처리(한 트랜잭션): 상태 `locked`, `locked_at = now()`, `locked_version_id = current_version_id`, `Approval`(target=`episode`, decision=`approve`, approver=소유자, reason, `copyright_report_id` = 최신 보고서, 확정한 버전 ID) 생성, `jobs`(type=`episode_summary`) 생성. 커밋 후 `maintenance` 큐 등록(02 5.4). 상태 기록 갱신 작업(`state_extraction`)은 요약 작업 성공 후 등록된다(FR-253, D-68).
  - 응답: `200 { episode, summaryJobId, nextEpisode: { number: n+1 | null, blockedBy: "story_state_pending" } }`. n = 총 회차면 `nextEpisode.number = null`이고 화면은 "마지막 회차를 확정했습니다" 배너를 띄운다.
  - 확정 후 화면은 회차 목록 대신 에디터에 머물며 "13화로 이동" 버튼을 보여 준다(상태 기록 갱신이 끝나면 활성).

**수용 기준**
- AC-250-1: `in_review`, 판정 `pass`, 사유 없음 → 200, `locked`, `Approval.reason = null`, `episode_summary` 작업 1건 `queued`.
- AC-250-2: 판정 `warn`, 사유 "확인" → 422 `WARN_REASON_REQUIRED`, 상태 불변.
- AC-250-3: 11화 미확정에서 12화 확정 요청(방어) → 422 `EPISODE_ORDER_VIOLATION`.
- AC-250-4: 분량 `above`, 일관성 high 2건, 판정 `pass` → 200(경고는 확정을 막지 않음).
- AC-250-5: `blocked`에서 확정 → 422 `COPYRIGHT_BLOCKED`.

### FR-251 확정 취소 정책
- **우선순위**: MVP / **관련**: 02 5.1(`locked` 종료 상태), D-43, 00-overview A-4
- **설명**:
  - **MVP는 확정 취소(잠금 해제)를 제공하지 않는다.** `locked`에서 나가는 전이가 없다. 확정 회차에 대한 비트·본문 편집, 재생성, 되돌리기, 재검사, 비트 다시 열기 요청은 모두 409 `EPISODE_INVALID_TRANSITION`이다.
  - 근거: 확정본은 `EpisodeSummary`·`StoryState`(n화 이후 전체)의 입력이라, 잠금을 풀면 이후 상태 기록과 이미 생성된 n+1화 이후 맥락을 재계산해야 한다(A-4가 깨질 경우 영향).
  - 확정 후 발견한 오류의 처리 방법(화면 도움말로 안내): ① 다음 회차 비트·본문에서 설정을 바로잡는 장면을 넣는다 ② 원인이 설정 문서면 해당 문서를 수정·재승인한다(확정 회차는 그대로 유지, 02 4.3-1).
  - 확정 회차의 다음 버전을 만드는 경로가 없으므로 KPI-6의 "다음 버전" 항목 측정 정의는 Step 6/15가 재검토한다(D-43).
  - 2단계 후보(이 문서에서 구현하지 않음): 마지막 확정 회차 1개만 잠금 해제하고 그 회차의 `EpisodeSummary`·`StoryState(as_of = n)`를 무효화하는 기능.

**수용 기준**
- AC-251-1: `locked` 12화 본문 저장·비트 저장·재생성·되돌리기·비트 다시 열기 각각 → 409 `EPISODE_INVALID_TRANSITION`.
- AC-251-2: 잠금 해제 API 경로가 존재하지 않는다(라우트 목록 확인).

### FR-252 회차 요약 생성
- **우선순위**: MVP / **관련**: TE-17 후속 `episode_summary` 작업(02 5.4)
- **설명**:
  - 입력: n화 확정본(`locked_version_id`) 전문, 승인 비트, 최신 `StoryState`(as_of = n−1 또는 as_of 0 파생값), 설정 사전 인물·용어 목록(이름·별칭·kind), ④ 떡밥 목록(ID·내용), ⑤ n화 항목. 모델 `claude-haiku-5-5`(D-16).
  - 출력: 아래 `EpisodeSummary` 필드 중 LLM 생성 필드(`headline`, `summary`, `stateDelta`). 출력 JSON 형식 위반·필드 한도 위반은 출력 스키마 오류(Step 10 재시도).
  - **`EpisodeSummary` 필드**(회차당 1행, `episode_id` 유일):

| 필드(가칭) | 타입 | 제약 | 설명 |
|---|---|---|---|
| `id` | uuid | | |
| `projectId` | uuid | | |
| `episodeId` | uuid | 유일 | |
| `episodeNumber` | integer | | 확정 당시 번호 |
| `episodeVersionId` | uuid | = `locked_version_id` | 요약한 확정본 |
| `headline` | string | 1~80자 | 한 줄 요약(FR-221 항목 10의 오래된 회차용) |
| `summary` | string | 300~600자 | 회차 요약(핵심 사건, 인물 변화, 끝 장면) |
| `stateDelta` | JSON | 아래 형식, 직렬화 20,000자 이하 | 이 회차로 생긴 상태 변화분 |
| `model`, `jobId` | string, uuid | | 생성 증빙 |
| `createdAt` | timestamptz | | |

  - **`stateDelta` 형식**(00-overview 7.3 "state_delta"):
    ```json
    {
      "characters": [{
        "name": "이서준", "dictionaryEntryId": "…|null", "isNew": false,
        "status": "alive|dead|missing|unknown|null",          // null = 변화 없음
        "location": "북부 요새|null",
        "injuries": { "added": ["오른팔 골절"], "healed": [] },
        "condition": "탈진|null",
        "relationships": [{ "with": "한도윤", "label": "원수", "change": "동료에서 원수로" }],
        "evidenceExcerpt": "본문 인용 ≤200자"
      }],
      "facts": [{ "op": "add|update", "factId": "K-012|null", "statement": "≤300자",
                  "category": "world|plot|character|secret", "knownBy": ["reader", "이서준"] }],
      "foreshadowing": [{ "id": "F-003", "op": "planted|hinted|resolved", "note": "≤200자" }],
      "newTerms": [{ "name": "흑월단", "kind": "organization", "description": "≤300자" }],
      "timeline": { "inStoryTime": "제국력 312년 3월 4일 밤|null", "elapsed": "반나절|null" }
    }
    ```
    - 한도: `characters` ≤ 30, `facts` ≤ 30, `foreshadowing` ≤ 20, `newTerms` ≤ 20. 변화가 없는 인물은 넣지 않는다.
    - `facts[].op = update`는 기존 `factId`가 필수, `add`면 `factId = null`(FR-253이 부여).
    - `foreshadowing[].id`는 ④ 승인본 떡밥 목록 ID여야 한다. 목록에 없는 ID는 FR-253이 버리고 작업 로그에 `warn`을 남긴다.
    - `knownBy`의 `"reader"`는 독자에게 공개됨을 뜻한다. 인물 이름은 설정 사전·`StoryState` 이름과 맞춘다.
  - 요약 작업 성공 트랜잭션에서 `EpisodeSummary` 저장과 함께 `state_extraction` 작업을 생성하고, 커밋 후 등록한다.

**수용 기준**
- AC-252-1: 12화 확정 → 요약 작업 성공 후 `episode_summaries`에 `episode_number = 12` 1행, `headline` ≤ 80자, `summary` 300~600자.
- AC-252-2: LLM이 `summary` 700자 반환 → 저장하지 않고 재시도.
- AC-252-3: 요약 성공 → `state_extraction` 작업 1건 `queued`.

### FR-253 상태 기록 갱신
- **우선순위**: MVP / **관련**: TE-17 후속 `state_extraction` 작업(02 5.4)
- **설명**:
  - `state_extraction`은 n−1 시점 `StoryState`에 n화 `stateDelta`를 **결정적으로 병합**해 `as_of_episode = n`인 새 `StoryState` 스냅샷 1행을 만든다. 병합은 순수 함수 `applyStateDelta(prev, delta, context)`(`story-state` 모듈)로 하며, 병합 후 검증(아래)에서 위반이 나오면 그 항목만 버리고 경고 로그를 남긴다. LLM 호출은 `stateDelta`에 `dictionaryEntryId`가 비어 있는 인물을 기존 인물과 동일인인지 판정할 때만 쓴다(`claude-haiku-5-5`, 후보가 있을 때만 1회).
  - **as_of 0(초기 상태)**: 저장하지 않고 필요할 때 승인 문서에서 파생한다(D-67). ③ 주연·조연 H3 인물 전원(`status = alive`, `location = null`, 관계 = ③ 관계도), `facts = []`, `foreshadowing` = ④ 떡밥 목록 전 ID의 `status = planned`, `timeline` 비어 있음.
  - **`StoryState` 필드**(as_of마다 1행, (`project_id`, `as_of_episode`) 유일, 스냅샷은 수정하지 않음):

| 필드(가칭) | 타입 | 설명 |
|---|---|---|
| `id`, `projectId` | uuid | |
| `asOfEpisode` | integer | 이 시점까지 반영된 마지막 확정 회차 번호 |
| `sourceSummaryId` | uuid | 병합한 `EpisodeSummary` |
| `characters` | JSON 배열 | 인물마다 `{ name, dictionaryEntryId, aliases[], role: "main"\|"supporting"\|"other", status: "alive"\|"dead"\|"missing"\|"unknown", location, injuries[], condition, relationships: [{ with, label, sinceEpisode }], firstAppearedEpisode, lastAppearedEpisode, statusChangedEpisode }` |
| `facts` | JSON 배열 | `{ factId: "K-001"…, statement, category, knownBy[], revealedEpisode, updatedEpisode }` |
| `foreshadowing` | JSON 배열 | `{ id: "F-001", status: "planned"\|"planted"\|"resolved", plantedEpisode, resolvedEpisode, hints: [{ episode, note }] }` — **실제 처리 상태만** 저장. 심는·회수 예정 회차와 내용은 저장하지 않고 항상 현재 ④ 승인본에서 읽는다(D-67) |
| `timeline` | JSON | `{ inStoryTime, lastElapsed }` |
| `createdAt` | timestamptz | |

  - **병합 규칙**:
    - 인물: `name`/`dictionaryEntryId`로 찾아 null이 아닌 필드만 덮어쓴다. `injuries`는 `added` 추가·`healed` 제거. `relationships`는 `with`가 같으면 `label`을 바꾸고 `sinceEpisode = n`. `isNew = true`이고 기존에 없으면 `role = other`로 추가. 등장한 인물은 `lastAppearedEpisode = n`, `status`가 바뀌면 `statusChangedEpisode = n`.
    - 사실: `add`는 `factId` = 프로젝트 내 다음 번호(`K-001`부터 3자리, 999 초과 시 4자리), `revealedEpisode = n`. `update`는 `statement`·`knownBy` 교체, `updatedEpisode = n`.
    - 떡밥: `planted` → `status = planted`, `plantedEpisode = n`(이미 planted면 유지). `resolved` → `status = resolved`, `resolvedEpisode = n`. `hinted` → `hints`에 추가. ④ 목록에 없는 ID는 버림.
    - `newTerms`: `StoryState`에 넣지 않고 상태 기록 뷰어 "새 고유명사" 목록(FR-262)과 다음 회차 맥락 항목 5의 후보로만 쓴다. 설정 사전(03 FR-160)은 ② 승인본 기준을 유지하며 바꾸지 않는다.
  - **병합 후 검증**(위반 항목은 버림·로그): `status = dead`인 인물이 같은 delta에서 `location` 변경을 가짐(사망과 이동 동시) → 이동 버림; `resolved` 떡밥이 `planted`로 되돌아감 → 버림; `as_of_episode`가 n−1 다음이 아님 → 작업 비재시도 실패.
  - 성공 시 SSE `entity.updated`(프로젝트·n+1화)를 발행해 n+1화의 `G-STATE-READY`가 풀렸음을 화면에 알린다.

**수용 기준**
- AC-253-1: 11화 `StoryState`에서 "한도윤" `alive`, 12화 delta `{ name: "한도윤", status: "dead" }` → 새 `StoryState(as_of = 12)`의 한도윤 `status = dead`, `statusChangedEpisode = 12`, `as_of = 11` 행은 그대로.
- AC-253-2: delta 떡밥 `{ id: "F-099" }`이 ④에 없음 → 무시, 나머지 병합 성공.
- AC-253-3: 1화 확정 → 상태 기록 작업이 as_of 0 파생값을 기준으로 `as_of = 1` 행 생성.
- AC-253-4: 성공 후 13화 비트 생성 → `G-STATE-READY` 통과.

### FR-254 요약·상태 기록 실패 처리·재실행
- **우선순위**: MVP / **관련**: 02 5.4-3, 02 8장
- **설명**:
  - `episode_summary` 또는 `state_extraction`이 최종 실패하면 n화는 `locked` 그대로이고, n+1화의 TE-01·TE-07은 `STORY_STATE_NOT_READY`로 거절된다. `episode_summary`가 실패하면 `state_extraction`은 만들지 않는다.
  - 화면: 회차 목록·n화 에디터·n+1화 에디터 상단에 "12화 요약 생성에 실패했습니다(오류 요약). 다시 실행하세요" + "요약 다시 실행" 버튼.
  - 요청: `POST …/episodes/{n}/story-state/retry`(가칭). 조건: n화 `locked` ∧ (n화 `EpisodeSummary` 없음 ∨ `StoryState.as_of_episode < n`) ∧ n화 대상 `episode_summary`·`state_extraction` 활성 작업 없음. 처리: 요약이 없으면 `episode_summary`를, 요약은 있고 상태 기록만 없으면 `state_extraction`만 다시 등록한다. 응답 `202 { jobId }`.
  - 실패 응답: 이미 완료 → 409 `STORY_STATE_ALREADY_UPDATED`; 작업 활성 → 409 `JOB_ALREADY_RUNNING`; n화 미확정 → 409 `EPISODE_INVALID_TRANSITION`.
  - 이 재실행은 n화가 마지막 확정 회차일 때만 의미가 있다. n+1화가 확정됐다면 이미 n화 상태 기록이 완료된 것이다(`G-STATE-READY`).

**수용 기준**
- AC-254-1: 12화 요약 작업 `failed` → 13화 비트 생성 422 `STORY_STATE_NOT_READY`, 재실행 202, 성공 후 13화 비트 생성 202.
- AC-254-2: 요약 성공·상태 기록 실패 → 재실행 시 `state_extraction`만 등록(`episode_summary` 작업 수 불변).
- AC-254-3: 모두 완료된 회차 재실행 → 409 `STORY_STATE_ALREADY_UPDATED`.

---

## 9. 상태 기록 뷰어

화면: `/projects/{projectId}/story-state`(기획안 6장 6). 탭 4개: "인물 상태"(FR-260), "떡밥 현황"(FR-261), "공개 정보"(FR-262), "설정 사전"(03 FR-161). 상단 "시점" 선택기: "12화 확정 시점"(기본 = 최신 `as_of`) ~ "연재 시작 전(0화)". 확정 회차가 0이면 as_of 0 파생값만 보여 준다. API `GET …/story-state?asOf=n`(가칭), 없는 `asOf`는 404 `STORY_STATE_NOT_FOUND`.

### FR-260 상태 기록 뷰어 — 인물 상태
- **우선순위**: MVP
- **설명**:
  - 표 열: 이름(설정 사전 항목 링크), 역할(주연/조연/기타), 생존 상태 배지(`alive` "생존"·`dead` "사망"·`missing` "실종"·`unknown` "불명"), 위치, 부상(쉼표 구분), 상태(`condition`), 주요 관계(최대 3개, "더 보기"), 첫 등장·마지막 등장 회차.
  - **변화 강조**: 선택한 시점 n에서 직전 시점(n−1) 대비 바뀐 칸을 노란 배경으로 표시하고, 행 끝에 "12화 변화" 링크(그 회차 `stateDelta`의 해당 인물 항목과 `evidenceExcerpt`를 팝오버로 표시).
  - 필터: 생존 상태, 역할. 정렬: 주연 → 조연 → 기타, 같은 그룹은 마지막 등장 회차 내림차순. 이름 검색은 03 FR-161 정규화 규칙.
  - 인물 상세 패널: 그 인물의 회차별 변화 이력(모든 `EpisodeSummary.stateDelta`에서 해당 인물 항목만 시간순).

**수용 기준**
- AC-260-1: 시점 12화, 한도윤이 12화에 사망 → 생존 상태 칸 "사망"이 노란 배경.
- AC-260-2: 시점 0화 선택 → ③ 주연·조연 전원 "생존", 위치 "—".
- AC-260-3: `asOf = 50`(확정 회차 12개) → 404 `STORY_STATE_NOT_FOUND`.

### FR-261 떡밥 회수 현황
- **우선순위**: MVP
- **설명**:
  - 행 = 현재 ④ 승인본 `떡밥 목록`의 각 ID. 열: ID, 떡밥 내용, 심는 예정 회차, 회수 예정 회차(④), 실제 심은 회차, 실제 회수 회차, 힌트 회차 목록(`StoryState`), 현황 배지.
  - **현황(파생 값)** — 선택한 시점 n(= `as_of`) 기준, 위에서부터 첫 번째로 맞는 것:

| 코드값 | 라벨 | 조건 |
|---|---|---|
| `resolved` | 회수 완료 | `status = resolved` |
| `overdue_resolve` | 회수 지연 | 회수 예정 회차 ≤ n ∧ 미회수 |
| `overdue_plant` | 심기 지연 | 심는 예정 회차 ≤ n ∧ `status = planned` |
| `planted` | 회수 대기 | `status = planted` |
| `planned` | 예정 | 그 밖 |
| `orphaned` | ④에 없음 | `StoryState`에는 있으나 현재 ④ 목록에 없는 ID(④ 재승인으로 삭제됨). 표 맨 아래에 회색으로 표시 |

  - 상단 요약: "전체 24 · 회수 완료 9 · 회수 대기 6 · 지연 2 · 예정 7". 지연(`overdue_*`)이 1개 이상이면 회차 목록 상단에도 "떡밥 지연 2건" 링크를 표시한다.
  - 필터: 현황, 회수 예정 회차 범위. 정렬 기본: 회수 예정 회차 오름차순.
  - 미회수 떡밥 목록(`status ≠ resolved`)은 회차 조정(Step 6) 줄이기 조정안의 입력으로 같은 파생 규칙을 쓴다.

**수용 기준**
- AC-261-1: `F-003` 회수 예정 12화, 시점 12화에 `planted` → `overdue_resolve`.
- AC-261-2: ④에서 `F-007`을 삭제한 새 버전 승인 후, `StoryState`에 `F-007` 있음 → `orphaned` 행.
- AC-261-3: 요약 수치의 합 = ④ 목록 행 수(+ `orphaned` 수 별도 표시).

### FR-262 공개 정보 목록
- **우선순위**: MVP
- **설명**:
  - 표: 사실 ID(`K-001`), 내용, 분류(`world` "세계관"·`plot` "사건"·`character` "인물"·`secret` "비밀"), 공개 회차, 아는 대상("독자", 인물 이름들), 마지막 갱신 회차.
  - 필터: 분류, 아는 대상(인물 선택 시 그 인물이 `knownBy`에 있는 사실만), "독자에게만 공개"(`knownBy = ["reader"]`).
  - "새 고유명사" 하위 목록: 모든 `EpisodeSummary.stateDelta.newTerms`(회차순)를 보여 주고, 설정 사전에 같은 `normalizedName`이 없으면 "② 고유명사 사전에 추가 권장" 배지를 표시한다(추가는 사람이 ②를 편집·재승인해서 한다).

**수용 기준**
- AC-262-1: 인물 필터 "이서준" → `knownBy`에 "이서준"이 있는 사실만 표시.
- AC-262-2: 12화 delta `newTerms`에 "흑월단", 설정 사전에 없음 → 배지 "② 고유명사 사전에 추가 권장".

---

## 10. 문서 변경·회차 조정의 회차 영향

### FR-270 근거 문서 변경에 따른 회차 리셋 표시
- **우선순위**: MVP / **관련 전이**: TE-18(03 FR-140이 실행)
- **설명**:
  - 문서가 새 내용으로 승인되면 같은 트랜잭션에서 진행 중 회차(`beats_approved`/`in_review`/`editing`/`blocked`)가 `beats_draft`가 된다(D-40). 회차에 `resetReason = { reason: "basis_changed", documents: ["worldbuilding"], at }`을 기록한다(다음 비트 승인 시 null로 지움).
  - 회차 에디터 상단 배너: "②(세계관 설정)이 새 내용으로 승인되어 비트를 다시 확인해야 합니다. 비트를 검토한 뒤 다시 승인하세요." + "무엇이 바뀌었나"(해당 문서의 이 회차 비트 근거 버전 ↔ 현재 승인 버전 diff, Step 6). 기존 비트·본문 버전은 그대로 보존된다.
  - `pending`·`beats_draft` 회차는 상태가 바뀌지 않지만 `beats_draft`이면 같은 배너를 표시한다(비트 근거 버전 ≠ 현재 승인 버전일 때).

**수용 기준**
- AC-270-1: 12화 `in_review`에서 ④ 새 내용 승인 → 12화 `beats_draft`, `resetReason.documents = ["arc_structure"]`, 배너 표시.
- AC-270-2: 이후 비트 승인 → `resetReason = null`.

### FR-271 회차 조정에 따른 회차 폐기·삭제 표시
- **우선순위**: MVP / **관련 전이**: TE-00, TE-19, TE-20(회차 조정 흐름은 Step 6 FR-3xx)
- **설명**:
  - 늘리기 승인: 회차 행 추가(TE-00) → 목록에 새 `pending` 행.
  - 줄이기 승인: 번호 > 새 총 회차인 `pending` 행 삭제(TE-20), 미확정 진행 중 회차는 `discarded`(TE-19). `discarded` 회차는 비트·본문·검사 결과·`Approval`을 보존하고 읽기 전용으로 연다(1.2-3). 에디터 상단 배너: "총 회차 조정(100화 → 40화)으로 폐기된 회차입니다. 기록은 증빙으로 보존됩니다."
  - 회차 조정이 `proposed`인 동안 회차 작업은 계속할 수 있다(02 4.1). 조정 승인 후에는 ④⑤ `stale`로 게이트가 닫힌다(FR-201 배너).

**수용 기준**
- AC-271-1: 40화까지 확정, 41화 `in_review`, 40화로 줄이기 승인 → 41화 `discarded`, 기본 목록에 41화 없음, `includeDiscarded`로 조회 가능, 모든 쓰기 요청 409 `EPISODE_INVALID_TRANSITION`.
- AC-271-2: 100 → 120 늘리기 승인 → 101~120화 `pending` 행 추가.

---

## 11. 추적 표

### 11.1 기획안 4.1~4.2 규칙 → FR 매핑
기획안 원문이 저장소에 없으므로 4.1~4.2의 규칙은 00-overview(1.4, 4장, 5.1, 7.3, A-3·A-4, KPI-2·3)와 02(5장)에 요약된 내용에서 규칙 단위로 재구성했다(D-59, D-46과 같은 방식).

| 규칙 ID | 기획안 위치 | 규칙 | 담당 FR |
|---|---|---|---|
| R-4.1-1 | 4.1 | 1회 분량은 공백 포함 5,000~6,000자(국내 유료 연재 기준)이며 프로젝트마다 바꿀 수 있다 | FR-231(03 FR-102 기본값 준용), FR-220(목표 분배) |
| R-4.1-2 | 4.1 | 글자 수는 공백 포함으로 센다(정의 D-15: 줄바꿈 제외 코드포인트) | FR-231 |
| R-4.1-3 | 4.1 | 허용 범위는 목표 ±10% | FR-231 |
| R-4.1-4 | 4.1 | 생성 결과가 허용 범위를 벗어나면 늘리기/줄이기를 다시 요청한다(최대 2회, D-15) | FR-232 |
| R-4.1-5 | 4.1 | 재요청 후에도 벗어나면 경고와 함께 사람 검토로 넘긴다 | FR-232, FR-230, FR-250(확정 모달 경고) |
| R-4.2-1a | 4.2-1 | 회차 아웃라인(⑤)을 장면 3~6개의 비트로 나눈다 | FR-210, FR-211 |
| R-4.2-1b | 4.2-1 | 비트마다 목적·등장인물·사건 요약을 담는다 | FR-210 |
| R-4.2-1c | 4.2-1 | 본문 생성 전에 사람이 비트를 수정·승인한다 | FR-212, FR-213 |
| R-4.2-2a | 4.2-2 | 본문 생성 맥락: 승인된 설정 문서의 필요한 부분 발췌 | FR-221 항목 3~8 |
| R-4.2-2b | 4.2-2 | 직전 2~3화 원문 | FR-221 항목 9 |
| R-4.2-2c | 4.2-2 | 그 이전 회차는 원문 대신 요약 | FR-221 항목 10 |
| R-4.2-2d | 4.2-2 | 상태 기록 | FR-221 항목 11 |
| R-4.2-2e | 4.2-2 | 이번 회차 비트 | FR-221 항목 12 |
| R-4.2-2f | 4.2-2 | 문체 가이드 | FR-221 항목 3 |
| R-4.2-3a | 4.2-3 | 생성 직후 자동 검사(일관성·분량·저작권)를 실행한다 | FR-230 |
| R-4.2-3b | 4.2-3 | 일관성 검사: 설정 충돌, 죽은 인물 재등장 등 | FR-233, FR-234 |
| R-4.2-3c | 4.2-3 | 분량 검사 | FR-231, FR-232 |
| R-4.2-3d | 4.2-3 | 저작권 검사(통과 후에만 다음 단계, 원칙 3) | FR-235, FR-250(`G-REPORT`) |
| R-4.2-4a | 4.2-4 | 사람 검토: 직접 편집 | FR-240, FR-245 |
| R-4.2-4b | 4.2-4 | 부분만 다시 생성(MVP는 비트 단위, D-12) | FR-241 |
| R-4.2-4c | 4.2-4 | 전체 다시 생성 | FR-242, FR-243(비트부터 다시) |
| R-4.2-5a | 4.2-5 | 사람이 확정하면 본문을 잠근다 | FR-250, FR-251 |
| R-4.2-5b | 4.2-5 | 확정 시 회차 요약을 만든다 | FR-252 |
| R-4.2-5c | 4.2-5 | 확정 시 상태 기록(인물 위치·부상·관계, 공개 정보, 떡밥 회수)을 갱신한다 | FR-252(`stateDelta`), FR-253 |
| R-4.2-6 | 4.2 | 순차 확정: n화가 확정돼야 n+1화를 생성한다(상태 기록 꼬임 방지) | FR-203, FR-250(`G-ORDER`) |
| R-9-4 | 9장 4 | 한 회씩 순차 생성·승인, 여러 회 일괄 생성 없음 | FR-203-3 |
| R-6-4·6-5·6-6 | 6장 4·5·6 | 회차 목록·회차 에디터·상태 기록 뷰어 화면 | FR-201, FR-204, FR-260~262 |

### 11.2 회차 상태 전이 → FR 매핑 (02-state-machines 5.2)
| 전이 | 이벤트 | 담당 FR |
|---|---|---|
| TE-00 | `project_created` / `plan_revision_approved`(늘리기) | 03 FR-103·FR-107, FR-271 |
| TE-01 | `generate_beats` | FR-211, FR-203 |
| TE-02 | `beats_generation_succeeded` | FR-211 |
| TE-03 | `beats_generation_failed` | FR-211, FR-223 |
| TE-05 | `beats_edited` | FR-212 |
| TE-06 | `approve_beats` | FR-213 |
| TE-07 | `start_generation` | FR-220, FR-221, FR-203 |
| TE-08 | `regenerate_body` | FR-241, FR-242 |
| TE-09 | `generation_succeeded` | FR-222, FR-230, FR-231, FR-232 |
| TE-10 | `generation_failed` | FR-223, FR-242 |
| TE-11 | `checks_completed`(pass/warn) | FR-230, FR-234, FR-235 |
| TE-12 | `checks_completed`(block) | FR-230, FR-235 |
| TE-13 | `check_failed` | FR-230, FR-223(취소) |
| TE-14 | `body_edited` | FR-240, FR-245(되돌리기) |
| TE-15 | `submit_check` | FR-244 |
| TE-16 | `reopen_beats` | FR-243 |
| TE-17 | `lock` | FR-250, FR-252·FR-253(후속 작업) |
| TE-18 | `document_approved_content_changed` | FR-270(03 FR-140이 실행) |
| TE-19 | `plan_revision_approved`(줄이기) | FR-271 |
| TE-20 | `plan_revision_approved`(줄이기, pending 삭제) | FR-271 |

### 11.3 spec-plan Step 5 "포함할 내용" → 위치
| 포함할 내용 | 위치 |
|---|---|
| FR-2xx 목록 | 2장 |
| 회차 목록 화면(진행 상황, 분량, 검사 결과) | FR-201 |
| 비트 생성: 아웃라인 → 장면 3~6개, 사람 수정, 비트 승인 | FR-210~FR-213 |
| 본문 생성 맥락 구성 규칙 | FR-221 |
| 분량 검사: 글자 수 정의, ±10%, 재시도 횟수 | FR-231, FR-232 |
| 일관성 검사 항목과 결과 표시 | FR-233, FR-234 |
| 사람 검토: 직접 편집, 비트 단위 재생성, 전체 재생성 | FR-240~FR-245 |
| 확정: 잠금, 요약 생성, 상태 기록 갱신 | FR-250, FR-252, FR-253 |
| 순차 확정 규칙과 확정 취소 허용 여부·조건 | FR-203, FR-251 |
| 상태 기록 뷰어·떡밥 회수 현황 | FR-260~FR-262 |

---

## 12. 이 문서에서 새로 정의한 에러 코드
`02-state-machines` 9.2와 03 11장 목록에 더해 Step 9가 엔드포인트에 매핑한다.

| 코드 | HTTP | 클래스 | 발생 FR |
|---|---|---|---|
| `EPISODE_NOT_FOUND` | 404 | `NotFoundError` | FR-202 외 회차 하위 전체 |
| `EPISODE_VERSION_NOT_FOUND` | 404 | `NotFoundError` | FR-245(다른 회차의 버전 ID 포함) |
| `STORY_STATE_NOT_FOUND` | 404 | `NotFoundError` | 상태 기록 뷰어 `asOf` 범위 밖 |
| `EPISODE_VERSION_INCOMPATIBLE` | 422 | `GateError` | FR-245(구간 수 ≠ 비트 수) |
| `STORY_STATE_ALREADY_UPDATED` | 409 | `ConflictError` | FR-254 |
| `CONTEXT_TOO_LARGE` | — (작업 오류 코드) | 비재시도 작업 실패(HTTP 응답 아님) | FR-221(SSE `job.failed`의 오류 코드) |

---

## 13. 후속 문서 인계 사항
| 대상 Step | 인계 내용 |
|---|---|
| Step 6 (회차 조정·버전) | 본문·비트 버전 diff 표시(FR-245, FR-270), 미회수 떡밥 파생 규칙(FR-261) 재사용, KPI-6 "다음 버전" 측정 정의 재검토(FR-251, D-43), `discarded` 회차 표시(FR-271) |
| Step 7 (저작권) | 회차 본문 검사 항목·보고서(FR-235), 비트·본문 생성 `instruction` 입력 필터(FR-211·220·241·242) |
| Step 8 (데이터 모델) | 비트 버전(FR-210·211), 본문 버전(FR-222), `episodes`(`pre_job_status`, `locked_version_id`, `reset_reason`), `ConsistencyCheckResult`(FR-234), `EpisodeSummary`(FR-252), `StoryState`(FR-253), (`project_id`, `number`) 유일성의 `discarded` 제외(02 TE-19) |
| Step 9 (API) | 이 문서의 가칭 엔드포인트, `allowedActions`·`disabledReason` 형식(FR-202), 진행 이벤트 단계(FR-223), 12장 에러 코드 |
| Step 10 (파이프라인) | 맥락 조립·축소 순서·토큰 상한(FR-221), 마커 기반 구간 분리(FR-220), 분량 재조정 루프(FR-232), 일관성·저작권 병렬 실행과 결과 합류(FR-230), `episode_summary` → `state_extraction` 순서(FR-252·253) |
| Step 11 (프롬프트) | 비트·본문·재조정·일관성·요약 출력 JSON 스키마(FR-210, FR-220, FR-232, FR-234, FR-252) |
| Step 12 (UI) | 회차 목록·에디터·상태 기록 뷰어(FR-201, FR-204, FR-260~262) |
| Step 14·15 | 이 문서의 AC를 Given-When-Then·테스트 케이스로 확장, 11.2 전이 매핑을 테스트 추적 표에 반영 |

---

## 14. 자기 검증 결과

| 검증 기준(spec-plan Step 5) | 결과 | 근거 |
|---|---|---|
| 기획안 4.1~4.2의 모든 규칙이 FR로 매핑되어 있다(매핑 표 포함) | 충족 | 11.1 표: 4.1 규칙 5개(R-4.1-1~5), 4.2 규칙 20개(R-4.2-1a~R-4.2-6)와 관련 9장 4·6장 4~6을 모두 1개 이상 FR에 매핑. 원문 부재로 00-overview·02 요약에서 재구성(D-59) |
| 본문 생성 맥락에 들어가는 항목·선택 규칙·최대 크기가 명시되어 있다 | 충족 | FR-221 표: 항목 12종 + 비트 단위 재생성 추가 입력, 각 항목 선택 규칙과 최대 글자 수, 전체 상한 207,000자·입력 160,000 토큰, 6단계 축소 순서, 절단 방식, 맥락 명세 형식 |
| 일관성 검사 항목이 5개 이상 정의되고 각 항목의 판정 결과 형식이 있다 | 충족 | FR-233 표 11개 항목(코드값·판정 방법·기본 심각도·예), FR-234 결과 레코드·`ConsistencyFinding` 필드 형식(모든 항목 공통, `foreshadowing_error`는 `subtype` 4종) |
| 확정 시 갱신되는 데이터(요약, state_delta, StoryState)가 필드 수준으로 열거되어 있다 | 충족 | FR-252 `EpisodeSummary` 필드 표와 `stateDelta` JSON 형식·한도, FR-253 `StoryState` 필드 표·병합 규칙·as_of 0 파생 규칙, FR-250 `Episode` 갱신 필드(`locked_at`, `locked_version_id`)와 `Approval` |
| 모든 FR이 고유 ID·우선순위·검증 가능한 수용 기준을 가진다 | 충족 | 2장 표 FR 34개(FR-201~204, 210~213, 220~223, 230~235, 240~245, 250~254, 260~262, 270~271) 모두 MVP, 본문마다 `AC-` 수용 기준(HTTP 코드·상태값·필드 값) |
| 의존 문서와 모순 없음 | 충족 | 회차 상태 10종·전이 TE-00~TE-20·가드 순서·에러 코드를 02와 동일하게 사용(11.2에서 전 전이 매핑). 일관성 지적·분량 이탈은 경고만(D-38), 비트 저작권 검사 없음(D-44), 확정 취소 없음(D-43), `G-STATE-READY`(D-41), 분량 계산식(03 FR-102, D-57), 본문 30,000자 상한(02 TE-14), 재조정 최대 2회·마지막 결과 저장(02 TE-09, D-15), 재조정 실패 시 직전 결과 저장(02 8장), 문서 승인 중 회차 작업 차단(D-40), 설정 사전은 ② 승인본 기준 유지(03 FR-160), ⑤ 항목 누락 시 동작(03 FR-115 인계), ⑥ 시점·대사 비율 사용(03 FR-116 인계), 금지 요소 등장 검사(03 FR-111 인계). 작업 종류명은 `01-architecture` 6.2·02 8장과 일치 |
