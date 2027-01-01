# 05. 기능 요구사항 — 총 회차 조정·버전 관리 (FR-3xx)

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 총 회차 늘리기/줄이기(회차 조정, `PlanRevision`), 조정 후 남은 구간(④ 남은 구간·⑤) 재구성과 집필 중지, 조정 기록과 조정 전후 비교, 조정 되돌리기, 그리고 문서·비트·본문에 공통으로 적용하는 버전 관리·두 버전 diff 규칙을 FR-3xx로 정의한다.
> **의존 문서**: `spec/00-overview.md`(용어·KPI·범위), `spec/02-state-machines.md`(회차 조정 상태 TP-00~TP-05, 문서 전이 TD-15, 회차 전이 TE-00·TE-18~TE-20, 가드·에러 코드), `spec/requirements/03-fr-project-documents.md`(공통 규칙, ④⑤ 형식 FR-114·FR-115, 총 회차 사전 변경 FR-107, 문서 버전 FR-125·FR-126, stale 표시 FR-141·FR-143), `spec/requirements/04-fr-episodes.md`(회차 목록·버전 FR-222·FR-245, 떡밥 현황 FR-261, 회차 폐기 표시 FR-271). 이 문서는 상태 전이 규칙을 새로 만들지 않고 **어떤 사용자 기능이 어떤 전이를 일으키는지**와 그 입력·출력·화면을 정한다. 전이 규칙과 이 문서가 다르면 `02-state-machines`가 우선한다. 단, 02에서 빠진 가드 1개(FR-331의 TP-03 가드 ⑤, D-74)는 이 문서에서 보완하고 02 개정을 인계한다(15장).
> **결정 기록**: `decisions.md` D-72~D-81(이 문서에서 정한 기본값).
> **표기**: 03 문서 머리말 표기를 그대로 쓴다. ①~⑥은 기획 문서 6종, TP-nn은 회차 조정 전이(02 7.2), TD-nn은 문서 전이(02 2.3), TE-nn은 회차 전이(02 5.2), `G-*`는 가드(02 1.4). **L**은 확정 회차 수(`locked_count`, 02 5.1 = 마지막 확정 회차 번호), **N**은 새 총 회차(`new_total`), **O**는 조정 전 총 회차(`old_total`)다. 엔드포인트 경로는 가칭이며 Step 9가 확정한다.

---

## 1. 공통 규칙

### 1.1 우선순위·수용 기준 표기
- 우선순위 값(MVP/2단계)과 수용 기준 번호(`AC-<FR 번호>-<순번>`, "조건 → 행위 → 기대 결과")는 03 1.1·1.2와 같다.

### 1.2 공통 처리 규칙
1. 03 1.3의 공통 처리 규칙 1~6을 그대로 적용한다(트랜잭션 1개·`projects` 행 `FOR UPDATE`, 보관 프로젝트 409 `PROJECT_ARCHIVED`, LLM 요청은 `202 { jobId }`, 400 `VALIDATION_ERROR`의 `details.fields`, trim·NFC 정규화, 버튼 활성은 편의 기능).
2. 회차 조정 요청의 가드 평가 순서(02 1.3): ① 프로젝트·`PlanRevision` 존재·소유자 → 404 `PROJECT_NOT_FOUND`/`PLAN_REVISION_NOT_FOUND` ② 보관 프로젝트 → 409 `PROJECT_ARCHIVED` ③ 활성 작업(`G-NO-EPISODE-JOB`, ④⑤ 작업) ④ 현재 상태에서 허용되는 이벤트인지 → 409 `PLAN_REVISION_INVALID_TRANSITION` ⑤ 전이 표(02 7.2와 FR-331)에 적힌 가드 순서.
3. 회차 조정안 생성 작업의 `jobs.type`은 `plan_revision`이고 `generation` 큐, 모델 `claude-opus-5-5`(D-16의 "문서 생성" 역할)를 쓴다. 미회수 떡밥 목록·회차 영향 계산·되돌리기 조정안은 LLM 없이 결정적으로 계산한다.
4. 회차 조정은 프로젝트당 `generating`/`proposed` 1건만 있을 수 있다(02 7.1).
5. 이 문서의 "n자"는 03 1.3-5 정의(유니코드 코드포인트, 줄바꿈 포함)다.

### 1.3 용어 보충
| 용어 | 정의 |
|---|---|
| 확정 구간 | 1화 ~ L화. 내용이 잠겨 바뀌지 않는 회차 범위(A-4) |
| 남은 구간 | (L+1)화 ~ N화. 회차 조정으로 다시 구성하는 범위(00-overview 용어집). L = N이면 **빈 구간**이다. 경계 계산 시점은 FR-302 |
| 진행 중 회차 | `pending`·`locked`·`discarded`가 아닌 회차. 항상 (L+1)화 1개 이하(02 5.1) |
| 조정안 | `PlanRevision.diff`에 저장되는 제안 내용. 늘리기는 1안, 줄이기는 압축안 2~3개(FR-311·FR-322) |
| 조정 근거 버전 | 조정 요청 시점의 ④⑤ `approved_version_id`(`basis`). 조정 "전" 비교 기준이다 |
| 조정 결과 버전 | 조정 승인 후 `stale_source` = 이 조정인 상태에서 처음 승인된 ④⑤ 버전. 조정 "후" 비교 기준이다(FR-350) |

---

## 2. FR 목록

| ID | 제목 | 설명(요약) | 우선순위 | 관련 상태 전이 | 수용 기준 요약 |
|---|---|---|---|---|---|
| FR-301 | 총 회차 변경 경로 구분 | ④⑤ 버전 유무에 따라 사전 변경(FR-107)과 회차 조정(FR-3xx)을 나눔 | MVP | TP-00, (03 FR-107) | ④⑤ 승인 상태에서만 조정 요청 가능 |
| FR-302 | 남은 구간 경계 정의 | 확정 구간·남은 구간을 L 기준으로 계산하는 시점과 규칙 | MVP | TP-00, TP-03 | 승인 시점의 L로 남은 구간 확정 |
| FR-303 | 회차 조정 요청 입력·검증 | 새 총 회차·조정 방향 메모 입력과 TP-00 가드 | MVP | TP-00 | N < L이면 422 `TOTAL_BELOW_LOCKED_COUNT` |
| FR-304 | 회차 조정 미리보기 | LLM 없이 회차 영향·미회수 떡밥을 즉시 계산해 보여 줌 | MVP | — | 입력 300ms 뒤 영향 수치 갱신 |
| FR-310 | 늘리기 흐름 | 확정 회차 보존, 남은 아크 확장, 새 구간 구성 | MVP | TP-00~TP-03, TE-00 | 100→120 승인 → 101~120화 `pending` 추가 |
| FR-311 | 늘리기 조정안 형식 | 아크 확장·신규 아크·떡밥 배치·결말 영향 1안 | MVP | TP-01 | 확정 구간 아크 변경 시 출력 스키마 오류 |
| FR-320 | 줄이기 흐름 | 하한 검증, 미회수 떡밥 표시, 압축안 선택 | MVP | TP-00~TP-03, TE-19, TE-20 | 압축안 미선택 승인 400 |
| FR-321 | 미회수 떡밥 목록 | ④ 떡밥 × 최신 상태 기록에서 미회수 항목과 영향 분류 | MVP | — | 회수 예정 > N이면 `resolve_out_of_range` |
| FR-322 | 압축안 형식·생성 규칙 | 압축안 2~3개, 떡밥 처리 방법 4종 | MVP | TP-01 | 영향 떡밥마다 처리 1개 필수 |
| FR-330 | 조정안 생성 진행·취소·실패 | SSE 진행, 취소, 실패 시 `failed` | MVP | TP-01, TP-02 | 취소 → `failed`, 총 회차 불변 |
| FR-331 | 회차 조정 승인 | 선택안·사유와 함께 승인, 총 회차 반영, ④⑤ stale | MVP | TP-03, TD-15, TE-00, TE-19, TE-20 | 회차 작업 실행 중 409 `EPISODE_JOB_RUNNING` |
| FR-332 | 회차 조정 거절 | 조정안 거절, 변화 없음 | MVP | TP-04 | `rejected`, `Approval(decision=reject)` |
| FR-340 | 조정 후 집필 중지 | ④⑤ 재승인 전 게이트 닫힘과 안내 | MVP | TD-15, `G-GATE` | 비트 생성 422 `WRITING_GATE_CLOSED` |
| FR-341 | ④ 남은 구간 재구성 | AI 재생성 시 확정 구간 보존 검사 | MVP | TD-01, TD-02, TD-03, TD-04, TD-11 | 확정 아크 행 변경 시 재시도 후 `LOCKED_RANGE_MODIFIED` |
| FR-342 | ⑤ 남은 구간 재구성 | 1~L화 항목 그대로 + (L+1)~N화 새로 생성해 결정적 병합 | MVP | TD-01, TD-02, TD-11 | 1~L화 항목 바이트 동일 |
| FR-343 | 생성 중·검토 중 회차 처리 | 조정 단계별 진행 중 회차 동작 | MVP | TE-18, TE-19, `G-NO-EPISODE-JOB` | 41화 `in_review`, N=40 승인 → 41화 `discarded` |
| FR-350 | PlanRevision 기록 | 이전/이후 총 회차, diff, 승인 시각, 근거·결과 버전 | MVP | TP-00~TP-05 | 기록 수정·삭제 경로 없음 |
| FR-351 | 회차 조정 이력 목록 | 프로젝트별 조정 이력과 상태 | MVP | — | 최신순, 상태 필터 |
| FR-352 | 조정 전후 비교 화면 | 총 회차·아크·떡밥·④⑤ diff·회차 영향 비교 | MVP | — | 결과 버전 없으면 "재구성 대기" |
| FR-360 | 되돌리기 요청 | 최신 승인 조정을 되돌리는 새 조정안 생성 | MVP | TP-05 | 최신 승인 조정이 아니면 409 `PLAN_REVISION_NOT_LATEST` |
| FR-361 | 되돌리기 승인 후 ④⑤ 복원 | 조정 전 승인본 기준 ④⑤ 복원 버전 생성 | MVP | TP-03, TD-05 | ⑤ 복원본 1~L화는 현재 승인본 유지 |
| FR-362 | 롤백 불가 상황 | 되돌릴 수 없는 조건과 안내 문구 | MVP | TP-05 가드 | L > O이면 422 `TOTAL_BELOW_LOCKED_COUNT` |
| FR-370 | 버전 공통 규칙 | 문서·비트·본문 버전의 공통 필드·불변성·보존 | MVP | TD-02, TD-03, TD-05, TE-02, TE-05, TE-09, TE-14 | 어떤 버전도 UPDATE·DELETE 불가 |
| FR-371 | 두 버전 diff 계산 | 같은 대상의 임의 두 버전 비교 알고리즘·한도(D-13) | MVP | — | 다른 대상 버전 비교 404 |
| FR-372 | diff 표시 화면 | 나란히/한 줄 보기, 공백 무시, 접기, 통계 | MVP | — | 변경 없는 줄 7줄 이상이면 접음 |
| FR-373 | diff 진입점 | 문서·본문·비트·stale·회차 리셋·조정 비교에서 diff 여는 규칙 | MVP | — | stale "무엇이 바뀌었나" → basis ↔ 현재 승인본 |

---

## 3. 경로 구분과 남은 구간

### FR-301 총 회차 변경 경로 구분
- **우선순위**: MVP / **관련 전이**: TP-00, (03 FR-107)
- **설명**: 총 회차는 아래 세 구간에서 서로 다른 방법으로만 바꾼다(D-50, D-39).

| 구간 | 조건 | 총 회차 변경 방법 |
|---|---|---|
| A. 사전 변경 | ④⑤의 `current_version_id`가 모두 null ∧ ④⑤ 활성 작업 없음 | 프로젝트 설정에서 직접 변경(03 FR-107). 회차 조정 기록 없음 |
| B. 변경 불가 | ④ 또는 ⑤에 버전이 있으나 ④⑤ 중 하나라도 `approved`가 아님 | 어느 방법도 불가. FR-107은 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`, 회차 조정은 422 `PLAN_REVISION_PREREQUISITE` |
| C. 회차 조정 | ④⑤가 모두 `approved` | 회차 조정(TP-00 → TP-03)만 가능 |

  - B 구간에서 "총 회차 조정" 버튼은 비활성이고 이유 문구는 "④ 전체 구성과 ⑤ 회차별 아웃라인을 승인한 뒤 총 회차를 조정할 수 있습니다."다. B 구간에서 총 회차를 바꾸려면 ④⑤를 현재 총 회차로 마무리해 승인한 뒤 회차 조정을 쓴다. 버전을 지워 A 구간으로 돌아가는 경로는 없다(FR-370 append-only).
  - ④⑤가 `stale`(`upstream_changed` 등)이어도 C 구간이 아니다. 상위 문서 stale을 먼저 해소한다.
- **진입점**: 문서 보드 상단 "총 회차 100화 · 조정" 버튼, 회차 목록 상단 "총 회차 조정" 버튼, 프로젝트 설정의 총 회차 필드(A 구간에서만 편집 가능, B·C 구간에서는 읽기 전용 + "총 회차 조정 열기" 링크).

**수용 기준**
- AC-301-1: ④ `approved`, ⑤ `in_review` → 조정 요청 422 `PLAN_REVISION_PREREQUISITE`, 설정 변경 422 `TOTAL_EPISODES_CHANGE_NOT_ALLOWED`.
- AC-301-2: ④⑤ 버전 없음 → 조정 요청 422 `PLAN_REVISION_PREREQUISITE`, 설정 변경 200(FR-107).
- AC-301-3: ④⑤ `approved` → 설정의 총 회차 필드가 읽기 전용, 조정 요청 202.

### FR-302 남은 구간 경계 정의
- **우선순위**: MVP / **관련 전이**: TP-00, TP-03
- **설명**:
  1. **L의 정의**: `status = locked`인 회차 수(02 5.1). 순차 확정 규칙 때문에 L화까지 모두 `locked`이다.
  2. **세 시점의 L**을 구분해 기록한다.

| 시점 | 기록 필드(가칭) | 용도 |
|---|---|---|
| 조정 요청(TP-00/TP-05) | `lockedCountAtRequest` | 미리보기·조정안 생성 입력(조정안의 남은 구간 = `lockedCountAtRequest`+1 ~ N) |
| 조정 승인(TP-03) | `lockedCountAtApproval` | **확정 기준**. 회차 행 처리(TE-00/19/20)와 ④⑤ 재구성의 남은 구간 = `lockedCountAtApproval`+1 ~ N |
| ④⑤ 재구성 생성 요청(TD-01) | 작업 payload `lockedCount` | 재구성 시점에는 게이트가 닫혀 확정이 일어나지 않으므로 = `lockedCountAtApproval`. 다르면(방어) 작업 payload 값 사용 |

  3. **요청과 승인 사이에 회차가 확정된 경우**(`lockedCountAtApproval` > `lockedCountAtRequest`): 조정안은 무효가 되지 않는다(D-73). 단 N < 새 L이면 FR-331 가드 ④(02 TP-03 ③)가 422 `TOTAL_BELOW_LOCKED_COUNT`로 거절한다. N ≥ 새 L이면 승인 가능하며, 승인 모달에 "조정안 작성 후 41~43화가 확정되었습니다. 확정된 회차에 대한 조정안 내용은 적용되지 않고, ④⑤ 재구성 시 44화부터 반영됩니다."를 표시한다. 조정안 중 새로 확정된 범위에 해당하는 아크·떡밥 처리는 ④ 재구성(FR-341) 때 보존 규칙이 우선한다.
  4. **진행 중 회차는 남은 구간에 속한다.** (L+1)화가 `beats_draft`~`blocked` 상태여도 그 회차의 아웃라인은 재구성 대상이다. 처리 규칙은 FR-343.
  5. **빈 남은 구간**: N = L이면 남은 구간이 없다. 이때 조정안은 "L화에서 완결" 1안만 만들고(FR-322), ⑤ 재구성은 L+1화 이후 항목 삭제만 한다(FR-342).
  6. **경계 예시**(총 100화)

| L | 요청 N | 남은 구간 | 비고 |
|---|---|---|---|
| 0 | 80 | 1~80화 | 집필 전 조정. 확정 구간 없음 → ④⑤ 전체 재구성 |
| 40 | 120 | 41~120화 | 늘리기 |
| 40 | 60 | 41~60화 | 줄이기 |
| 40 | 40 | (빈 구간) | 41화가 진행 중이면 `discarded` |
| 40 | 39 | — | 422 `TOTAL_BELOW_LOCKED_COUNT` |

**수용 기준**
- AC-302-1: L=40에 N=60 요청, 승인 전 41~43화 확정 → 승인 200, `lockedCountAtRequest = 40`, `lockedCountAtApproval = 43`, 응답 `impact.remainingRange = { from: 44, to: 60 }`.
- AC-302-2: L=40에 N=41 요청, 승인 전 41·42화 확정(L=42) → 승인 422 `TOTAL_BELOW_LOCKED_COUNT`, 조정 `proposed` 유지.

### FR-303 회차 조정 요청 입력·검증
- **우선순위**: MVP / **관련 전이**: TP-00
- **설명**:
  - 요청: `POST …/plan-revisions` `{ newTotal: integer, instruction?: string }`.

| 필드 | 타입 | 필수 | 허용 범위 | 오류 문구 |
|---|---|---|---|---|
| `newTotal` | 정수 | 예 | 1 ~ 500(03 FR-102·D-49와 같은 상한) | "총 회차는 1~500 사이의 정수여야 합니다." |
| `instruction` | 문자열 | 아니오 | trim 후 0~2,000자 | "조정 방향 메모는 2,000자 이하로 입력하세요." |

  - `instruction` 예: "늘린 20화는 3부 '북방 원정' 아크로 새로 구성", "로맨스 비중을 줄이고 복수극 위주로 압축". 조정안 생성 LLM 입력에 그대로 들어가며, 생성 지시문 입력 필터(Step 7)를 거친다.
  - 가드(02 TP-00 순서): ① `newTotal` 형식·범위 → 400 `VALIDATION_ERROR` ② `newTotal ≠ total_episodes` → 422 `TOTAL_UNCHANGED` ③ `newTotal ≥ L` → 422 `TOTAL_BELOW_LOCKED_COUNT`(`details = { lockedCount: L, minAllowed: max(1, L) }`) ④ 진행 중 조정 없음 → 409 `PLAN_REVISION_IN_PROGRESS`(`details.revisionId`) ⑤ ④⑤ 모두 `approved` → 422 `PLAN_REVISION_PREREQUISITE`(`details.documents` = `approved`가 아닌 type·status 목록).
  - `G-NO-EPISODE-JOB`은 TP-00의 가드가 아니다. 회차 생성·검사 작업이 실행 중이어도 요청할 수 있다(FR-343).
  - 처리(한 트랜잭션): `PlanRevision`(`status = generating`, `kind` = N > O이면 `extend` 아니면 `shrink`, `oldTotal = total_episodes`, `newTotal`, `instruction`, `lockedCountAtRequest = L`, `basis = { arcStructureVersionId, episodeOutlineVersionId }` = ④⑤ 현재 `approved_version_id`, `storyStateAsOf` = 최신 `StoryState.as_of_episode`), `jobs`(type=`plan_revision`) 생성 → 커밋 후 `generation` 큐 등록 → `202 { revisionId, jobId }`.
  - **조정안 생성 LLM 입력**: 프로젝트 설정, ①②③ 승인본, ④⑤ 조정 근거 버전 전문, L·O·N, 확정 회차의 `headline`(회당 ≤80자, 04 FR-252) 전부, 최신 `StoryState`의 인물·떡밥 상태, 미회수 떡밥 목록(FR-321), `instruction`. ⑤가 120,000자를 넘으면 ⑤는 남은 구간 항목만 넣는다(확정 구간 항목은 `headline`으로 대신한다).
- **화면**: "총 회차 조정" 모달 — 현재 총 회차·확정 회차 수 표시, 새 총 회차 숫자 입력(최솟값 힌트 "최소 {max(1,L)}화"), 조정 방향 메모(카운터 "n/2,000"), 미리보기 영역(FR-304), "조정안 만들기" 버튼. 가드 ②③⑤ 위반 값이면 버튼 비활성 + 이유 문구, ④ 위반이면 "진행 중인 조정이 있습니다" + 해당 조정 링크.

**수용 기준**
- AC-303-1: total 100, L=40, `newTotal = 30` → 422 `TOTAL_BELOW_LOCKED_COUNT`, `details.minAllowed = 40`, `PlanRevision` 행 없음.
- AC-303-2: `newTotal = 100`(현재와 같음) → 422 `TOTAL_UNCHANGED`.
- AC-303-3: `newTotal = 501` → 400 `VALIDATION_ERROR`(`field = newTotal`).
- AC-303-4: `proposed` 조정 1건 있음 → 409 `PLAN_REVISION_IN_PROGRESS`.
- AC-303-5: 41화 `generating` 중 정상 요청 → 202, `PlanRevision.status = generating`, 41화 상태 불변.
- AC-303-6: L=0, total 100, `newTotal = 80`(④⑤ `approved`) → 202, `kind = shrink`.

### FR-304 회차 조정 미리보기
- **우선순위**: MVP
- **설명**:
  - `GET …/plan-revisions/preview?newTotal=` — LLM·DB 쓰기 없이 계산한다. 모달 입력이 바뀌면 300ms 디바운스 후 호출한다.
  - 응답:
    ```json
    { "kind": "shrink", "oldTotal": 100, "newTotal": 60, "lockedCount": 40, "minAllowed": 40,
      "remainingRange": { "from": 41, "to": 60 },
      "episodeImpact": { "addRows": [], "deleteRows": { "from": 61, "to": 100, "count": 40 },
                         "discard": [], "inProgress": { "number": 41, "status": "in_review" } },
      "unresolvedForeshadowing": [ /* FR-321 항목 */ ],
      "blockingReason": null }
    ```
  - `blockingReason`은 FR-303 가드 ②③④⑤ 중 처음 실패한 에러 코드(없으면 null). 미리보기는 400을 내지 않고 이 값으로 알린다(범위 밖 `newTotal`은 `VALIDATION_ERROR`).
  - 모달 표시 문구 예:
    - 늘리기: "101~120화 20개 회차가 추가됩니다. ④ 남은 구간(41~120화)과 ⑤를 다시 승인할 때까지 집필이 일시 정지됩니다."
    - 줄이기: "61~100화 40개 회차 계획이 삭제됩니다. 미회수 떡밥 5건 중 3건이 새 총 회차 밖에 있습니다."
    - N = L이고 진행 중 회차가 있으면 빨간 경고: "진행 중인 41화(검토 대기)가 폐기됩니다. 기록은 증빙으로 보존되지만 다시 이어 쓸 수 없습니다."

**수용 기준**
- AC-304-1: total 100, L=40, 41화 `in_review`, `newTotal = 40` → `episodeImpact.discard = [41]`, `deleteRows.count = 59`(42~100화 `pending`).
- AC-304-2: `newTotal = 120` → `episodeImpact.addRows = { from: 101, to: 120, count: 20 }`.

---

## 4. 늘리기

### FR-310 늘리기 흐름
- **우선순위**: MVP / **관련 전이**: TP-00 → TP-01 → TP-03, TE-00, TD-15
- **사전 조건**: FR-303 가드 통과(N > O, ④⑤ `approved`, 진행 중 조정 없음). N ≤ 500.
- **처리 단계**
  1. 사용자가 새 총 회차·메모 입력 → TP-00, `PlanRevision(kind = extend, status = generating)`.
  2. 워커가 늘리기 조정안 1안(FR-311)을 생성 → 출력 검증 통과 시 TP-01(`proposed`). 실패 시 TP-02(FR-330).
  3. 사용자가 조정 전후 비교 화면(FR-352)에서 조정안 검토 → 승인(FR-331, TP-03) 또는 거절(FR-332, TP-04).
  4. 승인 트랜잭션: `total_episodes = N`, (O+1)~N화 `pending` 행 추가(TE-00), ④⑤ `stale`(`plan_revision`, TD-15), 집필 게이트 닫힘.
  5. 사용자가 ④ "남은 구간 재구성"(FR-341) → 검사 → ④ 승인(TD-11; 새 내용이므로 TE-18로 진행 중 회차 `beats_draft`).
  6. 사용자가 ⑤ "남은 구간 재구성"(FR-342) → 검사 → ⑤ 승인 → 6종 모두 `approved`이면 게이트 열림, (L+1)화부터 회차 루프 재개.
- **보존 규칙**: 확정 회차(1~L화)의 본문·비트·요약·상태 기록과 ④의 확정 구간 내용, ⑤의 1~L화 항목은 바뀌지 않는다(FR-341·FR-342).
- **사후 상태**: `PlanRevision.status = approved`, `approvedAt`, `lockedCountAtApproval`. `total_episodes = N`. 회차 행 1~N(확정 L개 + 진행 중 0~1개 + `pending`). ④⑤ `stale` → 재승인 후 `approved`이며 `resultArcVersionId`·`resultOutlineVersionId` 기록(FR-350).

**수용 기준**
- AC-310-1: total 100, L=40, N=120 승인 → `total_episodes = 120`, 101~120화 `pending` 20행 추가, 1~40화 `locked` 불변, ④⑤ `stale_reason = plan_revision`, `writingGate.open = false`.
- AC-310-2: 이후 ④⑤를 재구성·승인 → `writingGate.open = true`, `PlanRevision.resultArcVersionId`·`resultOutlineVersionId`가 채워짐.

### FR-311 늘리기 조정안 형식
- **우선순위**: MVP / **관련 전이**: TP-01
- **설명**: 늘리기 조정안은 `diff.options`에 **정확히 1개**를 담는다(D-75). 옵션 형식은 FR-322의 `PlanRevisionOption`과 같고 늘리기에서는 다음 규칙을 추가로 검사한다.
  - **아크 규칙**: 조정 근거 ④의 `아크 분할` 표에서 회차 범위 끝이 L 이하인 아크는 `change = unchanged_locked`로 범위·이름이 그대로여야 한다. L을 걸치는 아크(시작 ≤ L < 끝)는 시작·이름 유지, 끝만 바꿀 수 있다(`extended` 또는 `unchanged`). `after` 범위들은 1~N을 빈틈·겹침 없이 오름차순으로 덮어야 한다.
  - **확장 방식**: 남은 구간을 늘리는 방법은 ① 기존 남은 아크의 범위 확장(`extended`), ② 새 아크 추가(`added`) 중 하나 이상. 새 아크는 `name`(1~30자)·`goal`(1~200자)을 필수로 갖는다. 새로 추가한 회차 21화 이상마다 새 주요 사건 3개 이상을 `addedEvents`에 제안한다(④ FR-114 "아크마다 사건 3개 이상" 기준과 맞춤).
  - **떡밥**: 기존 떡밥의 회수 회차 이동(`reschedule`)과 새 떡밥 제안(`addedForeshadowing`, 내용 1~200자·심는/회수 회차 ∈ [L+1, N])을 담을 수 있다. 새 떡밥 ID는 확정하지 않고 ④ 재구성 때 ④ 최대 ID+1부터 부여한다.
  - **결말**: `endingImpact`에 결말 방향을 유지하는지·바꾸는지 1~500자로 쓴다.
  - 위 규칙 위반은 출력 스키마 오류로 보고 재시도한다(재시도 횟수는 Step 10). 재시도 소진 시 TP-02.

**수용 기준**
- AC-311-1: L=40, 근거 ④ 아크 1(1~25)·아크 2(26~60)·아크 3(61~100), N=120 → 유효한 조정안 예: 아크 1 `unchanged_locked`, 아크 2 `unchanged`(26~60), 아크 3 `extended`(61~90), 아크 4 `added`(91~120).
- AC-311-2: LLM 출력이 아크 1 범위를 1~30으로 바꿈 → 조정안 저장 없이 재시도, 소진 시 `PlanRevision.status = failed`.

---

## 5. 줄이기

### FR-320 줄이기 흐름
- **우선순위**: MVP / **관련 전이**: TP-00 → TP-01 → TP-03, TE-19, TE-20, TD-15
- **사전 조건**: FR-303 가드 통과. 특히 **N ≥ L**(확정 회차 수 하한, 02 TP-00 ③). 모달은 N < L 입력 시 즉시 "확정된 회차(40화)보다 적게 줄일 수 없습니다"를 표시하고 버튼을 비활성화한다.
- **처리 단계**
  1. 모달에서 새 총 회차 입력 → 미리보기(FR-304)에 **미회수 떡밥 목록**(FR-321)과 회차 영향을 즉시 표시.
  2. "조정안 만들기" → TP-00(`kind = shrink`).
  3. 워커가 압축안 2~3개(FR-322)를 생성 → TP-01(`proposed`).
  4. 조정 전후 비교 화면(FR-352)에서 압축안을 카드로 나란히 비교하고 **1개를 선택**해 승인(FR-331). 선택 없이 승인하면 400.
  5. 승인 트랜잭션: `total_episodes = N`, 번호 > N인 `pending` 행 물리 삭제(TE-20), 번호 > N인 진행 중 회차 `discarded`(TE-19, N = L일 때만 발생), ④⑤ `stale`, 게이트 닫힘. `selectedOptionId` 저장.
  6. ④ 재구성(FR-341, 선택한 압축안이 지시 입력) → 승인 → ⑤ 재구성(FR-342) → 승인 → 게이트 열림.
- **사후 상태**: 회차 행은 1~N(`discarded` 행은 별도 보존), `PlanRevision.selectedOptionId` 기록, 떡밥 처리 결과는 재승인된 ④ 떡밥 목록에 반영.

**수용 기준**
- AC-320-1: total 100, L=40, 41화 `in_review`, N=60 승인(압축안 `opt-2` 선택) → 61~100화 `pending` 행 삭제, 41화 `in_review` 유지, ④⑤ `stale`, `selectedOptionId = "opt-2"`.
- AC-320-2: 같은 상황에서 N=40 승인 → 41화 `discarded`(04 FR-271), 42~100화 삭제.
- AC-320-3: 압축안 3개인 조정을 `selectedOptionId` 없이 승인 → 400 `VALIDATION_ERROR`(`field = selectedOptionId`), 상태 `proposed` 유지.

### FR-321 미회수 떡밥 목록
- **우선순위**: MVP
- **설명**:
  - **원천**: 조정 근거 ④(요청 시점 ④ 승인본)의 `떡밥 목록` 표 × 최신 `StoryState`(as_of = `storyStateAsOf`). 현황 파생 규칙은 04 FR-261과 같다.
  - **미회수 항목** = 현황이 `resolved`가 아닌 ④ 떡밥(`planned`, `planted`, `overdue_plant`, `overdue_resolve`). `orphaned`(④에 없는 ID)는 제외한다.
  - **영향 분류**(`impact`) — 위에서부터 첫 번째로 맞는 것:

| 코드값 | 라벨 | 조건 | 줄이기 조정안에서 처리 필수 |
|---|---|---|---|
| `resolve_out_of_range` | 회수 회차가 범위 밖 | 회수 예정 회차 > N | 예 |
| `plant_out_of_range` | 심는 회차가 범위 밖 | 아직 심지 않음(`planned`/`overdue_plant`) ∧ 심는 예정 회차 > N | 예 |
| `no_room` | 남은 구간 없음 | N = L ∧ 미회수 | 예 |
| `in_range` | 범위 안 | 그 밖 | 아니오(참고 표시) |

  - 항목 형식: `{ id, content, plantEpisode, resolveEpisode, status, actualPlantEpisode, impact }`.
  - **상태 기록 지연**: 최신 `StoryState.as_of_episode < L`(L화 요약·상태 기록 갱신 중 또는 실패, 04 FR-254)이면 목록 위에 "40화 상태 기록 갱신 전 기준(39화까지 반영)입니다."를 표시한다. 요청은 막지 않는다.
  - 표시: 미리보기·조정안·비교 화면 모두 같은 표. 열 = ID·떡밥·심음(실제/예정)·회수 예정·영향 배지. 정렬 = 영향(필수 처리 먼저) → 회수 예정 회차 오름차순.
  - 늘리기에서도 같은 목록을 참고용으로 계산해 보여 준다(모든 항목이 `in_range`).

**수용 기준**
- AC-321-1: `F-003` 심음 5화(planted), 회수 예정 80화, N=60 → `impact = resolve_out_of_range`.
- AC-321-2: `F-009` 심는 예정 70화(`planned`), 회수 예정 90화, N=60 → `resolve_out_of_range`(첫 번째 규칙 우선).
- AC-321-3: `F-002` `resolved` → 목록에 없음.
- AC-321-4: L=40, N=40, `F-004` planted → `no_room`.

### FR-322 압축안 형식·생성 규칙
- **우선순위**: MVP / **관련 전이**: TP-01
- **설명**:
  - **개수**: 줄이기 조정안은 압축안 **2개 이상 3개 이하**. 단 남은 구간이 빈 구간(N = L)이면 "L화에서 완결" **1개**만(D-75). 개수 위반은 출력 스키마 오류.
  - **`PlanRevisionOption` 형식**(늘리기 1안·압축안 공통):

| 필드 | 타입 | 제한 | 설명 |
|---|---|---|---|
| `id` | string | `opt-1`~`opt-3` | 워커가 부여 |
| `title` | string | 1~40자 | 예: "3부 통합 압축" |
| `summary` | string | 1~1,000자 | 압축(확장) 전략 설명 |
| `arcs` | array | 1개 이상 | `{ arc: 번호, name, before: {from,to} \| null, after: {from,to} \| null, change, goal?, note? }`. `change` ∈ `unchanged_locked`·`unchanged`·`extended`·`shortened`·`merged`·`removed`·`added`. `removed`는 `after = null`, `added`는 `before = null`, `merged`는 `note`에 합쳐진 아크 번호 |
| `removedEvents` | array | 0개 이상 | 빼는 ④ 주요 사건 `{ arc, text(≤200자), episode }` |
| `movedEvents` | array | 0개 이상 | 옮기는 사건 `{ text, fromEpisode, toEpisode }`. `toEpisode` ∈ [L+1, N] |
| `addedEvents` | array | 0개 이상 | 새 사건 `{ arc, text, episode }`(늘리기 주로 사용) |
| `foreshadowingActions` | array | 영향 떡밥 수 이상 | `{ id, action, plantEpisode?, resolveEpisode?, mergeWith?, note? }` |
| `addedForeshadowing` | array | 0~10개 | 새 떡밥 제안(FR-311) |
| `endingImpact` | string | 1~500자 | 결말 방향 유지/변경 설명 |
| `pros`, `cons` | string[] | 각 1~5개 × 1~100자 | 장단점 |

  - **떡밥 처리 방법**(`action`, D-77):

| 값 | 의미 | 허용 조건 | 필수 값 |
|---|---|---|---|
| `reschedule` | 회수(또는 심는) 회차를 남은 구간 안으로 옮김 | 남은 구간이 비어 있지 않음 | `resolveEpisode` ∈ [L+1, N]. 아직 안 심었으면 `plantEpisode` ∈ [L+1, `resolveEpisode`−1]도 필수 |
| `merge` | 다른 떡밥과 같은 회차에 함께 회수 | 대상 떡밥도 미회수이고 그 처리 결과 회수 회차 ∈ [L+1, N] | `mergeWith`(떡밥 ID), `resolveEpisode` = 대상의 회수 회차 |
| `drop` | 떡밥 목록에서 삭제 | 아직 심지 않은 떡밥(`planned`/`overdue_plant`)만 | — |
| `leave_unresolved` | 회수하지 않고 의도적으로 남김 | 이미 심은 떡밥(`planted`/`overdue_resolve`)만 | `note`(독자에게 열린 결말로 남기는 이유, 1~200자) |

  - **검증 규칙**(워커, 위반 시 출력 스키마 오류): ① `impact ≠ in_range`인 떡밥은 옵션마다 처리가 정확히 1개 ② 처리 값이 허용 조건·필수 값을 만족 ③ `arcs.after` 범위가 1~N을 빈틈·겹침 없이 덮음(N = L이면 1~L) ④ 확정 구간 아크 규칙(FR-311 아크 규칙과 같음) ⑤ 모든 회차 번호 ≤ N ⑥ 옵션 간 `title` 중복 없음.
  - **압축안 차별화 지침**(프롬프트, Step 11): 압축안끼리 압축 전략이 달라야 한다. 기본 3방향 = ① 남은 아크를 고르게 줄이기 ② 특정 아크 통째로 삭제·병합 ③ 서브플롯·떡밥 정리 위주. 사용자 `instruction`이 있으면 모든 안이 그 방향을 따르되 정도를 달리한다.
  - **빈 남은 구간 1안**: `arcs`는 L을 걸치는 아크의 끝을 L로 바꾸고 이후 아크는 `removed`. 떡밥 처리는 `drop` 또는 `leave_unresolved`만 가능. `endingImpact`에 "L화가 최종화가 된다"는 결말 정리 방향을 쓴다.
  - ④ 재구성 시 `leave_unresolved` 떡밥은 ④ 떡밥 목록의 회수 회차 칸에 `미회수`로 적는다. FR-114 구조 검사는 이 행에 경고를 내지만 경고는 승인을 막지 않는다(03 FR-110). 비교 화면은 이 떡밥을 "의도적 미회수"로 표시한다.

**수용 기준**
- AC-322-1: 영향 떡밥 3건, 압축안 2개 중 1개가 `F-009` 처리 누락 → 재시도, 소진 시 `failed`.
- AC-322-2: planted `F-003`에 `drop` → 출력 스키마 오류.
- AC-322-3: N = L = 40 → 압축안 1개, `foreshadowingActions`의 `action` ∈ {`drop`, `leave_unresolved`}.

---

## 6. 조정안 검토·승인·거절

### FR-330 조정안 생성 진행·취소·실패
- **우선순위**: MVP / **관련 전이**: TP-01, TP-02
- **설명**:
  - 진행 표시: SSE `job.progress` 단계 `preparing`(맥락 조립) → `generating`(LLM) → `validating`(출력 검증) → `saving`. 조정 이력·비교 화면과 보드 상단 배너("총 회차 조정안을 만드는 중입니다 · 취소")에 표시한다.
  - 취소: `POST …/jobs/{jobId}/cancel` → TP-02(`failed`, `jobs.status = canceled`).
  - 실패(재시도 소진·비재시도 오류): TP-02(`failed`), `PlanRevision.failure = { code, message }` 저장, 토스트 "조정안 생성에 실패했습니다" + "다시 요청"(같은 `newTotal`·`instruction`으로 모달을 미리 채워 연다).
  - `failed`는 종료 상태다. 다시 요청하면 새 `PlanRevision`이 생긴다.
  - 조정안 생성 중에도 문서·회차 작업은 막지 않는다. 단 ④⑤가 생성 중에 바뀌면 승인 시 TP-03 ④가 거절한다(FR-331).

**수용 기준**
- AC-330-1: `generating` 중 취소 → `status = failed`, `total_episodes`·회차 행·④⑤ 상태 불변, 새 요청 가능(202).

### FR-331 회차 조정 승인
- **우선순위**: MVP / **관련 전이**: TP-03, TD-15, TE-00, TE-19, TE-20
- **설명**:
  - 요청: `POST …/plan-revisions/{id}/approve` `{ selectedOptionId?: string, reason?: string }`.
    - `selectedOptionId`: `diff.options`가 2개 이상이면 필수이고 그 중 하나의 `id`여야 한다. 1개면 생략 가능(자동 선택), 되돌리기 조정(옵션 없음)이면 보내지 않는다. 위반 시 400 `VALIDATION_ERROR`.
    - `reason`: 선택, trim 후 0~2,000자. 회차 조정에는 저작권 검사가 없으므로 사유 필수 조건이 없다(02 6.4).
  - 가드(평가 순서): ① `G-NO-EPISODE-JOB` → 409 `EPISODE_JOB_RUNNING` ② ④⑤에 활성 작업 없음 → 409 `JOB_ALREADY_RUNNING` ③ `status = proposed` 아니면 409 `PLAN_REVISION_INVALID_TRANSITION` ④ `newTotal ≥ L`(재검사) → 422 `TOTAL_BELOW_LOCKED_COUNT` ⑤ ④⑤의 현재 `approved_version_id` = `basis` → 422 `PLAN_REVISION_OUTDATED` ⑥ **④⑤의 `status` ∈ {`approved`, `stale`}** → 422 `PLAN_REVISION_PREREQUISITE`(D-74).
    - 가드 ⑥은 02 TP-03에 없는 보완 가드다. ④가 `draft`(편집 저장됨)처럼 승인본은 그대로인데 상태가 `approved`/`stale`이 아니면 TD-15가 적용되지 않아(02 TD-15는 `approved`·`stale`에서만 정의) 옛 총 회차로 쓴 ④ 초안이 회차 조정을 거치지 않고 승인될 수 있다. 이를 막는다. 02 개정은 15장에서 인계한다.
    - ①~③의 순서는 02 1.3(활성 작업 → 상태)의 순서를 따른다.
  - 처리(한 트랜잭션, 02 TP-03·7.3):
    1. `Approval`(target=`plan_revision`, decision=`approve`, approver=소유자, reason) 생성.
    2. `PlanRevision`: `status = approved`, `approvedAt = now()`, `lockedCountAtApproval = L`, `selectedOptionId`.
    3. `Project.total_episodes = N`.
    4. 늘리기: (기존 최대 번호+1)~N화 `pending` 행 생성(TE-00). 줄이기: 번호 > N인 `pending` 행 삭제(TE-20), 번호 > N인 진행 중 회차 `discarded`(TE-19).
    5. ④⑤ → `stale`(TD-15, `stale_reason = plan_revision`, `stale_source = PlanRevision ID`).
    6. 커밋 후 SSE `entity.updated`(프로젝트·문서 ④⑤·영향 회차·조정).
  - 응답 `200`:
    ```json
    { "revision": { "id": "…", "status": "approved", "approvedAt": "…" },
      "impact": { "oldTotal": 100, "newTotal": 60, "lockedCount": 40,
                  "remainingRange": { "from": 41, "to": 60 },
                  "addedEpisodes": null, "deletedEpisodes": { "from": 61, "to": 100 },
                  "discardedEpisodes": [], "staleDocuments": ["arc_structure", "episode_outline"],
                  "writingGate": { "open": false } } }
    ```
  - **승인 버튼 비활성 이유**(02 6.3, 우선순위 순): "회차 생성 작업이 끝난 뒤 승인할 수 있습니다"(①) / "④·⑤ 생성 작업이 끝난 뒤 승인할 수 있습니다"(②) / "확정 회차 수(n화)보다 적게 줄일 수 없습니다"(④) / "조정안 작성 후 ④⑤가 바뀌었습니다. 새로 요청하세요"(⑤) / "④⑤가 수정 중입니다. 승인하거나 승인본으로 되돌린 뒤 승인하세요"(⑥) / "압축안을 하나 선택하세요"(선택 없음).
  - ⑤·⑥ 실패 시 화면은 "거절하고 다시 요청" 버튼을 함께 보여 준다(거절 → 같은 값으로 요청 모달 열기).
  - **승인 확인 모달**: "총 회차를 100화 → 60화로 바꿉니다. 61~100화 계획이 삭제되고, ④ 남은 구간(41~60화)과 ⑤를 다시 승인할 때까지 집필이 일시 정지됩니다." + FR-302-3의 확정 변화 안내(해당 시) + 폐기 회차 경고(해당 시).

**수용 기준**
- AC-331-1: 41화 `checking` 중 승인 → 409 `EPISODE_JOB_RUNNING`, 상태 `proposed` 유지.
- AC-331-2: 요청 후 ④가 새 버전으로 재승인됨 → 422 `PLAN_REVISION_OUTDATED`.
- AC-331-3: 요청 후 ④를 편집 저장해 `draft`(승인본 불변) → 422 `PLAN_REVISION_PREREQUISITE`.
- AC-331-4: 정상 승인 → `Approval`(target=`plan_revision`, decision=`approve`) 1건, `PlanRevision.approvedAt` 기록, ④⑤ `stale_source = PlanRevision ID`.
- AC-331-5: 옵션 1개(늘리기) 조정을 `selectedOptionId` 없이 승인 → 200, `selectedOptionId = "opt-1"`.

### FR-332 회차 조정 거절
- **우선순위**: MVP / **관련 전이**: TP-04
- **설명**: `POST …/plan-revisions/{id}/reject` `{ reason?: string }`(0~2,000자). 가드: `status = proposed`(아니면 409 `PLAN_REVISION_INVALID_TRANSITION`). 처리: `Approval`(target=`plan_revision`, decision=`reject`, reason), `status = rejected`, `rejectedAt`. 총 회차·문서·회차 변화 없음. 거절 뒤 바로 새 조정을 요청할 수 있다.

**수용 기준**
- AC-332-1: `proposed` 거절 → `rejected`, `Approval(decision=reject)` 1건, `total_episodes` 불변.
- AC-332-2: `approved` 조정 거절 요청 → 409 `PLAN_REVISION_INVALID_TRANSITION`.

---

## 7. 승인 후 재구성과 집필 중지

### FR-340 조정 후 집필 중지
- **우선순위**: MVP / **관련 전이**: TD-15, `G-GATE`(02 4장)
- **설명**:
  - 조정 승인 즉시 ④⑤가 `stale`이므로 집필 게이트가 닫힌다. 02 4.2의 게이트 필요 행위(비트 생성·승인, 본문 생성·재생성, 재검사, 확정)는 422 `WRITING_GATE_CLOSED`. 게이트가 필요 없는 행위(비트 편집, 본문 편집, 비트 다시 열기, 조회)는 허용한다.
  - 회차 목록·회차 에디터·문서 보드 상단 배너: "총 회차 조정(100화 → 120화) 반영 중 — ④ 남은 구간 재구성 → ⑤ 재구성 후 집필을 재개할 수 있습니다." + 다음 행동 버튼(④가 `stale`이면 "④ 재구성하기", ④ 승인 후 ⑤가 `stale`이면 "⑤ 재구성하기", 둘 다 검사·검토 중이면 해당 문서 링크).
  - 재승인 순서: ④ → ⑤(⑤는 ④에 의존, `G-DEPS`). ④⑤는 내용 유지 재확인 불가(TD-07, 422 `RECONFIRM_NOT_ALLOWED`)이고 새 버전이 필요하다(D-35).
  - ①②③⑥은 영향 없다. 조정 중 ①②③⑥을 바꾸면 일반 stale 규칙(02 3.2)이 함께 적용된다.

**수용 기준**
- AC-340-1: 조정 승인 직후 41화 `beats_draft`에서 비트 승인 → 422 `WRITING_GATE_CLOSED`. 비트 편집 저장 → 200.
- AC-340-2: ④ `stale`(`plan_revision`) 재확인 → 422 `RECONFIRM_NOT_ALLOWED`.

### FR-341 ④ 남은 구간 재구성
- **우선순위**: MVP / **관련 전이**: TD-01, TD-02, TD-03, TD-04, TD-11
- **설명**:
  - **진입**: ④ `stale_reason = plan_revision`이면 에디터의 "AI로 다시 생성" 버튼 라벨이 "남은 구간 재구성(41~60화)"으로 바뀐다. 요청 `POST …/documents/arc_structure/generate` `{ mode: "generate" }` — 서버가 `stale_source`의 `PlanRevision`을 찾아 payload에 `{ planRevisionId, lockedCount, remainingRange, selectedOptionId }`를 넣는다(03 FR-143). AI 수정 요청(`revise`)으로 요청해도 같은 payload가 붙는다.
  - **LLM 입력**(D-55에 추가, D-76): 기본 생성 맥락(프로젝트 설정 + ①②③ 승인본) + ④ 조정 근거 버전 전문 + 선택한 조정안(옵션 1개 전체) + L·N + 미회수 떡밥 목록 + (revise면) 지시문.
  - **확정 구간 보존 검사**(워커, 결정적): 생성 결과를 조정 근거 ④와 비교한다. 위반이 하나라도 있으면 출력 스키마 오류로 재시도하고, 소진 시 작업 실패(TD-04, 작업 오류 코드 `LOCKED_RANGE_MODIFIED`, 메시지 "확정 회차 범위의 구성을 유지하지 못했습니다. 다시 시도하거나 직접 편집하세요").

| 섹션(FR-114) | 보존 규칙 |
|---|---|
| `act_division` | 범위 끝 ≤ L인 아크 행은 아크 번호·이름·범위·핵심 목표 문자열이 그대로. L을 걸치는 아크는 번호·이름·시작 회차·핵심 목표 그대로(끝만 변경 가능, 끝 ≥ L). 전체 범위가 1~N을 덮음 |
| `major_events` | `(n화)` 표기 n ≤ L인 사건 줄은 그대로 남아 있어야 함(위치·문장 동일) |
| `twists` | 위치 ≤ L인 반전 줄은 그대로 |
| `ending_direction` | 제한 없음 |
| `foreshadowing_list` | 심는 회차 ≤ L인 행(이미 심음)은 ID·떡밥·심는 회차가 그대로이고 삭제 불가(회수 회차만 변경 가능, `미회수` 허용). 회수 회차 ≤ L인 행은 행 전체 그대로. 새 떡밥 ID는 기존 최대 ID+1부터 |

  - 비교 시 공백·줄바꿈은 03 FR-125 정규화 후 문자열로 비교한다.
  - **사람 편집**(TD-05)과 그 제출(TD-06)은 보존 규칙을 강제하지 않는다. 대신 같은 검사를 경고 `locked_range_modified`(위반 줄 목록)로 구조 경고에 추가해 에디터·제출 확인 모달에 표시한다("확정된 회차 범위의 구성이 바뀌었습니다: 아크 1 범위 1-25 → 1-30"). 경고는 제출·승인을 막지 않는다(03 FR-110 원칙).
  - 결과 버전은 일반 ④ 버전이다(`source = ai_generate`/`ai_revise`, `instruction`에 "회차 조정 {revisionId} 재구성" 기록). 이후 검사 → 승인(TD-11)은 03 FR-128·FR-130과 같다. 승인 시 내용이 바뀌었으므로 ⑤에 TD-13이 적용되지만 `plan_revision` 사유의 stale이라 `stale_reason`·`stale_source`(PlanRevision ID)는 그대로 유지되고(D-619, FR-350 결과 버전 기록 기준) 진행 중 회차는 TE-18로 `beats_draft`가 된다.

**수용 기준**
- AC-341-1: L=40, 근거 ④ 아크 1(1~25), 재구성 결과에서 아크 1 핵심 목표 문장이 바뀜 → 재시도, 소진 시 `jobs.status = failed`, 오류 코드 `LOCKED_RANGE_MODIFIED`, ④ 상태 `stale` 유지.
- AC-341-2: 사람이 ④에서 `F-001`(심음 3화) 행을 삭제하고 저장 → 200, 구조 경고에 `locked_range_modified` 포함, 제출 가능.
- AC-341-3: 정상 재구성 → ④ 새 버전 payload에 `planRevisionId`, 검사 통과 후 승인 → `PlanRevision.resultArcVersionId` = 이 버전.

### FR-342 ⑤ 남은 구간 재구성
- **우선순위**: MVP / **관련 전이**: TD-01, TD-02, TD-11
- **설명**:
  - **진입**: ⑤ `stale_reason = plan_revision`이고 ④가 `approved`일 때 "남은 구간 재구성(41~60화)". payload는 FR-341과 같은 형식.
  - **결정적 병합**(D-76): LLM은 남은 구간 (L+1)~N화 항목만 생성한다(아크 단위 분할 생성, 03 FR-115·Step 10). 워커가 최종 버전을 다음 순서로 조립한다.
    1. ⑤ 조정 근거 버전(정확히는 ⑤의 현재 `approved_version_id`)의 `### 1화` ~ `### L화` 항목 원문 그대로
    2. LLM이 만든 `### (L+1)화` ~ `### N화` 항목
    3. N화보다 큰 번호 항목은 버림
  - LLM 입력: ④ 새 승인본, ⑤ L−2~L화 항목(연결용, 최대 3개), 남은 구간 회차의 이전 ⑤ 항목(참고), 선택한 조정안, 최신 `StoryState` 떡밥 상태.
  - 빈 남은 구간(N = L): LLM을 호출하지 않고 1~L화 항목만 남긴 버전을 바로 만든다(`source = ai_generate`, `model = null`, `instruction = "회차 조정 {id}: L화 이후 항목 삭제"`).
  - L = 0이면 1~N화 전체를 생성한다.
  - 사람 편집으로 ⑤ 1~L화 항목을 바꾸면 FR-341과 같은 경고 `locked_range_modified`를 표시한다.
  - 승인 후 6종이 모두 `approved`이면 게이트가 열리고 배너가 사라진다. `PlanRevision.resultOutlineVersionId` 기록.

**수용 기준**
- AC-342-1: L=40, N=60 재구성 → 새 ⑤ 버전의 `### 1화`~`### 40화` 블록이 근거 버전과 바이트 동일, `### 41화`~`### 60화` 존재, `### 61화` 이후 없음.
- AC-342-2: N = L = 40 → LLM 호출 0회, 1~40화 항목만 있는 버전 생성 후 `copyright_check`.

### FR-343 생성 중·검토 중 회차 처리
- **우선순위**: MVP / **관련 전이**: `G-NO-EPISODE-JOB`, TE-18, TE-19, TE-20
- **설명**: 진행 중 회차((L+1)화)의 상태별 동작. "조정 중"은 `PlanRevision`이 `generating`/`proposed`인 기간이다.

| 진행 중 회차 상태 | 조정 요청(TP-00) | 조정 중 회차 작업 | 조정 승인(TP-03) | 승인 직후 | ④⑤ 재승인 시 |
|---|---|---|---|---|---|
| `generating`, `checking`(작업 실행 중) | 허용 | 계속 진행. 결과는 정상 저장(`checking`/`in_review`/`blocked`/`editing`) | **거절** 409 `EPISODE_JOB_RUNNING`(작업 끝난 뒤 다시 승인) | (발생 불가) | — |
| `beats_draft`, `beats_approved` | 허용 | 계속 가능(게이트 열려 있음) | 허용 | 번호 ≤ N: 상태 유지 / 번호 > N(N = L): `discarded` | ④ 새 내용 승인 시 `beats_approved`는 `beats_draft`(TE-18), `beats_draft`는 그대로 + 리셋 배너(04 FR-270) |
| `in_review`, `editing`, `blocked`(검토 중) | 허용 | 계속 가능. **확정하면 L이 1 늘어남**(FR-302-3) | 허용 | 번호 ≤ N: 상태 유지(게이트 닫혀 확정·재검사 불가, 본문 편집은 가능) / 번호 > N: `discarded` | ④ 새 내용 승인 시 `beats_draft`(TE-18). 기존 본문 버전은 이력으로 보존 |
| 진행 중 회차 없음(다음 회차 `pending`) | 허용 | — | 허용 | 번호 > N이면 행 삭제(TE-20) | — |

  - **검토 중 회차를 끝내고 조정할지 안내**: 승인 확인 모달에서 진행 중 회차가 `in_review`이고 번호 ≤ N이면 "41화가 검토 대기 중입니다. 지금 승인하면 ④ 재승인 시 41화 비트부터 다시 확인해야 합니다. 41화를 먼저 확정하려면 취소하세요."를 표시한다.
  - **폐기 회차**: `discarded` 회차는 비트·본문 버전·검사 보고서·`Approval`을 보존하고 읽기 전용이다(04 FR-271). 되돌리기(FR-361)로 총 회차를 다시 늘려도 `discarded` 회차는 되살아나지 않는다.

**수용 기준**
- AC-343-1: 41화 `generating` → 조정 요청 202, 승인 409 `EPISODE_JOB_RUNNING`, 작업 완료 후(`in_review`) 승인 200.
- AC-343-2: 41화 `in_review`, N=60 승인 → 41화 `in_review` 유지, 확정 요청 422 `WRITING_GATE_CLOSED`, 본문 편집 200(`editing`).
- AC-343-3: 이어서 ④ 재구성본 승인 → 41화 `beats_draft`, `resetReason.documents = ["arc_structure"]`.

---

## 8. 조정 기록과 비교

### FR-350 PlanRevision 기록
- **우선순위**: MVP / **관련 전이**: TP-00~TP-05
- **설명**: 회차 조정 1건 = `PlanRevision` 1행. 상태·종료 시각·결과 버전 외에는 생성 후 바꾸지 않고, 삭제 경로를 두지 않는다(증빙). 물리 컬럼은 Step 8이 확정한다.

| 필드(가칭) | 값 | 기록 시점 |
|---|---|---|
| `id`, `projectId` | — | TP-00/TP-05 |
| `status` | `generating`·`proposed`·`approved`·`rejected`·`failed`(02 9.1) | 전이마다 |
| `kind` | `extend` \| `shrink` | 생성 |
| `oldTotal`, `newTotal` | 이전/이후 총 회차 | 생성 |
| `instruction` | 조정 방향 메모(없으면 null) | 생성 |
| `lockedCountAtRequest`, `lockedCountAtApproval` | FR-302 | 생성 / TP-03 |
| `storyStateAsOf` | 미회수 떡밥 계산에 쓴 상태 기록 시점 | 생성 |
| `basis` | `{ arcStructureVersionId, episodeOutlineVersionId }`(조정 근거 버전) | 생성 |
| `diff` | 아래 `PlanRevisionDiff` JSON | TP-01 / TP-05 |
| `selectedOptionId` | 선택한 옵션 | TP-03 |
| `revertsRevisionId` | 되돌린 조정 ID(되돌리기만) | TP-05 |
| `resultArcVersionId`, `resultOutlineVersionId` | 조정 결과 버전. ④/⑤가 `stale_source` = 이 조정인 상태에서 TD-11로 승인될 때 그 승인 트랜잭션에서 기록 | TD-11 |
| `jobId`, `model` | 조정안 생성 작업·실제 응답 모델(되돌리기는 null) | TP-00 / TP-01 |
| `failure` | `{ code, message }` | TP-02 |
| `createdAt`, `approvedAt`, `rejectedAt` | 시각 | 전이마다 |

  - **`PlanRevisionDiff` 형식**:
    ```json
    { "source": "ai",                         // ai | revert
      "kind": "shrink", "oldTotal": 100, "newTotal": 60, "lockedCount": 40,
      "remainingRange": { "from": 41, "to": 60 },   // 빈 구간이면 null
      "unresolvedForeshadowing": [ { "id": "F-003", "content": "…", "plantEpisode": 5,
          "resolveEpisode": 80, "status": "planted", "actualPlantEpisode": 5,
          "impact": "resolve_out_of_range" } ],
      "options": [ /* PlanRevisionOption, FR-322 */ ],
      "revertBasis": null }                    // 되돌리기: { arcStructureVersionId, episodeOutlineVersionId }
    ```
  - 승인·거절 기록은 `Approval`(target=`plan_revision`)에 있고 `PlanRevision`과 1:1(종료 상태가 `approved`/`rejected`일 때)이다.
  - `failed`·`rejected` 조정도 보존하며 이력 목록에 표시한다.
  - 검토 기록 내보내기(D-18, Step 7)는 `PlanRevision`과 연결 `Approval`을 포함한다.

**수용 기준**
- AC-350-1: `plan_revisions` 리포지토리에 delete 함수가 없고, update 함수는 `status`·`approvedAt`·`rejectedAt`·`lockedCountAtApproval`·`selectedOptionId`·`diff`(TP-01 1회)·`failure`·`result*VersionId`·`model`·`inputFilterResult`·`failedAt`(`model`·`input_filter_result`·`failed_at` 컬럼, 07 9.2)만 바꾼다(코드 리뷰·단위 테스트). 이 밖의 컬럼 변경과 삭제는 DB 트리거 `plan_revisions_guard`(07 9.2)가 거부한다.
- AC-350-2: ④ 재구성본 승인 → `resultArcVersionId` 기록. 이후 ④를 다른 이유로 다시 승인해도(`stale_source` ≠ 이 조정) 값이 바뀌지 않는다.

### FR-351 회차 조정 이력 목록
- **우선순위**: MVP
- **설명**: `GET …/plan-revisions?status=` — 프로젝트 "총 회차 조정" 탭. 행 = 요청 시각(최신순), "100화 → 120화(+20)", `kind` 라벨(늘리기/줄이기/되돌리기), 상태 배지, 선택한 압축안 제목, 승인/거절 시각, 사유. 행 클릭 → 비교 화면(FR-352). 최신 승인 조정 행에만 "되돌리기" 버튼(FR-360). 페이지 크기 20.

**수용 기준**
- AC-351-1: 조정 3건(approved, rejected, failed) → 3행 최신순, `?status=approved` → 1행.

### FR-352 조정 전후 비교 화면
- **우선순위**: MVP
- **설명**: `PlanRevision` 상세 화면. 상태가 `proposed`면 검토·승인 화면을 겸한다.
  1. **요약 헤더**: "총 회차 100화 → 60화(−40) · 줄이기 · 승인 대기", 요청·승인 시각, 확정 회차 수(요청 시/승인 시), 조정 방향 메모.
  2. **회차 구간 막대**: 전/후 두 줄. 확정 구간(회색), 남은 구간(파랑), 삭제 구간(빨강 빗금), 추가 구간(초록)을 회차 번호 눈금과 함께 표시.
  3. **옵션 카드**: 옵션마다 제목·요약·장단점·결말 영향. 줄이기 `proposed`면 라디오 선택, 승인 후에는 선택한 안만 강조.
  4. **아크 비교 표**: 행 = 아크, 열 = 이전 범위 / 이후 범위 / 변화 배지(`change` 라벨: 확정 유지·유지·확장·축소·병합·삭제·추가) / 메모. 선택한 옵션 기준.
  5. **떡밥 비교 표**: FR-321 목록 + 선택 옵션의 처리(재배치 "80화 → 58화"·병합 "F-005와 함께"·삭제·의도적 미회수).
  6. **문서 diff 탭**: "④ 전체 구성"·"⑤ 회차별 아웃라인" 탭. 왼쪽 = 조정 근거 버전(`basis`), 오른쪽 = 조정 결과 버전. 결과 버전이 아직 없으면 "재구성 대기 — ④를 다시 승인하면 비교할 수 있습니다"와 ④ 에디터 링크. diff 표시는 FR-372.
  7. **회차 영향**: 추가 회차 범위, 삭제 회차 범위, 폐기 회차 링크(읽기 전용 에디터).
  8. **되돌리기 조정**이면 "조정 #12를 되돌리는 조정입니다" 링크와, 6번 탭에서 오른쪽 기본값을 `revertBasis` 버전(복원 목표)으로 보여 준다.
- `proposed` 상태 하단 버튼: "거절"·"승인"(FR-331 비활성 규칙).

**수용 기준**
- AC-352-1: 승인 후 ④만 재승인된 조정 → ④ 탭 diff 표시, ⑤ 탭 "재구성 대기".
- AC-352-2: 줄이기 `proposed`, 옵션 3개 → 라디오 미선택 시 "승인" 비활성, 이유 "압축안을 하나 선택하세요".

---

## 9. 되돌리기(롤백)

### FR-360 되돌리기 요청
- **우선순위**: MVP / **관련 전이**: TP-05
- **설명**: 승인된 조정 R을 되돌리는 것은 R을 바꾸는 것이 아니라 **R.oldTotal로 돌아가는 새 조정**을 만드는 것이다(02 7.1).
  - 요청: `POST …/plan-revisions/{R}/revert` `{ instruction?: string }`(0~2,000자, 이력 표시용. LLM에 쓰지 않음).
  - 가드(평가 순서, D-78): ① R 존재·소유자 → 404 `PLAN_REVISION_NOT_FOUND` ② R.status = `approved` → 아니면 409 `PLAN_REVISION_INVALID_TRANSITION` ③ **R이 프로젝트의 가장 최근 승인 조정**(`approvedAt` 최대) → 아니면 409 `PLAN_REVISION_NOT_LATEST`(`details.latestRevisionId`) ④ 02 TP-00 ②~⑤를 new_total = R.oldTotal로 평가: `R.oldTotal ≠ total_episodes`(422 `TOTAL_UNCHANGED`) → `R.oldTotal ≥ L`(422 `TOTAL_BELOW_LOCKED_COUNT`) → 진행 중 조정 없음(409 `PLAN_REVISION_IN_PROGRESS`) → ④⑤ 모두 `approved`(422 `PLAN_REVISION_PREREQUISITE`).
  - 처리(한 트랜잭션, LLM 없음): 새 `PlanRevision`(`status = proposed`, `revertsRevisionId = R`, `oldTotal = total_episodes`, `newTotal = R.oldTotal`, `kind` = 크기 비교로 결정, `lockedCountAtRequest = L`, `basis` = ④⑤ 현재 승인 버전), `diff`(`source = revert`, `options = []`, `revertBasis = R.basis`, `unresolvedForeshadowing`은 FR-321로 계산, `remainingRange`). `201 { revisionId }`.
  - 승인·거절은 FR-331·FR-332와 같다(`selectedOptionId` 없음). 승인 시 회차 행 처리·④⑤ stale도 같다.
  - **되돌리기의 되돌리기**: 되돌리기 조정 R′도 승인되면 최신 승인 조정이므로 다시 되돌릴 수 있다(결과적으로 R을 다시 적용).
  - **조정 직후 되돌리기 제한**: R 승인 직후에는 ④⑤가 `stale`이라 가드 ④(④⑤ `approved`)에 걸린다. 화면은 "되돌리려면 먼저 ④⑤를 현재 총 회차 기준으로 재승인해야 합니다"를 표시한다. 재승인 없이 곧바로 원래 계획으로 돌아가고 싶다면 ④⑤를 조정 근거 버전으로 되돌리기(TD-05)한 뒤 승인할 수 있지만 총 회차는 R.newTotal 그대로이므로, 화면은 이 경로 대신 "재승인 후 되돌리기"를 권장한다(02 TP-05 가드를 그대로 따른다).

**수용 기준**
- AC-360-1: R(100→120) approved, ④⑤ 재승인 완료, L=50 → revert 201, 새 조정 `proposed`, `newTotal = 100`, `revertsRevisionId = R`.
- AC-360-2: R 이후 R2가 승인됨 → R revert 409 `PLAN_REVISION_NOT_LATEST`.
- AC-360-3: R 승인 직후(④⑤ `stale`) → 422 `PLAN_REVISION_PREREQUISITE`.

### FR-361 되돌리기 승인 후 ④⑤ 복원
- **우선순위**: MVP / **관련 전이**: TP-03, TD-05(`reverted`), TD-01
- **설명**: 되돌리기 조정 R′ 승인 후 ④⑤는 일반 조정처럼 `stale`(`plan_revision`)이다. 에디터는 "AI로 남은 구간 재구성"과 함께 아래 **복원** 버튼을 제공한다. 복원 버튼은 새 버전을 만들 뿐 검사·승인을 생략하지 않는다(제출 → 저작권 검사 → 승인).
  - **L₀** = R.`lockedCountAtApproval`(R 승인 시점 확정 수), **L** = 현재 확정 수.

| 문서 | 버튼 | 활성 조건 | 처리 |
|---|---|---|---|
| ④ | "조정 전 승인본(vX)으로 복원" | L = L₀(R 승인 후 확정된 회차 없음) | `revertBasis.arcStructureVersionId`로 TD-05 되돌리기(`source = revert`). 내용이 R 이전 승인본과 같다 |
| ④ | (비활성 이유) | L > L₀ | "조정 후 {L₀+1}~{L}화가 확정되어 조정 전 구성을 그대로 쓸 수 없습니다. 'AI로 남은 구간 재구성'을 쓰세요(조정 전 구성을 참고 입력으로 넣습니다)." |
| ⑤ | "조정 전 아웃라인 기준 복원" | ④가 `approved` | 결정적 병합: 현재 ⑤ 승인본의 1~L화 항목 + `revertBasis.episodeOutlineVersionId`의 (L+1)~R.oldTotal화 항목. 새 버전 `source = revert`, `revertedFromVersionId = revertBasis.episodeOutlineVersionId`, `createdBy` = 원본 버전 값(D-54). L = L₀이면 결과가 R 이전 ⑤ 승인본과 같다 |

  - L > L₀에서 ④ AI 재구성을 요청하면 FR-341 입력에 `revertBasis` ④ 전문을 "복원 목표 참고"로 추가한다.
  - 복원 버전에도 FR-341의 `locked_range_modified` 경고 검사를 적용한다(L = L₀이면 위반이 없다).
  - 복원본 승인 후 `PlanRevision`(R′)의 `result*VersionId`가 기록된다(FR-350).

**수용 기준**
- AC-361-1: R(100→120) 승인 시 L₀=40, 재승인·되돌리기 승인까지 확정 없음(L=40) → ④ 복원 버튼 활성, 실행 시 ④ 새 버전 `contentHash` = R 이전 ④ 승인본 해시, 상태 `draft`.
- AC-361-2: 같은 흐름에서 그 사이 41~45화 확정(L=45) → ④ 복원 버튼 비활성(이유 문구), ⑤ 복원 결과의 1~45화 항목 = 현재 ⑤ 승인본, 46~100화 = R 이전 ⑤의 46~100화.

### FR-362 롤백 불가 상황
- **우선순위**: MVP / **관련 전이**: TP-05 가드
- **설명**: 아래 경우 되돌리기 버튼을 비활성화하고 이유를 표시한다. 서버는 FR-360 가드로 같은 조건을 거절한다.

| 상황 | 에러 | 화면 문구 |
|---|---|---|
| R이 `generating`/`proposed`/`rejected`/`failed` | 409 `PLAN_REVISION_INVALID_TRANSITION` | (버튼 없음) |
| R 뒤에 다른 조정이 승인됨 | 409 `PLAN_REVISION_NOT_LATEST` | "가장 최근 조정(#14)만 되돌릴 수 있습니다." |
| 확정 회차 수 > R.oldTotal (예: 100→120 뒤 105화까지 확정) | 422 `TOTAL_BELOW_LOCKED_COUNT` | "이미 105화까지 확정되어 100화로 되돌릴 수 없습니다." |
| 진행 중 조정 있음 | 409 `PLAN_REVISION_IN_PROGRESS` | "진행 중인 조정을 먼저 승인하거나 거절하세요." |
| ④⑤ 중 `approved`가 아닌 문서 있음 | 422 `PLAN_REVISION_PREREQUISITE` | "④⑤를 승인한 뒤 되돌릴 수 있습니다." |
| 보관된 프로젝트 | 409 `PROJECT_ARCHIVED` | (읽기 전용) |

- **되돌리기로 복구되지 않는 것**(롤백 범위 밖, 화면 안내 문구로 명시): ① `discarded` 회차(종료 상태, 02 5.1) — 총 회차가 다시 늘면 같은 번호는 새 `pending` 행으로 생기고 폐기 회차 내용은 읽기 전용 에디터에서 복사해 쓸 수 있다 ② 확정 회차(A-4) ③ 이미 생성된 `CopyrightReport`·`Approval`·버전(append-only) ④ R과 무관하게 바뀐 ①②③⑥.

**수용 기준**
- AC-362-1: R(100→120) 뒤 L=105 → revert 422 `TOTAL_BELOW_LOCKED_COUNT`, 이력 화면 버튼 비활성 + 문구.
- AC-362-2: R(100→40, 41화 `discarded`) 되돌리기 승인(40→100) → 41~100화 `pending` 새 행 생성, 기존 41화 `discarded` 행 보존(같은 번호 2행, 기본 목록에는 `pending` 행만 표시).

---

## 10. 버전 관리 일반

### FR-370 버전 공통 규칙
- **우선순위**: MVP / **관련 전이**: TD-02, TD-03, TD-05, TE-02, TE-05, TE-09, TE-14
- **설명**: 버전을 갖는 대상은 3종이다. `PlanRevision`은 버전이 아니라 조정 기록이며, 조정 전후 비교는 ④⑤ 버전으로 한다(FR-352).

| 대상 | 버전 엔터티(가칭) | 버전 생성 경로 | 되돌리기 | 정의 FR |
|---|---|---|---|---|
| 기획 문서 | `DocumentVersion` | AI 생성·AI 수정·직접 편집·되돌리기·FR-342/361 병합 | 있음(TD-05, `draft`) | 03 FR-125·FR-126 |
| 회차 비트 | `EpisodeBeatsVersion` | AI 생성·직접 편집 | MVP 없음(재생성·편집으로 대체) | 04 FR-210~FR-212 |
| 회차 본문 | `EpisodeVersion` | AI 생성·전체/비트 재생성·직접 편집·되돌리기 | 있음(TE-14, `editing`, 구간 수 일치 필요) | 04 FR-222·FR-245 |

  **공통 규칙**
  1. **append-only**: 버전은 만든 뒤 내용·메타데이터를 바꾸지 않고 삭제하지 않는다. 리포지토리에 update·delete 함수를 두지 않는다(`01-architecture` 7.7). 프로젝트 보관(03 FR-108)·회차 폐기(TE-19)·`pending` 행 삭제(TE-20, 버전 없음)에도 버전은 남는다.
  2. **번호**: 대상별 `versionNo`가 1부터 1씩 증가. 화면 표기 "v3". 버전 번호는 재사용하지 않는다.
  3. **공통 필드**: `versionNo`, 내용(문서 `content`, 비트 JSON 배열, 본문 `segments`), `contentHash`(SHA-256 hex, 비트는 정규화 JSON 직렬화의 해시), `createdBy`(`ai`|`human`, D-14), `source`, `instruction`, `revertedFromVersionId`, `jobId`·`model`(AI만), `createdAt`.
  4. **변경 없음**: 정규화 후 해시가 현재 버전과 같은 저장·되돌리기는 버전을 만들지 않고 `200 { changed: false }`(D-53).
  5. **되돌리기 = 복제**: 이전 버전 내용을 복제한 새 버전(`source = revert`, `revertedFromVersionId`, `createdBy` = 원본 값, D-54). 과거 버전을 "현재"로 가리키게 바꾸지 않는다.
  6. **참조 무결성**: `Approval`·`CopyrightReport`·`ConsistencyCheckResult`·`EpisodeSummary`·`PlanRevision.basis`가 가리키는 버전은 항상 조회 가능해야 한다.
  7. **배지**: 버전 목록에 "현재"(`current_version_id`), "승인본"(문서 `approved_version_id`)/"확정본"(회차 `locked_version_id`), "조정 근거"(어떤 `PlanRevision.basis`에 쓰인 ④⑤ 버전), "조정 결과"(`result*VersionId`) 배지를 표시한다.
  8. **사람 수정 비율 원천**: 모든 버전의 `createdBy`와 원문으로 2단계 산출이 가능해야 한다(D-14). 산출 화면은 2단계.

**수용 기준**
- AC-370-1: `document_versions`·`episode_beats_versions`·`episode_versions` 리포지토리에 update/delete 함수가 없다.
- AC-370-2: 41화 `discarded` 후 41화(폐기 행) 버전 목록 조회 → 폐기 전 버전 전부 반환.
- AC-370-3: ④ 버전 목록에서 R.basis 버전에 "조정 근거", R.resultArcVersionId 버전에 "조정 결과" 배지.

### FR-371 두 버전 diff 계산
- **우선순위**: MVP
- **설명**: 같은 대상의 **임의 두 버전**만 비교한다. 3개 이상 동시 비교는 2단계(D-13).
  - **계산 위치**: 브라우저에서 `src/lib/diff.ts`(jsdiff 래퍼, `01-architecture` 4장)로 계산한다. 서버는 두 버전 원문을 돌려주는 조회 API만 제공한다: `GET …/documents/{docType}/versions/{versionId}`, `GET …/episodes/{n}/body/versions/{versionId}`, `GET …/episodes/{n}/beats/versions/{versionId}`(D-79).
  - **입력 검증**: 두 버전 ID가 같으면 화면에서 비교 버튼 비활성("서로 다른 두 버전을 선택하세요"). 다른 대상(다른 문서 type·다른 회차·다른 프로젝트)의 버전 ID → 조회 API가 404 `DOCUMENT_VERSION_NOT_FOUND`/`EPISODE_VERSION_NOT_FOUND`. 폐기 회차는 `episodeId`로 조회한다(04 1.2-3).
  - **방향**: 선택 순서와 무관하게 `versionNo`가 작은 쪽을 왼쪽(이전), 큰 쪽을 오른쪽(이후)에 둔다.
  - **대상별 알고리즘**:

| 대상 | 비교 단위 | 방법 |
|---|---|---|
| 문서(Markdown) | 줄 | 줄 단위 비교(줄바꿈 `\n` 정규화 후 줄 배열을 jsdiff `diffArrays`로 비교, 공백 무시는 줄 비교 함수로 처리, D-719). 짝지어진 변경 줄(변경 블록의 삭제·추가 줄 수가 같을 때 k번째끼리, D-719)은 각 줄 2,000자 이하일 때 `diffChars`로 줄 안 변경 글자를 강조 |
| 회차 본문 | 비트 구간 → 문장 | 두 버전 구간 수가 같으면 구간 k끼리 비교해 "비트 k" 머리글로 묶어 표시. 다르면 전문(`body`) 비교. 구간·전문 안에서는 문단(`\n`) 단위 줄 비교 + 짝 줄 `diffChars` |
| 회차 비트 | 비트 필드 | 구조 비교. 비트는 `index`로 짝짓고, 필드(`title`·`purpose`·`characters`·`summary`·`location`·`timeHint`·`targetChars`·`foreshadowing`)별로 `변경 전 → 변경 후`를 표시. 추가·삭제된 비트는 통째로 표시 |

  - **공백 무시** 옵션: 켜면 줄 앞뒤 공백과 연속 공백을 1개로 정규화한 뒤 비교한다(기본 꺼짐).
  - **통계**: 추가 글자 수·삭제 글자 수(`char_count`, 00-overview 7.3 기준)와 바뀐 줄 수를 계산한다. 예: "+1,204자 / −388자 · 37줄 변경".
  - **성능 한도**: jsdiff `timeout` 옵션 2,000ms. 시간 초과 시 줄 안 강조 없이 줄 단위만 다시 계산하고(시간 한도 2,000ms), 그래도 초과하면 "차이가 너무 커서 비교를 표시할 수 없습니다"와 두 버전 원문을 나란히(정렬 없이) 표시한다. 최대 입력은 문서 200,000자×2, 본문 30,000자×2(02 TD-05·TE-14 상한).

**수용 기준**
- AC-371-1: ② v5와 v2를 이 순서로 선택 → 왼쪽 v2, 오른쪽 v5.
- AC-371-2: ③ 버전 ID와 ② 버전 ID를 ② 비교 화면에 넣어 조회 → 404 `DOCUMENT_VERSION_NOT_FOUND`.
- AC-371-3: 본문 v1·v2(구간 4개씩), 비트 2 구간만 다름 → "비트 2" 묶음에만 변경 표시, 통계의 추가·삭제 글자 수 = 비트 2 구간 차이.
- AC-371-4: 비트 v1(4개)·v2(5개, 3번 뒤 1개 추가) → 비트 4 이후 필드 변경이 아니라 index 기준 짝짓기 결과로 표시(index 5 "추가").

### FR-372 diff 표시 화면
- **우선순위**: MVP
- **설명**: 공용 컴포넌트 `version-diff.tsx`(`01-architecture` 4장).
  - **보기 방식**: "나란히"(기본, 화면 너비 1,280px 이상) / "한 줄"(너비 1,280px 미만 기본). 토글로 바꾸며 선택은 브라우저 저장소에 기억.
  - **색**: 추가 초록 배경, 삭제 빨강 배경 + 취소선, 줄 안 변경 글자는 진한 색. 색만으로 구분하지 않도록 줄 앞에 `+`/`−` 표시(접근성).
  - **접기**: 변경 없는 줄이 연속 7줄 이상이면 앞뒤 3줄만 남기고 "변경 없는 n줄 펼치기"로 접는다. 문서 처음·끝에 맞닿은 구간은 변경 쪽 3줄만 남기고, 변경이 하나도 없으면 접지 않는다(D-719).
  - **이동**: "이전 변경"/"다음 변경" 버튼(단축키 `[` / `]`), 변경 블록 수 표시("변경 12곳 중 3").
  - **머리글**: 각 쪽에 `v2 · AI 생성 · 2026-12-20 14:03 · 5,812자` 형식(버전 번호·`source` 라벨·`createdAt`·`charCount`)과 배지(FR-370-7).
  - **동작**: 비교 화면에서 오른쪽 버전이 현재 버전이 아니면 "이 버전으로 되돌리기" 버튼을 표시(되돌리기 가능한 대상만, 03 FR-126·04 FR-245 규칙). 비트 diff에는 되돌리기 버튼이 없다.
  - 문서 diff는 Markdown 원문 기준이다(렌더링 결과 비교 아님).

**수용 기준**
- AC-372-1: 변경 없는 줄 10줄 연속 → 앞 3줄·뒤 3줄 표시, "변경 없는 4줄 펼치기".
- AC-372-2: 너비 1,024px에서 처음 열면 "한 줄" 보기.

### FR-373 diff 진입점
- **우선순위**: MVP
- **설명**: 다른 FR이 "diff를 연다"고 한 곳의 비교 대상 버전을 정한다.

| 진입점 | 왼쪽(이전) | 오른쪽(이후) | 출처 FR |
|---|---|---|---|
| 문서 버전 탭 "비교" | 사용자 선택 1 | 사용자 선택 2 | 03 FR-126 |
| AI 수정 요청 말풍선 "변경 보기" | 결과 버전의 직전 버전(`versionNo − 1`) | 결과 버전 | 03 FR-122 |
| stale "무엇이 바뀌었나"(`upstream_changed`) | `stale_source` 문서의, 이 문서 `basis`에 기록된 버전 | `stale_source` 문서의 현재 승인 버전 | 03 FR-141 |
| 문서 "승인본과 비교"(현재 버전 ≠ 승인본일 때 에디터 상단에 표시, 이 문서에서 추가) | 현재 `approved_version_id` | 현재 버전 | 03 FR-152 에디터 |
| 회차 본문 버전 탭 "비교" | 사용자 선택 1 | 사용자 선택 2 | 04 FR-245 |
| 회차 비트 "이전 비트와 비교" | 직전 비트 버전 | 현재 비트 버전 | 04 FR-212 |
| 회차 리셋 배너 "무엇이 바뀌었나" | 변경 문서의, 이 회차 현재 비트 버전 근거(`basisSnapshot`)에 기록된 버전 | 변경 문서의 현재 승인 버전 | 04 FR-270 |
| 조정 비교 "④/⑤ 탭" | `PlanRevision.basis` 버전 | `result*VersionId`(없으면 "재구성 대기") | FR-352 |
| 되돌리기 조정 비교 | 현재 ④⑤ 승인 버전 | `revertBasis` 버전(복원 목표) | FR-352-8 |

- 진입점의 두 버전이 같으면(예: 근거 버전 = 현재 승인 버전) diff 대신 "바뀐 내용이 없습니다"를 표시한다.

**수용 기준**
- AC-373-1: ③ `stale`(source=②, ③ basis의 ② = v2, ② 현재 승인 = v4) → "무엇이 바뀌었나" = ② v2 ↔ v4.
- AC-373-2: ④ v6이 AI 수정 결과 → "변경 보기" = ④ v5 ↔ v6.

---

## 11. KPI-6 측정 정의 재검토 (D-43 인계)

00-overview KPI-6 "확정 후 설정 충돌 발견율"의 두 번째 조건 "사용자가 '설정 오류' 사유로 **다음 버전을 만든** 회차"는 MVP에 잠금 해제가 없어(D-43, 04 FR-251) 확정 회차에 다음 버전이 생기지 않으므로 측정할 수 없다. MVP 측정 정의를 다음으로 바꾼다(D-80).

- **MVP 정의**: 확정 회차 중, **이후 회차의 일관성 검사 지적**(`ConsistencyFinding`의 `evidence.source = "episode"`이고 `evidence.ref`가 그 회차를 가리키며 `severity ∈ {high, medium}`)이 1건 이상 있는 회차의 비율. 같은 회차가 여러 번 지적돼도 1회로 센다. 분모는 측정 시점의 `locked` 회차 수. 목표치 ≤ 5%는 그대로.
- **보조 지표(참고, 목표 없음)**: 확정 회차가 있는 상태에서 ②③④가 새 내용으로 승인된 횟수 중 문서 승인 사유(`Approval.reason`)에 "설정 오류"가 포함된 비율. 확정 후 오류를 설정 문서 수정으로 처리하라는 안내(D-69)의 사용 빈도를 본다.
- 잠금 해제(2단계 후보, D-69)가 도입되면 원래 두 번째 조건을 복원한다.
- 00-overview 개정과 Step 15 측정 쿼리는 15장 인계.

---

## 12. 추적 표

### 12.1 기획안 4.3 문장 → FR 매핑
기획안 원문이 저장소에 없으므로 4.3의 문장은 00-overview(P4, 1.3 원칙 2, 4장, 5.1, 용어집 `PlanRevision`·남은 구간·버전 비교), spec-plan 머리말 요약, 02 7장에 요약된 내용에서 문장 단위로 재구성했다(D-72, D-46·D-59와 같은 방식).

| 규칙 ID | 기획안 4.3 문장(재구성) | 담당 FR |
|---|---|---|
| R-4.3-1 | 총 회차는 연재 중에도 늘리거나 줄일 수 있다. | FR-301, FR-303, FR-310, FR-320 |
| R-4.3-2 | 회차 조정은 전체를 다시 짜지 않고 남은 구간만 다시 구성한다(P4). | FR-302, FR-341, FR-342 |
| R-4.3-3 | 늘리기: 이미 확정된 회차는 그대로 둔다. | FR-310(보존 규칙), FR-341(보존 검사), FR-342(1~L화 병합) |
| R-4.3-4 | 늘리기: 남은 아크를 확장하거나 새 구간을 구성한다. | FR-311 |
| R-4.3-5 | 늘리기: 늘어난 구간의 회차 아웃라인을 다시 만든다. | FR-342, FR-310 단계 6 |
| R-4.3-6 | 줄이기: 확정된 회차 수 미만으로는 줄일 수 없다. | FR-303 가드 ③, FR-331 가드 ④, FR-360 가드 ④, FR-362 |
| R-4.3-7 | 줄이기: 회수되지 않은 떡밥 목록을 보여 준다. | FR-321, FR-304, FR-352-5 |
| R-4.3-8 | 줄이기: 압축안을 제안하고 사람이 고른다. | FR-322, FR-331(`selectedOptionId`), FR-352-3 |
| R-4.3-9 | 조정안은 사람이 승인해야 반영된다(원칙 2). | FR-331, FR-332 |
| R-4.3-10 | 조정 후 ④의 남은 구간과 ⑤는 `stale`이 된다. | FR-331 처리 5(TD-15), 03 FR-143 |
| R-4.3-11 | ④⑤를 다시 승인하기 전까지 집필을 멈춘다. | FR-340, FR-343 |
| R-4.3-12 | 조정 기록(이전/이후 총 회차, 변경 내용 diff, 승인 시각)을 남긴다. | FR-350, FR-351 |
| R-4.3-13 | 조정 전후 버전을 비교할 수 있다. | FR-352, FR-371~FR-373 |
| R-4.3-14 | 조정을 되돌릴 수 있다. | FR-360, FR-361, FR-362 |
| R-6-3 | (6장 3) 문서 에디터에서 버전 비교 | FR-371~FR-373 |

### 12.2 회차 조정 상태 전이 → FR 매핑 (02-state-machines 7.2)
| 전이 | 이벤트 | 담당 FR |
|---|---|---|
| TP-00 | `request_revision` | FR-303, FR-310, FR-320 |
| TP-01 | `generation_succeeded` | FR-311, FR-322, FR-330 |
| TP-02 | `generation_failed` | FR-330 |
| TP-03 | `approve` | FR-331, FR-310, FR-320, FR-343 |
| TP-04 | `reject` | FR-332 |
| TP-05 | `revert_revision` | FR-360, FR-361, FR-362 |
| TD-15 | `plan_revision_approved`(문서) | FR-331, FR-340, (03 FR-143) |
| TE-00 | `plan_revision_approved`(늘리기) | FR-310, FR-331, FR-362(AC-362-2) |
| TE-18 | `document_approved_content_changed` | FR-341, FR-343 |
| TE-19 | `plan_revision_approved`(줄이기) | FR-320, FR-343 |
| TE-20 | `plan_revision_approved`(줄이기, pending 삭제) | FR-320, FR-343 |

### 12.3 spec-plan Step 6 "포함할 내용" → 위치
| 포함할 내용 | 위치 |
|---|---|
| FR-3xx 목록 | 2장 |
| 늘리기 흐름: 확정 회차 보존, 남은 아크 확장, 새 구간 구성·아웃라인 재생성 | FR-310, FR-311, FR-341, FR-342 |
| 줄이기 흐름: 확정 회차 수 하한 검증, 미회수 떡밥 목록 표시, 압축안 제안·선택 | FR-320, FR-303, FR-321, FR-322, FR-331 |
| ④ 남은 구간·⑤ 아웃라인 stale 처리와 재승인 전 집필 중지 | FR-331, FR-340, FR-341, FR-342 |
| "남은 구간"의 경계 정의(확정 회차, 생성 중/검토 중 회차 처리) | FR-302, FR-343 |
| PlanRevision 기록(이전/이후 총 회차, diff, 승인 시각)과 조정 전후 비교 화면 | FR-350, FR-351, FR-352 |
| 되돌리기(롤백) 조건과 동작, 롤백 불가 상황 | FR-360, FR-361, FR-362 |
| 문서·회차 버전 관리 일반 규칙(두 버전 diff, D-13) | FR-370~FR-373 |

---

## 13. 흐름별 사전 조건·처리 단계·사후 상태 요약

| 흐름 | 사전 조건 | 처리 단계 | 사후 상태 |
|---|---|---|---|
| 늘리기 | ④⑤ `approved`, 진행 중 조정 없음, O < N ≤ 500, 보관 아님 | 요청(TP-00) → 조정안 1안(TP-01) → 승인(TP-03: 행 추가·④⑤ stale·게이트 닫힘) → ④ 재구성·승인 → ⑤ 재구성·승인 | `total = N`, (O+1)~N화 `pending`, 확정 회차 불변, ④⑤ 새 승인본(결과 버전 기록), 게이트 열림 |
| 줄이기 | 위와 같되 L ≤ N < O | 요청(미리보기에 미회수 떡밥) → 압축안 2~3개(TP-01) → 1개 선택·승인(TP-03: `pending` 삭제·필요 시 `discarded`·④⑤ stale) → ④ 재구성(선택안 반영)·승인 → ⑤ 재구성·승인 | `total = N`, 번호 > N `pending` 삭제, N = L이면 진행 중 회차 `discarded`, 떡밥 처리 결과가 ④에 반영, 게이트 열림 |
| 되돌리기 | R `approved` ∧ 최신 승인 조정, R.oldTotal ≥ L, 진행 중 조정 없음, ④⑤ `approved` | 요청(TP-05, LLM 없음, `proposed`) → 승인(TP-03) → ④ 복원(L = L₀) 또는 AI 재구성(L > L₀) → ⑤ 병합 복원 → 각각 검사·승인 | `total = R.oldTotal`, R과 R′ 모두 이력에 보존, `discarded` 회차는 그대로, ④⑤ 복원본 승인 |

---

## 14. 이 문서에서 새로 정의한 에러 코드
`02-state-machines` 9.2, 03 11장, 04 12장 목록에 더해 Step 9가 엔드포인트에 매핑한다.

| 코드 | HTTP | 클래스 | 발생 FR |
|---|---|---|---|
| `PLAN_REVISION_NOT_FOUND` | 404 | `NotFoundError` | FR-331·332·350~352·360(다른 프로젝트의 조정 ID 포함) |
| `PLAN_REVISION_NOT_LATEST` | 409 | `ConflictError` | FR-360 가드 ③ |
| `LOCKED_RANGE_MODIFIED` | — (작업 오류 코드) | 비재시도 작업 실패(HTTP 응답 아님) | FR-341(SSE `job.failed`의 오류 코드) |

- 기존 코드의 새 사용처: `PLAN_REVISION_PREREQUISITE`를 TP-03 가드 ⑥(FR-331)과 TP-05(FR-360)에서도 쓴다. 구조 경고 코드 `locked_range_modified`를 03 FR-110 경고 목록에 추가한다(FR-341·FR-342).

---

## 15. 후속 문서 인계 사항
| 대상 | 인계 내용 |
|---|---|
| `02-state-machines` 개정 | TP-03 가드에 "⑥ ④⑤ `status` ∈ {`approved`, `stale`} — 422 `PLAN_REVISION_PREREQUISITE`" 추가(D-74), 9.2 `PLAN_REVISION_PREREQUISITE` 발생 전이에 TP-03 추가, 6.3 회차 조정 승인 활성 조건에 같은 항목 추가. TP-05 가드에 "R이 최신 승인 조정"(`PLAN_REVISION_NOT_LATEST`) 추가(D-78) |
| `00-overview` 개정 | KPI-6 정의를 11장 MVP 정의로 교체(D-80) |
| Step 7 (저작권) | 조정 방향 메모(`instruction`) 입력 필터(FR-303), 검토 기록 내보내기에 `PlanRevision`·`Approval(plan_revision)` 포함(FR-350) |
| Step 8 (데이터 모델) | `plan_revisions`(FR-350 필드, `diff` JSONB, `result*_version_id`), 프로젝트당 `generating`/`proposed` 1건 부분 유일 인덱스, (`project_id`, `number`) 유일성의 `discarded` 제외(02 TE-19, AC-362-2) |
| Step 9 (API) | 이 문서의 가칭 엔드포인트(조정 요청·미리보기·승인·거절·되돌리기·이력·버전 조회), 승인 응답 `impact` 형식, 14장 에러 코드 |
| Step 10 (파이프라인) | `plan_revision` 작업 단계·출력 검증(FR-311·FR-322), ④ 확정 구간 보존 검사와 재시도(FR-341), ⑤ 결정적 병합·아크 단위 분할(FR-342), 되돌리기 ⑤ 병합(FR-361) |
| Step 11 (프롬프트) | 조정안 출력 JSON 스키마(`PlanRevisionOption`), 압축안 차별화 지침, ④ 재구성 프롬프트(조정안·보존 규칙 명시, `미회수` 표기), ⑤ 남은 구간 생성 프롬프트 |
| Step 12 (UI) | 총 회차 조정 모달·미리보기(FR-303·304), 조정 이력·비교 화면(FR-351·352), `version-diff` 컴포넌트(FR-372), 집필 중지 배너(FR-340) |
| Step 14·15 | 이 문서의 AC를 Given-When-Then·테스트로 확장, 12.2 전이 매핑을 추적 표에 반영, KPI-6 측정 쿼리(11장) |

---

## 16. 자기 검증 결과

| 검증 기준(spec-plan Step 6) | 결과 | 근거 |
|---|---|---|
| 늘리기/줄이기/되돌리기 각각에 대해 사전 조건·처리 단계·사후 상태가 정의되어 있다 | 충족 | 늘리기: FR-310 "사전 조건·처리 단계 1~6·사후 상태", 줄이기: FR-320 같은 구성, 되돌리기: FR-360(사전 조건 = 가드 ①~④, 처리) + FR-361(승인 후 복원) + FR-362(불가 상황). 13장에 세 흐름을 한 표로 요약 |
| 생성 중·검토 중 회차가 있을 때 회차 조정 시 동작이 명시되어 있다 | 충족 | FR-343 표: `generating`/`checking`(요청 허용, 승인 409 `EPISODE_JOB_RUNNING`), `beats_*`, `in_review`/`editing`/`blocked`(상태 유지 또는 N = L이면 `discarded`, 게이트 닫힘 중 허용/거절 행위, ④ 재승인 시 TE-18). 요청~승인 사이 확정(L 증가) 처리는 FR-302-3, AC-302-1·2 |
| 기획안 4.3의 모든 문장이 FR에 매핑되어 있다 | 충족 | 12.1 표: 재구성한 4.3 문장 14개(R-4.3-1~14)와 6장 3 버전 비교를 모두 1개 이상 FR에 매핑. 원문 부재로 00-overview·spec-plan·02 요약에서 재구성(D-72) |
| 의존 문서와 모순 없음 | 충족(보완 1건 인계) | 02의 TP-00~TP-05 가드·순서·에러 코드, TD-15(`plan_revision` stale, 재확인 불가), TE-00·TE-18·TE-19·TE-20, 4.1(`proposed` 동안 게이트 열림), 7.3 예시(41화 유지/폐기)를 그대로 사용. 03 FR-107 경계(FR-301), FR-114 떡밥 ID·아크 표 형식(FR-311·FR-341), FR-115 ⑤ 항목 형식·아크 분할 생성(FR-342), FR-125·126 버전 규칙(FR-370), FR-141·143 문구·payload(FR-341). 04 FR-261 떡밥 현황 파생 규칙(FR-321), FR-245·D-70 본문 되돌리기, FR-270 리셋 배너, FR-271 폐기 표시, FR-222 구간 구조(FR-371). 총 회차 상한 500(D-49), 사유 0~2,000자(02 6.4). 02에 없는 TP-03 가드 ⑥과 TP-05 "최신 승인 조정" 조건은 02의 의도(D-39 ④⑤ 승인 전제, 7.1 되돌리기=새 레코드)를 좁히는 보완이며 15장에서 02 개정으로 인계 |
| 모든 FR이 고유 ID·우선순위·검증 가능한 수용 기준을 가진다 | 충족 | 2장 표 FR 25개(FR-301~304, 310~311, 320~322, 330~332, 340~343, 350~352, 360~362, 370~373) 모두 MVP, 본문마다 `AC-` 수용 기준(HTTP 코드·상태값·필드 값·화면 문구) |
