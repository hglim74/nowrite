# 02. 상태 머신 및 승인 게이트 규칙

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 기획 문서·회차·저작권 판정·회차 조정·승인 게이트의 상태 전이 규칙을 정의하는 **단일 진실 원천(SSOT)**. FR(Step 4~7), 데이터 모델(Step 8), API(Step 9), 작업 파이프라인(Step 10), UI(Step 12)는 이 문서의 상태 코드값·이벤트·가드·에러 코드를 그대로 쓴다. 코드에서는 각 도메인 모듈의 `state-machine.ts`(순수 함수, `01-architecture` 3장)가 이 문서의 전이 표를 1:1로 구현한다.
> **의존 문서**: `spec/00-overview.md`(용어·코드값). 결정 기록은 `decisions.md` D-32~D-46.
> **표기**: 상태·이벤트·코드값은 snake_case 소문자(D-25), 에러 코드는 UPPER_SNAKE_CASE(`01-architecture` 6장). "①~⑥"은 기획 문서 6종(00-overview 7.2)이다.

---

## 1. 공통 규칙

### 1.1 상태와 "작업 중" 표현
- **상태(status)** 는 DB 컬럼에 저장하는 값이고, **활성 작업(active job)** 은 대상에 연결된 `jobs` 행 중 `status ∈ {queued, running}`인 것이다(`01-architecture` 2.3·5.3).
- 기획 문서와 회차 비트의 "AI 생성 중"은 상태값으로 두지 않고 활성 작업 유무로 표현한다. 생성이 성공해야 상태가 바뀐다. 그래서 생성 실패 시 "이전 상태 복귀"가 자동으로 성립한다(D-32).
- 예외: 회차 본문은 생성→자동 검사가 하나의 긴 파이프라인이므로 `generating`, `checking`을 상태값으로 둔다. 회차 조정은 조정안 생성 전용 레코드이므로 `generating`을 상태값으로 둔다.
- 대상 1개에 활성 작업은 **최대 1개**다(가드 `G-NOJOB`).

### 1.2 전이 실행 규칙
1. 모든 전이는 도메인 서비스의 **DB 트랜잭션 1개** 안에서 "가드 평가 → 상태 갱신 → 부수효과 기록(버전·`Approval`·`jobs` 행)"을 함께 커밋한다. 가드를 트랜잭션 밖에서 미리 평가한 결과를 재사용하지 않는다.
2. 트랜잭션은 맨 처음 해당 프로젝트의 `projects` 행을 `SELECT … FOR UPDATE`로 잠근다. 같은 프로젝트의 전이는 모두 직렬화된다(단일 사용자라 경합이 작고 교착이 생기지 않는다)(D-45).
3. 큐 등록(`queue.add`)은 커밋 후에 한다(`01-architecture` 2.3 규칙 2).
4. 상태가 바뀌면 커밋 후 SSE `entity.updated`를 발행한다. 클라이언트는 이 이벤트를 받으면 API로 다시 읽는다.
5. 시스템 이벤트(작업 완료·전파)도 같은 규칙으로 실행한다. 작업 핸들러는 결과 저장 트랜잭션 안에서 이 문서의 전이 함수를 호출한다.

### 1.3 가드 평가 순서와 에러 우선순위
요청 1건에 가드가 여러 개 실패하면 **아래 순서에서 가장 먼저 실패한 것 1개**만 에러로 돌려준다.
1. 대상 존재·소유자 확인 → `404 *_NOT_FOUND`
2. 활성 작업 확인(`G-NOJOB`, 회차 작업 실행 중 확인 `G-NO-EPISODE-JOB`) → `409 JOB_ALREADY_RUNNING` / `409 EPISODE_JOB_RUNNING`
3. 현재 상태에서 그 이벤트가 허용되는지 → `409 *_INVALID_TRANSITION`. 단, 현재 상태가 `blocked`인데 승인·확정을 요청하면 `422 COPYRIGHT_BLOCKED`를 돌려준다(사용자에게 더 정확한 이유).
4. 그 전이의 가드를 전이 표에 적힌 순서대로 평가 → 각 가드의 에러 코드

예외: 회차의 종료 상태(`locked`·`discarded`)는 나가는 전이가 없으므로 2단계보다 먼저 `409 EPISODE_INVALID_TRANSITION`을 돌려준다. 확정 직후에는 회차 요약·상태 기록 갱신 작업이 그 회차를 대상으로 돌고 있어(07 D-96), 2단계를 먼저 보면 확정 회차 수정 요청이 `JOB_ALREADY_RUNNING`으로 바뀌기 때문이다(AC-251-1, EC-EP-13, D-654).

### 1.4 공통 가드 정의
| 가드 ID | 조건(참이어야 통과) | 실패 시 에러 |
|---|---|---|
| `G-NOJOB` | 대상에 활성 작업이 없다. | 409 `JOB_ALREADY_RUNNING` |
| `G-NO-EPISODE-JOB` | 프로젝트의 어떤 회차도 `generating`/`checking`이 아니다. | 409 `EPISODE_JOB_RUNNING` |
| `G-DEPS` | (문서) 직접 의존 문서(3.1 표)가 **모두** `approved`다. ①은 의존 문서가 없으므로 항상 참. | 422 `DOCUMENT_DEPENDENCY_NOT_APPROVED` (`details.documents`에 미승인 문서 type 목록) |
| `G-BASIS` | (문서) 현재 근거 버전(`basis`, 2.4)이 각 직접 의존 문서의 현재 `approved_version_id`와 모두 같다. ①은 `basis.project_settings_rev`가 프로젝트의 현재 설정 리비전과 같아야 한다. | 422 `DOCUMENT_BASIS_OUTDATED` |
| `G-NONEMPTY` | 현재 버전이 있고 본문 글자 수(`char_count`, 00-overview 7.3)가 1 이상이다. | 422 `CONTENT_EMPTY` |
| `G-NOT-BLOCKED-HASH` | 현재 버전 내용의 SHA-256 해시가, 같은 대상에서 과거에 `block` 판정을 받은 어떤 버전의 해시와도 다르다(D-36). | 422 `BLOCKED_CONTENT_UNCHANGED` |
| `G-REPORT` | 현재 버전을 대상으로 한 `CopyrightReport`가 1건 이상 있고, 그중 가장 최근 것(`created_at` 최대)의 `verdict`가 `pass` 또는 `warn`이다. | 보고서 없음: 422 `COPYRIGHT_REPORT_MISSING` / `block`: 422 `COPYRIGHT_BLOCKED` |
| `G-REASON` | `G-REPORT`의 최신 판정이 `warn`이면, 요청의 `reason`을 앞뒤 공백 제거(trim)한 길이가 **10자 이상 2,000자 이하**다(D-37). `pass`면 `reason`은 선택(최대 2,000자). | 422 `WARN_REASON_REQUIRED` (10자 미만) / 400 `VALIDATION_ERROR` (2,000자 초과) |
| `G-GATE` | 집필 게이트가 열려 있다(4장). | 422 `WRITING_GATE_CLOSED` (`details.documents`에 `approved`가 아닌 문서 type·status 목록) |
| `G-ORDER` | 회차 번호 n이 1이거나, n−1화가 `locked`다. | 422 `EPISODE_ORDER_VIOLATION` |
| `G-STATE-READY` | n이 1이거나, n−1화의 `EpisodeSummary`가 있고 최신 `StoryState.as_of_episode ≥ n−1`이다(D-41). | 422 `STORY_STATE_NOT_READY` |
| `G-BEATS` | 현재 비트가 **3개 이상 6개 이하**이고, 비트마다 목적·등장인물(1명 이상)·사건 요약이 비어 있지 않다. | 422 `BEATS_INVALID` (`details.violations`) |

---

## 2. 기획 문서 상태 머신 (`Document.status`)

### 2.1 상태 목록
| 상태 | 의미 | 진입 경로(전이 ID) | 이탈 경로(전이 ID) | 사용자 편집 | 승인 버튼 |
|---|---|---|---|---|---|
| `draft` | 초안. 버전이 아직 없거나, 새 버전이 생겨 저작권 검사를 기다리는 상태 | TD-00, TD-03, TD-05, TD-10, TD-12 | TD-01(작업 등록), TD-02, TD-03, TD-05, TD-06 | 가능 | 비활성 |
| `copyright_check` | 현재 버전을 저작권 검사 중(검사 작업 활성) | TD-02, TD-06, TD-07 | TD-08, TD-09, TD-10 | 불가(작업 활성) | 비활성 |
| `in_review` | 검사가 `pass`/`warn`으로 끝나 사람 검토를 기다리는 상태 | TD-08 | TD-01(작업 등록), TD-02, TD-03, TD-05, TD-11, TD-12 | 가능(저장 시 `draft`로) | 2.6 조건 충족 시 활성 |
| `approved` | 사람이 승인한 상태. 현재 버전 = 승인 버전 | TD-11 | TD-01(작업 등록), TD-02, TD-03, TD-05, TD-13, TD-14, TD-15 | 가능(저장 시 `draft`로) | 해당 없음 |
| `blocked` | 저작권 판정 `block`. 내용을 바꿔 재검사에서 `pass`/`warn`을 받기 전까지 승인 불가 | TD-09 | TD-01(작업 등록), TD-02, TD-03, TD-05 | 가능(저장 시 `draft`로) | 비활성 |
| `stale` | 승인했던 문서의 근거가 바뀌어 다시 확인·승인해야 하는 상태. 현재 버전은 여전히 마지막 승인 버전 | TD-13, TD-14, TD-15 | TD-01(작업 등록), TD-02, TD-03, TD-05, TD-07 | 가능(저장 시 `draft`로) | 비활성 |

- **초기 상태**: 프로젝트 생성 트랜잭션에서 6종 문서 행을 모두 `draft`, `current_version_id = null`로 만든다(TD-00, D-33).
- **종료 상태**: 없다. 문서는 프로젝트가 있는 동안 계속 전이할 수 있다.

### 2.2 상태 보조 필드
상태 판단에 필요한 값이다. 물리 컬럼명·타입은 Step 8이 확정하되 아래 의미를 그대로 담는다.

| 필드(가칭) | 의미 | 갱신 시점 |
|---|---|---|
| `current_version_id` | 현재 버전(`DocumentVersion`) | 새 버전 저장 시(TD-02, TD-03, TD-05) |
| `approved_version_id` | 마지막으로 승인된 버전. 한 번도 승인 안 됐으면 null | TD-11 |
| `approved_content_hash` | 승인 버전 내용의 SHA-256 | TD-11 |
| `basis` | 현재 버전이 근거로 삼은 의존 문서의 승인 버전 ID 맵(예: `{ "project_brief": "v_…", "worldbuilding": "v_…" }`). ①은 `{ "project_settings_rev": 3 }` | TD-02, TD-03(생성에 쓴 근거), TD-06, TD-07(제출 시점의 현재 승인 버전으로 갱신) |
| `check_entry` | 검사에 들어오기 전 상태(`draft` 또는 `stale`). 검사 실패 시 복귀할 곳 | TD-02·TD-06(`draft`), TD-07(`stale`) |
| `stale_reason` | `upstream_changed` \| `project_settings_changed` \| `plan_revision` | TD-13~TD-15에서 기록, TD-11에서 null |
| `stale_source` | stale을 일으킨 문서 type 또는 `PlanRevision` ID | TD-13~TD-15 |

### 2.3 전이 표
"다음 상태"가 "변화 없음"이면 상태값은 그대로 두고 부수효과만 생긴다. 가드는 적힌 순서대로 평가한다.

| ID | 현재 상태 | 이벤트(발생 주체) | 가드 조건 | 다음 상태 | 부수효과 |
|---|---|---|---|---|---|
| TD-00 | (없음) | `project_created` (시스템) | — | `draft` | 6종 문서 행 생성, `current_version_id = null` |
| TD-01 | `draft`, `in_review`, `approved`, `blocked`, `stale` | `generate_requested` (사용자: AI 생성·전체 재생성·AI 수정 요청 채팅) | `G-NOJOB` → `G-DEPS` → (AI 수정 요청이면) `current_version_id ≠ null`, 아니면 422 `CONTENT_EMPTY` | 변화 없음 | `jobs` 행(`queued`, type=`document_generation`) 생성, 생성에 쓸 근거 버전 맵을 payload에 고정, 커밋 후 `generation` 큐 등록 → 202 `{ jobId }` |
| TD-02 | TD-01 요청 시점과 같은 상태 | `generation_succeeded` (워커) | ① payload의 근거 버전 = 각 직접 의존 문서의 현재 `approved_version_id`(①은 설정 리비전 일치) ② 생성 결과 해시가 과거 `block` 해시와 다름 | `copyright_check` | `DocumentVersion`(`created_by=ai`) 저장, `current_version_id` 갱신, `basis` = payload 근거, `check_entry = draft`, `jobs.status = succeeded`, 커밋 후 `check` 큐에 저작권 검사 등록 |
| TD-03 | TD-01 요청 시점과 같은 상태 | `generation_succeeded` (워커) | TD-02의 ① 또는 ②가 거짓(생성 중 근거 문서가 바뀌었거나 차단 내용과 동일) | `draft` | 버전 저장·`current_version_id` 갱신은 TD-02와 같고 검사는 등록하지 않음. `job.succeeded` 이벤트 `details.warning = "basis_outdated"` 또는 `"blocked_content_unchanged"` |
| TD-04 | TD-01 요청 시점과 같은 상태 | `generation_failed` (워커: 재시도 소진·비재시도 오류·취소) | — | 변화 없음 | `jobs.status = failed`(취소면 `canceled`), 오류 요약 저장, SSE `job.failed`. 문서 내용·상태는 그대로(7장) |
| TD-05 | `draft`, `in_review`, `approved`, `blocked`, `stale` | `human_edit_saved` / `reverted` (사용자) | `G-NOJOB` → 본문 길이 ≤ 200,000자(`01-architecture` 7.4, 초과 시 400) | `draft` | `DocumentVersion` 저장(편집: `created_by=human`, 되돌리기: 원본 버전 복제 + `reverted_from` 기록), `current_version_id` 갱신. `approved_version_id`는 유지 |
| TD-06 | `draft` | `submit` (사용자: "검토 요청") | `G-NOJOB` → `G-NONEMPTY` → `G-DEPS` → `G-NOT-BLOCKED-HASH` | `copyright_check` | `basis` = 직접 의존 문서의 현재 `approved_version_id`(사용자가 현재 근거에 맞는다고 제출), `check_entry = draft`, 커밋 후 저작권 검사 등록 |
| TD-07 | `stale` | `reconfirm` (사용자: "내용 유지하고 재확인") | `G-NOJOB` → `stale_reason ≠ plan_revision`(거짓이면 422 `RECONFIRM_NOT_ALLOWED`) → `G-DEPS` | `copyright_check` | `basis` 갱신(TD-06과 같음), `check_entry = stale`, 현재 버전(=승인 버전) 그대로 저작권 재검사 등록 |
| TD-08 | `copyright_check` | `check_completed` (워커, 최종 판정 `pass` 또는 `warn`) | 보고서의 대상 버전 = `current_version_id`(다르면 결과는 저장만 하고 전이하지 않음) | `in_review` | `CopyrightReport` 저장(삭제 불가), `jobs.status = succeeded` |
| TD-09 | `copyright_check` | `check_completed` (워커, 최종 판정 `block`) | TD-08과 같음 | `blocked` | `CopyrightReport` 저장, 차단 버전의 내용 해시를 `G-NOT-BLOCKED-HASH` 비교 대상에 추가 |
| TD-10 | `copyright_check` | `check_failed` (워커: 재시도 소진·비재시도 오류·취소) | — | `check_entry` 값(`draft` 또는 `stale`) | `jobs.status = failed`/`canceled`, 보고서는 만들지 않음. 사용자는 TD-06/TD-07로 다시 요청 |
| TD-11 | `in_review` | `approve` (사용자) | `G-NOJOB` → `G-NO-EPISODE-JOB` → `G-REPORT` → `G-REASON` → `G-DEPS` → `G-BASIS` | `approved` | `Approval`(target=`document`, decision=`approve`, approver=소유자, reason, `copyright_report_id`=최신 보고서) 생성, `approved_version_id = current_version_id`, `approved_content_hash` 갱신, `stale_reason = null`. 승인 내용 해시가 이전 `approved_content_hash`와 다르고 이전 값이 null이 아니면 **stale 전파(3.2)** 와 **진행 중 회차 리셋(TE-18)** 을 같은 트랜잭션에서 실행 |
| TD-12 | `in_review` | `request_changes` (사용자: "수정 요청") | `G-NOJOB` → `reason` ≤ 2,000자(선택 입력) | `draft` | `Approval`(decision=`request_changes`, reason) 생성. 이후 TD-01(재생성) 또는 TD-05(직접 편집) |
| TD-13 | `approved` | `upstream_approved_changed` (시스템, 3.2 전파) | 이 문서가 변경 문서의 전이적 하위 문서다 | `stale` | `stale_reason = upstream_changed`, `stale_source` = 변경 문서 type. 이미 `stale`이면 상태는 그대로 두고 `stale_source`만 갱신(사유가 `plan_revision`이면 사유·출처도 그대로, D-619) |
| TD-14 | `approved` (①만) | `project_settings_changed` (시스템: 장르·키워드·금지 요소·장르 템플릿 변경) | 문서 type = `project_brief` | `stale` | `stale_reason = project_settings_changed`, 프로젝트 설정 리비전 +1(D-42). 하위 문서는 ①이 새 내용으로 다시 승인될 때 TD-13으로 전파 |
| TD-15 | `approved`, `stale` (④·⑤만) | `plan_revision_approved` (시스템, TP-03) | 문서 type ∈ {`arc_structure`, `episode_outline`} | `stale` | `stale_reason = plan_revision`(이미 `stale`이어도 덮어씀), `stale_source` = PlanRevision ID. 이 사유의 stale은 TD-07 재확인 불가, 새 버전(TD-01/TD-05) 필수(D-35) |

**허용되지 않는 요청의 예**
- `blocked`·`draft`·`copyright_check`·`stale`·`approved` 상태에서 `approve` → TD-11이 `in_review`에서만 정의되므로 거절. `blocked`면 422 `COPYRIGHT_BLOCKED`, 나머지는 409 `DOCUMENT_INVALID_TRANSITION`(1.3).
- `copyright_check` 상태에서 편집·생성·제출 → 검사 작업이 활성이므로 409 `JOB_ALREADY_RUNNING`.
- `blocked`에서 내용 변경 없이 재검사 → 경로 자체가 없다(TD-06은 `draft`에서만). 같은 내용을 편집으로 다시 저장해 `draft`로 만든 뒤 제출해도 `G-NOT-BLOCKED-HASH`가 거절한다. LLM 심사를 반복 실행해 `pass`가 나올 때까지 굴리는 우회를 막기 위함이다(D-36).

### 2.4 근거 버전(`basis`) 규칙
- `basis`는 "이 문서의 현재 버전이 어떤 의존 문서 승인본을 근거로 했는가"를 기록한다. 승인 시 `G-BASIS`로 근거가 최신인지 확인한다.
- AI 생성(TD-02/03)은 생성에 실제로 넣은 승인 버전을, 사람의 제출(TD-06)·재확인(TD-07)은 그 시점의 현재 승인 버전을 기록한다. 사람이 제출하면 "현재 근거에 비추어 이 내용이 맞다"고 확인한 것으로 본다.
- 사람 편집(TD-05)은 `basis`를 바꾸지 않는다. 다음 제출(TD-06) 때 갱신된다.
- 예: ③을 ②의 버전 `v2` 근거로 생성 → `in_review` 중 ②가 편집·재승인되어 `v3`이 됨 → ③ 승인 시 `G-BASIS` 실패(422 `DOCUMENT_BASIS_OUTDATED`) → 사용자는 TD-12(수정 요청)로 `draft`에 둔 뒤 재생성하거나, 내용을 확인하고 TD-06으로 다시 제출(이때 `basis`가 `v3`으로 갱신되고 저작권 재검사를 거친다).

### 2.5 문서 상태 다이어그램

```mermaid
stateDiagram-v2
    [*] --> draft: TD-00 project_created
    draft --> copyright_check: TD-06 submit
    draft --> copyright_check: TD-02 generation_succeeded
    copyright_check --> in_review: TD-08 판정 pass/warn
    copyright_check --> blocked: TD-09 판정 block
    copyright_check --> draft: TD-10 check_failed (진입 전 draft)
    copyright_check --> stale: TD-10 check_failed (진입 전 stale)
    in_review --> approved: TD-11 approve
    in_review --> draft: TD-12 request_changes
    in_review --> draft: TD-05 사람 편집·되돌리기
    in_review --> copyright_check: TD-02 AI 수정 결과
    blocked --> draft: TD-05 사람 편집·되돌리기
    blocked --> copyright_check: TD-02 AI 재생성 결과
    approved --> stale: TD-13 상위 문서 새 내용 승인
    approved --> stale: TD-14 프로젝트 설정 변경(①)
    approved --> stale: TD-15 회차 조정 승인(④⑤)
    approved --> draft: TD-05 사람 편집·되돌리기
    approved --> copyright_check: TD-02 AI 수정 결과
    stale --> copyright_check: TD-07 reconfirm
    stale --> copyright_check: TD-02 AI 재생성 결과
    stale --> draft: TD-05 사람 편집·되돌리기
    note right of draft
        TD-03(생성 중 근거 변경 등)은
        모든 상태에서 draft로 간다.
        TD-01·TD-04는 상태 변화 없음.
    end note
```

### 2.6 기획안 3장 문서 상태 화살표 대응
기획안 3장 다이어그램의 화살표(00-overview 7.3 "문서 상태"·"수정 요청"·"stale" 정의에 요약됨)와 전이 표의 대응이다(D-46).

| 기획안 화살표 | 의미 | 전이 ID |
|---|---|---|
| `draft → copyright_check` | 초안 완성 후 저작권 검토 시작 | TD-02(AI 생성 직후 자동), TD-06(사람 제출) |
| `copyright_check → in_review` | 검토 통과(통과/경고) 후 사람 검토 | TD-08 |
| `copyright_check → blocked` | 저작권 차단 | TD-09 |
| `blocked → draft` | 원인 수정(재생성·편집) | TD-05, TD-03 / AI 재생성은 TD-02로 곧장 재검사 |
| `in_review → approved` | 사람 승인 | TD-11 |
| `in_review → draft` (수정 요청) | 승인하지 않고 되돌림 | TD-12 |
| `approved → stale` | 앞 단계 문서가 새 버전으로 승인됨 / 회차 조정 | TD-13, TD-14, TD-15 |
| `stale → draft` 및 재승인 | 다시 확인·수정 후 재승인 | TD-05, TD-03, TD-07(내용 유지 재확인) |

---

## 3. 문서 의존 그래프와 stale 전파

### 3.1 의존 그래프
00-overview 7.2 표(기획안 3장)와 정확히 같다.

| 문서 | 직접 의존(`depends_on`) | 직접 하위(이 문서에 의존) | 전이적 하위 전체 |
|---|---|---|---|
| ① `project_brief` | 프로젝트 설정(사용자 입력) | ②, ③, ④, ⑥ | ②, ③, ④, ⑤, ⑥ |
| ② `worldbuilding` | ① | ③, ④ | ③, ④, ⑤, ⑥ |
| ③ `characters` | ①, ② | ④, ⑥ | ④, ⑤, ⑥ |
| ④ `arc_structure` | ①, ②, ③ | ⑤ | ⑤ |
| ⑤ `episode_outline` | ④ | 없음 | 없음 |
| ⑥ `style_guide` | ①, ③ | 없음 | 없음 |

```mermaid
flowchart LR
    P["프로젝트 설정"] --> D1["① project_brief"]
    D1 --> D2["② worldbuilding"]
    D1 --> D3["③ characters"]
    D2 --> D3
    D1 --> D4["④ arc_structure"]
    D2 --> D4
    D3 --> D4
    D4 --> D5["⑤ episode_outline"]
    D1 --> D6["⑥ style_guide"]
    D3 --> D6
```

- 코드에서는 `src/server/domain/document/dependencies.ts`에 위 직접 의존 맵을 상수로 두고, 전이적 하위 집합은 그 맵에서 계산한다(하드코딩한 전이적 목록을 따로 두지 않는다).
- 작업 순서: ① → ② → ③ → {④ → ⑤, ⑥}. ⑥은 ③ 승인 뒤 ④⑤와 병행할 수 있다(`G-DEPS`가 허용).

### 3.2 stale 전파 규칙
1. **전파 시점**: 문서 X가 TD-11로 승인될 때, 새 승인 내용 해시가 X의 직전 `approved_content_hash`와 **다르고** 직전 값이 null이 아닐 때만 전파한다.
   - 처음 승인(직전 값 null): 하위 문서는 X 승인 전에는 생성될 수 없으므로(`G-DEPS`) 전파할 대상이 없다.
   - 내용 유지 재확인(TD-07 → TD-11)이나 예전 승인본과 같은 내용으로 되돌린 뒤 승인: 해시가 같으므로 전파하지 않는다.
2. **전파 대상**: X의 **전이적 하위 문서 전체**(3.1 표) 중 상태가 `approved`인 문서 → TD-13으로 `stale`. 이미 `stale`인 문서는 `stale_source`만 갱신한다. 단, 사유가 `plan_revision`이면 사유·출처를 그대로 둔다(D-619).
3. **비승인 하위 문서**(`draft`, `copyright_check`, `in_review`, `blocked`)는 상태를 바꾸지 않는다. 대신 승인 시 `G-DEPS`·`G-BASIS`가 옛 근거로 만든 내용의 승인을 막는다(D-34).
4. **전파는 X의 승인 트랜잭션 안에서** 끝난다. 하위 문서마다 별도 작업을 만들지 않는다.
5. **회차 영향**: 같은 트랜잭션에서 진행 중 회차를 TE-18로 `beats_draft`로 되돌린다(5장).

**예시**
| 상황 | 전파 결과 |
|---|---|
| 6종 모두 `approved`. ②를 편집(TD-05) | ②만 `draft`. ③④⑤⑥은 `approved` 유지. 집필 게이트는 닫힘(②가 `approved` 아님) |
| 이어서 ②를 제출·검사·승인(내용 변경됨) | ③·④·⑤·⑥ → `stale`(⑤는 ④를 거친 전이적 하위, ⑥은 ③을 거친 전이적 하위). ①은 영향 없음 |
| ③을 내용 유지 재확인(TD-07 → TD-08 → TD-11) | ③ `approved`. 해시가 같으므로 추가 전파 없음. ④는 `G-DEPS`(①②③ approved) 충족되어 재확인 가능, ⑥도 가능 |
| ④를 재생성해 새 내용으로 승인 | ⑤가 이미 `stale`이므로 `stale_source`만 ④로 갱신 |
| ④를 승인하기 전에 ⑤를 재확인하려 함 | ④가 `stale`이므로 `G-DEPS` 실패(422 `DOCUMENT_DEPENDENCY_NOT_APPROVED`). 상위부터 순서대로 해소해야 한다 |
| ①을 승인 직후 예전 버전으로 되돌린 뒤 같은 내용으로 다시 승인 | 되돌리기는 새 버전이지만 내용 해시가 이전 승인본과 같으므로 전파 없음 |

### 3.3 승인된 문서를 변경할 때의 처리
- `approved` 문서를 편집·되돌리기(TD-05)하거나 AI 수정 요청 결과가 저장되면(TD-02/03) 그 문서는 `draft` 또는 `copyright_check`가 된다. `approved_version_id`는 마지막 승인본을 계속 가리킨다(생성 맥락에는 승인본만 쓴다).
- 이 순간부터 집필 게이트가 닫힌다(4장). 하위 문서는 이 문서가 **새 내용으로 다시 승인될 때** stale이 된다(3.2). 사용자가 변경을 포기하면 승인본으로 되돌리기(TD-05) → 제출 → 검사 → 승인하면 해시가 같아 하위 문서는 그대로 `approved`다.
- 프로젝트 설정(장르·키워드·금지 요소·장르 템플릿) 변경은 ①만 `stale`로 만든다(TD-14). 총 회차 변경은 회차 조정(6장)으로만 하고, 1회 분량(`chars_per_episode`) 변경은 문서 상태에 영향이 없다(다음 본문 생성부터 적용).

### 3.4 stale 해소 방법
| 방법 | 경로 | 언제 쓰는가 | 제한 |
|---|---|---|---|
| 내용 유지 재확인 | TD-07 → (검사) TD-08 → TD-11 | 상위 문서 변경이 이 문서 내용과 무관할 때 | `stale_reason = plan_revision`이면 불가. 상위 문서가 모두 `approved`여야 함(`G-DEPS`). 저작권 재검사를 반드시 거친다 |
| AI 재생성·AI 수정 요청 | TD-01 → TD-02 → TD-08 → TD-11 | 상위 변경을 반영해 다시 써야 할 때 | `G-DEPS` |
| 직접 편집·되돌리기 | TD-05 → TD-06 → TD-08 → TD-11 | 일부만 손볼 때 | `G-DEPS`(제출 시) |

---

## 4. 집필 게이트 (`writing_gate`)

### 4.1 열림 조건
집필 게이트는 저장하지 않고 매번 계산하는 파생 값이다(`document` 모듈 `isWritingGateOpen(projectId)`).

> **열림 ⇔ 프로젝트의 6종 문서(①~⑥)가 모두 `status = approved`**

- `stale`·`draft`·`copyright_check`·`in_review`·`blocked`가 하나라도 있으면 닫힘. "stale 없음"은 이 조건에 포함된다.
- 회차 조정이 `proposed` 상태로 대기 중인 것만으로는 닫히지 않는다(④⑤가 아직 `approved`이므로). 조정이 승인되면(TP-03) ④⑤가 `stale`이 되어 닫힌다.
- 게이트 판정은 1.2의 트랜잭션 안에서 문서 행을 읽어 계산한다. 프로젝트 행 잠금(1.2-2) 때문에 "판정 직후 다른 탭에서 문서를 편집해 게이트가 닫히는" 경합은 생기지 않는다.

### 4.2 게이트가 요구되는 행위(`G-GATE`)
| 대상 | 행위(전이 ID) |
|---|---|
| 회차 | 비트 생성·재생성(TE-01), 비트 승인(TE-06), 본문 생성 시작(TE-07), 본문 재생성·비트 단위 재생성(TE-08), 재검사 제출(TE-15), 확정(TE-17) |
| 게이트가 필요 없는 회차 행위 | 비트 편집(TE-05), 본문 편집(TE-14), 비트 다시 열기(TE-16), 조회 |

### 4.3 집필 중 게이트가 닫힐 때
게이트는 문서 편집(TD-05)·AI 수정 결과(TD-02/03)·프로젝트 설정 변경(TD-14)·회차 조정 승인(TD-15)으로 닫힐 수 있다.

1. **확정 회차**(`locked`)는 영향 없음. 그대로 잠겨 있다(00-overview 4장).
2. **실행 중인 회차 작업**(`generating`/`checking`)은 중단하지 않는다. 결과는 정상 저장되어 `checking`/`in_review`/`blocked`/`editing`까지 진행한다. 단 게이트가 다시 열릴 때까지 확정할 수 없다.
3. **진행 중 회차**(`beats_draft`/`beats_approved`/`in_review`/`editing`/`blocked`)는 상태를 유지한다. 4.2의 게이트 필요 행위는 422 `WRITING_GATE_CLOSED`로 거절되고, UI는 "집필 일시 정지 — ②가 수정 중입니다" 형태로 미승인 문서를 안내한다.
4. **게이트가 다시 열릴 때**: 그 사이 어떤 문서가 **새 내용으로** 승인됐다면 그 승인 시점에 이미 TE-18이 실행되어 진행 중 회차가 `beats_draft`로 돌아가 있다. 새 내용 승인이 없었다면(되돌리기·재확인만 했다면) 진행 중 회차는 원래 상태에서 이어간다.
5. 문서 승인(TD-11)은 회차 작업이 실행 중이면 409 `EPISODE_JOB_RUNNING`으로 거절한다(`G-NO-EPISODE-JOB`). 실행 중인 작업이 바뀌기 전 근거로 결과를 내는 것을 막기 위함이다(D-40).

---

## 5. 회차 상태 머신 (`Episode.status`)

### 5.1 상태 목록
| 상태 | 의미 | 진입 경로 | 이탈 경로 |
|---|---|---|---|
| `pending` | 아직 시작 안 함(비트 없음) | TE-00 | TE-01(작업 등록), TE-02, TE-20 |
| `beats_draft` | 비트 초안. 사람이 수정·승인 | TE-02, TE-05, TE-16, TE-18 | TE-01(작업 등록), TE-02, TE-05, TE-06, TE-19 |
| `beats_approved` | 비트 승인 완료. 본문 생성 대기 | TE-06, TE-10(복귀) | TE-01(작업 등록), TE-02, TE-05, TE-07, TE-18, TE-19 |
| `generating` | 본문 생성(분량 자동 재조정 최대 2회 포함) 작업 실행 중 | TE-07, TE-08 | TE-09, TE-10 |
| `checking` | 자동 검사(일관성·저작권, 분량 측정 기록) 실행 중 | TE-09, TE-15 | TE-11, TE-12, TE-13 |
| `in_review` | 검사가 `pass`/`warn`으로 끝나 사람 검토·확정 대기 | TE-10(복귀), TE-11 | TE-08, TE-14, TE-16, TE-17, TE-18, TE-19 |
| `editing` | 사람이 본문을 고쳤거나 검사가 실패해 **재검사가 필요한** 상태(D-38) | TE-09(차단 내용과 동일), TE-10(복귀), TE-13, TE-14 | TE-08, TE-14, TE-15, TE-16, TE-18, TE-19 |
| `blocked` | 저작권 판정 `block`. 확정 불가 | TE-10(복귀), TE-12 | TE-08, TE-14, TE-16, TE-18, TE-19 |
| `locked` | 확정(잠금). 본문 수정 불가 | TE-17 | 없음(종료 상태) |
| `discarded` | 회차 조정으로 총 회차 밖이 되어 폐기된 미확정 회차. 버전·보고서는 증빙으로 보존 | TE-19 | 없음(종료 상태) |

- **초기 상태**: 프로젝트 생성 시 1화~`total_episodes`화 행을 모두 `pending`으로 만든다. 회차 조정으로 늘린 번호도 `pending`으로 추가한다(TE-00, D-33).
- **종료 상태**: `locked`(MVP에 잠금 해제 없음, D-43), `discarded`. 두 상태는 들어오는 전이만 있고 나가는 전이가 없도록 **의도적으로** 정의한다.
- **진행 중 회차**: 순차 확정 규칙 때문에 `pending`·`locked`·`discarded`가 아닌 회차는 프로젝트에 **최대 1개**이고, 그 번호는 항상 "확정 회차 수 + 1"이다(`G-ORDER`가 보장).
- **확정 회차 수**(`locked_count`) = `status = locked`인 회차 수 = 확정된 마지막 회차 번호.

### 5.2 전이 표
| ID | 현재 상태 | 이벤트(발생 주체) | 가드 조건 | 다음 상태 | 부수효과 |
|---|---|---|---|---|---|
| TE-00 | (없음) | `project_created` / `plan_revision_approved`(늘리기) (시스템) | — | `pending` | 회차 행 생성(번호 = 기존 최대+1 ~ 새 총 회차) |
| TE-01 | `pending`, `beats_draft`, `beats_approved` | `generate_beats` (사용자: 비트 생성·재생성) | `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-STATE-READY` | 변화 없음 | `jobs`(type=`beat_generation`) 생성, 커밋 후 `generation` 큐 등록 |
| TE-02 | TE-01 요청 시점과 같은 상태 | `beats_generation_succeeded` (워커) | — | `beats_draft` | 비트 버전(`created_by=ai`) 저장, 근거 버전(6종 `approved_version_id`) 기록 |
| TE-03 | TE-01 요청 시점과 같은 상태 | `beats_generation_failed` (워커) | — | 변화 없음 | `jobs.status = failed`/`canceled`, SSE `job.failed` |
| TE-05 | `beats_draft`, `beats_approved` | `beats_edited` (사용자) | `G-NOJOB` | `beats_draft` | 비트 버전(`created_by=human`) 저장 |
| TE-06 | `beats_draft` | `approve_beats` (사용자) | `G-NOJOB` → `G-GATE` → `G-BEATS` | `beats_approved` | `Approval`(target=`episode_beats`, decision=`approve`) 생성. 비트는 저작권 검사 대상이 아니다(D-44) |
| TE-07 | `beats_approved` | `start_generation` (사용자: "본문 생성") | `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-STATE-READY` → `G-BEATS` | `generating` | `pre_job_status = beats_approved`, `jobs`(type=`episode_generation`, mode=`full`) 생성·등록 |
| TE-08 | `in_review`, `editing`, `blocked` | `regenerate_body` (사용자: 전체 재생성 또는 비트 k 재생성) | `G-NOJOB` → `G-GATE` → (비트 단위면) 1 ≤ k ≤ 비트 수, 아니면 400 | `generating` | `pre_job_status` = 현재 상태, `jobs`(mode=`full` 또는 `beat`, beatIndex) 생성·등록 |
| TE-09 | `generating` | `generation_succeeded` (워커) | 생성 결과 해시가 과거 `block` 해시와 다름. 같으면 `editing`으로 감 | `checking` | 회차 버전(`created_by=ai`) 저장, `char_count` 계산. 분량 재조정(최대 2회)은 이 작업 안에서 끝낸 뒤 마지막 결과를 저장. 커밋 후 `check` 큐에 일관성 검사·저작권 검사 등록 |
| TE-10 | `generating` | `generation_failed` (워커: 재시도 소진·비재시도 오류·취소) | — | `pre_job_status` 값 | 생성 중 부분 결과는 저장하지 않음(7장). `jobs.status = failed`/`canceled` |
| TE-11 | `checking` | `checks_completed` (워커, 일관성·저작권 모두 완료, 저작권 최종 판정 `pass`/`warn`) | 보고서 대상 버전 = 현재 버전 | `in_review` | `CopyrightReport`·일관성 검사 결과·분량 결과 저장. 일관성 지적과 분량 범위 이탈은 경고로만 표시하고 확정을 막지 않음(D-38) |
| TE-12 | `checking` | `checks_completed` (워커, 저작권 최종 판정 `block`) | TE-11과 같음 | `blocked` | 보고서 저장, 차단 해시 등록 |
| TE-13 | `checking` | `check_failed` (워커: 일관성·저작권 중 하나라도 재시도 소진·비재시도 오류·취소) | — | `editing` | 완료된 쪽 결과는 저장하되 저작권 보고서가 없으면 확정 불가(`G-REPORT`) |
| TE-14 | `in_review`, `editing`, `blocked` | `body_edited` (사용자: 직접 편집 저장) | `G-NOJOB` → 본문 길이 ≤ 30,000자(초과 시 400). 되돌리기(`body_reverted`, FR-245)면 `G-NOJOB` → 대상 버전 구간 수 = 현재 비트 수(아니면 422 `EPISODE_VERSION_INCOMPATIBLE`) | `editing` | 회차 버전(`created_by=human`) 저장, `char_count` 재계산. 되돌리기는 `source = revert`, `created_by`는 원본 버전 값 복사(D-70) |
| TE-15 | `editing` | `submit_check` (사용자: "재검사") | `G-NOJOB` → `G-GATE` → `G-NONEMPTY` → `G-NOT-BLOCKED-HASH` | `checking` | 일관성·저작권 검사 등록 |
| TE-16 | `in_review`, `editing`, `blocked` | `reopen_beats` (사용자: "비트 다시 수정") | `G-NOJOB` | `beats_draft` | 본문 버전은 이력으로 보존. 이후 TE-06 → TE-07로 본문을 새로 생성 |
| TE-17 | `in_review` | `lock` (사용자: "확정") | `G-NOJOB` → `G-GATE` → `G-ORDER` → `G-NONEMPTY` → `G-REPORT` → `G-REASON` | `locked` | `locked_at = now()`, `Approval`(target=`episode`, decision=`approve`, reason, `copyright_report_id`) 생성, 이후 본문·비트 수정 API는 409 `EPISODE_INVALID_TRANSITION`. 커밋 후 `maintenance` 큐에 회차 요약·상태 기록 갱신 등록 |
| TE-18 | `beats_approved`, `in_review`, `editing`, `blocked` | `document_approved_content_changed` (시스템, TD-11 전파) | 진행 중 회차다 | `beats_draft` | 기존 비트를 새 초안으로 유지하고 `details.reason = "basis_changed"` 표시. `beats_draft`·`pending`은 상태 변화 없음(비트 승인 시 사람이 다시 확인) |
| TE-19 | `beats_draft`, `beats_approved`, `in_review`, `editing`, `blocked` | `plan_revision_approved`(줄이기) (시스템, TP-03) | 회차 번호 > 새 총 회차 | `discarded` | 버전·보고서·`Approval` 보존. (`project_id`, `number`) 유일성은 `discarded`를 제외하고 적용(Step 8) |
| TE-20 | `pending` | `plan_revision_approved`(줄이기) (시스템, TP-03) | 회차 번호 > 새 총 회차 | (행 삭제) | 내용이 없으므로 물리 삭제 |

**순차 확정 규칙의 가드 위치**: `G-ORDER`("n−1화 확정 전 n화 비트·본문 생성·확정 불가")는 TE-01, TE-07, TE-17에 있다. 즉 **n화가 확정되기 전에는 n+1화를 생성할 수 없다.** TE-08·TE-15는 이미 TE-07을 통과한 회차에서만 일어나므로 별도로 두지 않는다.

**차단 상태 승인 불가**: `blocked`에는 TE-17이 없고, TE-17의 `G-REPORT`도 최신 판정 `block`이면 실패한다. `blocked`에서 확정을 요청하면 422 `COPYRIGHT_BLOCKED`.

### 5.3 회차 상태 다이어그램

```mermaid
stateDiagram-v2
    [*] --> pending: TE-00
    pending --> beats_draft: TE-02 비트 생성 성공
    pending --> [*]: TE-20 조정으로 삭제
    beats_draft --> beats_draft: TE-02 재생성 / TE-05 편집
    beats_draft --> beats_approved: TE-06 approve_beats
    beats_approved --> beats_draft: TE-02 재생성 / TE-05 편집 / TE-18 근거 변경
    beats_approved --> generating: TE-07 start_generation
    generating --> checking: TE-09 생성 성공
    generating --> editing: TE-09 차단 내용과 동일
    generating --> beats_approved: TE-10 실패(진입 전 beats_approved)
    generating --> in_review: TE-10 실패(진입 전 in_review)
    generating --> editing: TE-10 실패(진입 전 editing)
    generating --> blocked: TE-10 실패(진입 전 blocked)
    checking --> in_review: TE-11 판정 pass/warn
    checking --> blocked: TE-12 판정 block
    checking --> editing: TE-13 검사 실패
    in_review --> locked: TE-17 lock
    in_review --> editing: TE-14 사람 편집
    in_review --> generating: TE-08 재생성
    in_review --> beats_draft: TE-16 / TE-18
    editing --> editing: TE-14
    editing --> checking: TE-15 submit_check
    editing --> generating: TE-08 재생성
    editing --> beats_draft: TE-16 / TE-18
    blocked --> editing: TE-14 사람 편집
    blocked --> generating: TE-08 재생성
    blocked --> beats_draft: TE-16 / TE-18
    beats_draft --> discarded: TE-19
    beats_approved --> discarded: TE-19
    in_review --> discarded: TE-19
    editing --> discarded: TE-19
    blocked --> discarded: TE-19
    locked --> [*]
    discarded --> [*]
```

### 5.4 확정 후 처리와 다음 회차
1. TE-17 커밋 후 `maintenance` 큐에 `episode_summary`(요약·`state_delta`)와 `state_extraction`(`StoryState` 갱신, `as_of_episode = n`) 작업을 등록한다.
2. 이 작업이 끝나기 전에는 n+1화의 TE-01·TE-07이 `G-STATE-READY`로 거절된다(422 `STORY_STATE_NOT_READY`). UI는 "n화 요약·상태 기록 갱신 중"을 표시한다.
3. 요약 작업이 최종 실패하면 n화는 `locked` 그대로이고(잠금은 되돌리지 않음), 사용자가 "요약 다시 실행"(Step 9가 엔드포인트 정의)을 요청할 때까지 n+1화 생성이 막힌다.

---

## 6. 저작권 판정과 승인 버튼 규칙

### 6.1 판정 코드값과 최종 판정
| 판정 | 코드값(`verdict`) | 승인 가능 여부 |
|---|---|---|
| 통과 | `pass` | 승인 가능. 사유 선택 입력 |
| 경고 | `warn` | 사유(trim 후 10~2,000자)를 입력해야 승인 가능 |
| 차단 | `block` | 승인 불가. 내용을 바꿔 재검사에서 `pass`/`warn`을 받아야 함 |

- 검사 1회 = `CopyrightReport` 1건. 항목별 판정 6종(`input_filter`, `proper_noun`, `plot_similarity`, `text_similarity`, `quotation`, `trademark_person`, 대상별 실행 항목은 Step 7) 중 **가장 심한 것**(`block` > `warn` > `pass`)이 최종 판정이다.
- 보고서는 삭제·수정하지 않는다. 재검사는 새 보고서를 만든다.
- **판정의 유효 범위**: 보고서는 검사한 버전 1개에만 유효하다. 현재 버전이 바뀌면(편집·재생성·되돌리기) 이전 보고서는 승인 근거가 될 수 없다(`G-REPORT`가 "현재 버전 대상" 보고서만 봄).

### 6.2 대상 버전 기준 판정 상태(파생 값)
UI 배지와 API 응답에 쓰는 파생 값이며 저장하지 않는다.

| 파생 판정 상태 | 조건 |
|---|---|
| `not_checked` | 현재 버전 대상 보고서가 없고 검사 작업도 없음 |
| `checking` | 현재 버전 대상 저작권 검사 작업이 활성 |
| `pass` / `warn` / `block` | 현재 버전 대상 최신 보고서의 최종 판정 |

```mermaid
stateDiagram-v2
    state "pass" as v_pass
    state "warn" as v_warn
    state "block" as v_block
    [*] --> not_checked: 새 버전 생성
    not_checked --> checking: 검사 등록(TD-02/06/07, TE-09/15)
    checking --> v_pass: 완료(최종 pass)
    checking --> v_warn: 완료(최종 warn)
    checking --> v_block: 완료(최종 block)
    checking --> not_checked: 검사 실패(TD-10, TE-13)
    v_pass --> checking: 재확인(TD-07)
    v_warn --> checking: 재확인(TD-07)
    v_pass --> [*]: 새 버전 생성
    v_warn --> [*]: 새 버전 생성
    v_block --> [*]: 새 버전 생성
```

- `block`에서 같은 버전으로 다시 `checking`에 들어가는 화살표는 **없다**(D-36).
- 위 머신은 "버전 1개"의 수명이다. 새 버전이 생기면 그 버전의 머신이 `not_checked`부터 새로 시작한다.

### 6.3 승인(확정) 버튼 활성화 규칙
버튼은 아래 조건을 **모두** 만족할 때만 활성화한다. 서버는 같은 조건을 가드로 다시 검사한다(UI 비활성화는 편의일 뿐 보안 장치가 아니다).

| 대상·버튼 | 활성화 조건 | 비활성 시 표시할 이유(우선순위 순) |
|---|---|---|
| 문서 "승인"(TD-11) | `status = in_review` ∧ 활성 작업 없음 ∧ 회차 작업 실행 중 아님 ∧ 파생 판정 ∈ {`pass`, `warn`} ∧ 직접 의존 문서 모두 `approved` ∧ `basis` 최신 | "검사 중입니다" / "회차 생성 작업이 끝난 뒤 승인할 수 있습니다" / "저작권 차단 — 수정 후 재검사가 필요합니다" / "앞 문서(②)가 승인되지 않았습니다" / "앞 문서가 바뀌었습니다. 다시 제출하세요" |
| 회차 "확정"(TE-17) | `status = in_review` ∧ 활성 작업 없음 ∧ 집필 게이트 열림 ∧ n−1화 `locked`(n=1 제외) ∧ `char_count ≥ 1` ∧ 파생 판정 ∈ {`pass`, `warn`} | "집필 게이트가 닫혀 있습니다" / "이전 회차를 먼저 확정하세요" / "저작권 차단" / "재검사가 필요합니다"(`editing`) |
| 비트 "승인"(TE-06) | `status = beats_draft` ∧ 활성 작업 없음 ∧ 집필 게이트 열림 ∧ 비트 3~6개·필수 항목 충족 | "비트는 3~6개여야 합니다" 등 `G-BEATS` 위반 내용 |
| 회차 조정 "승인"(TP-03) | `status = proposed` ∧ 새 총 회차 ≥ 확정 회차 수 ∧ ④⑤의 승인 버전이 요청 당시와 같음 ∧ 회차 작업 실행 중 아님 ∧ ④⑤ 활성 작업 없음 ∧ ④⑤ `status` ∈ {`approved`, `stale`}(TP-03 ⑥, D-74) | "확정 회차 수(n화)보다 적게 줄일 수 없습니다" / "조정안 작성 후 ④⑤가 바뀌었습니다. 새로 요청하세요" / "④⑤가 수정 중입니다. 승인하거나 승인본으로 되돌린 뒤 승인하세요" |

**경고(`warn`) 승인 흐름**: 승인/확정 버튼 클릭 → 사유 입력 모달(경고 항목·근거 요약 표시, 글자 수 카운터 "n/2,000", 10자 미만이면 확인 버튼 비활성) → 확인 시 `reason`과 함께 요청. `pass`면 모달 없이 바로 요청하되 선택 사유 입력란을 제공한다.

### 6.4 `Approval` 기록 규칙
| target | decision 값 | 만드는 전이 | reason | `copyright_report_id` |
|---|---|---|---|---|
| `document` | `approve` | TD-11 | `warn`이면 필수(10~2,000자), 아니면 선택 | 필수(최신 보고서) |
| `document` | `request_changes` | TD-12 | 선택(≤2,000자) | 현재 버전 대상 최신 보고서(있으면) |
| `episode_beats` | `approve` | TE-06 | 선택 | 없음 |
| `episode` | `approve` | TE-17 | `warn`이면 필수, 아니면 선택 | 필수 |
| `plan_revision` | `approve` / `reject` | TP-03 / TP-04 | 선택 | 없음 |

- `Approval`은 해당 전이와 **같은 트랜잭션**에서 만든다. 따라서 "승인됐는데 승인 시점 최신 보고서가 `block`이거나 `warn`인데 사유가 없는" 레코드는 생길 수 없다(KPI-5 = 0건 보장).
- `approver`는 소유자 계정 ID(D-06). `Approval`은 삭제·수정하지 않는다.

---

## 7. 회차 조정 상태 머신과 상태 영향 (`PlanRevision.status`)

### 7.1 상태 목록
| 상태 | 의미 | 진입 | 이탈 |
|---|---|---|---|
| `generating` | AI가 조정안(④ 남은 구간·⑤ 재구성 방향, 줄이기면 미회수 떡밥 목록·압축안)을 만드는 중 | TP-00 | TP-01, TP-02 |
| `proposed` | 조정안이 나와 사람 검토 대기 | TP-01, TP-05 | TP-03, TP-04 |
| `approved` | 승인되어 총 회차에 반영됨 | TP-03 | 없음(종료) |
| `rejected` | 사람이 거절 | TP-04 | 없음(종료) |
| `failed` | 조정안 생성 최종 실패 또는 취소 | TP-02 | 없음(종료) |

- 프로젝트당 `generating`/`proposed`인 조정은 **최대 1건**이다.
- 종료 상태 3개는 의도적으로 나가는 전이가 없다. 되돌리기는 기존 레코드를 바꾸지 않고 새 레코드를 만든다(TP-05).

### 7.2 전이 표
| ID | 현재 상태 | 이벤트 | 가드 조건(평가 순서) | 다음 상태 | 부수효과 |
|---|---|---|---|---|---|
| TP-00 | (없음) | `request_revision` (사용자: new_total 입력) | ① new_total은 1 이상 정수(상한은 Step 4) — 400 ② new_total ≠ 현재 `total_episodes` — 422 `TOTAL_UNCHANGED` ③ **new_total ≥ 확정 회차 수** — 422 `TOTAL_BELOW_LOCKED_COUNT` ④ 진행 중 조정 없음 — 409 `PLAN_REVISION_IN_PROGRESS` ⑤ ④·⑤가 모두 `approved` — 422 `PLAN_REVISION_PREREQUISITE`(D-39) | `generating` | `PlanRevision`(old_total=현재 총 회차, new_total, 근거=④⑤ `approved_version_id`) 생성, `jobs`(type=`plan_revision`) 등록 |
| TP-01 | `generating` | `generation_succeeded` (워커) | — | `proposed` | `diff`(④ 남은 구간 변경안·⑤ 회차 증감, 줄이기면 미회수 떡밥·압축안) 저장 |
| TP-02 | `generating` | `generation_failed` (워커: 재시도 소진·비재시도 오류·취소) | — | `failed` | 총 회차·문서·회차 상태 변화 없음 |
| TP-03 | `proposed` | `approve` (사용자) | ① `G-NO-EPISODE-JOB` ② ④⑤에 활성 작업 없음 — 409 `JOB_ALREADY_RUNNING` ③ **new_total ≥ 확정 회차 수**(재검사) — 422 `TOTAL_BELOW_LOCKED_COUNT` ④ ④⑤의 현재 `approved_version_id` = 요청 시 근거 — 422 `PLAN_REVISION_OUTDATED` ⑥ ④⑤ `status` ∈ {`approved`, `stale`} — 422 `PLAN_REVISION_PREREQUISITE`(D-74) | `approved` | `Approval`(target=`plan_revision`, decision=`approve`) 생성, `approved_at`, `Project.total_episodes = new_total`, 늘리기면 TE-00, 줄이기면 TE-19·TE-20, ④⑤ → TD-15(`stale`), 집필 게이트 닫힘 |
| TP-04 | `proposed` | `reject` (사용자) | — | `rejected` | `Approval`(decision=`reject`) 생성. 변화 없음 |
| TP-05 | (없음) | `revert_revision` (사용자: 승인된 조정 R 되돌리기) | ① R `status = approved` — 409 `PLAN_REVISION_INVALID_TRANSITION` ② **R이 최신 승인 조정**(프로젝트에서 `approved_at` 최대) — 409 `PLAN_REVISION_NOT_LATEST`(D-78) ③ TP-00의 ②~⑤와 같음(new_total = R.old_total) | `proposed` | 새 `PlanRevision`(`reverts_revision_id = R`) 생성. AI 생성 없이 `diff`를 R 직전 ④⑤ 승인본 기준으로 채운다. 승인(TP-03) 후 사용자는 ④⑤를 R 직전 승인 버전으로 되돌리기(TD-05)해 재승인할 수 있다 |

**"확정 회차 수 미만으로 축소 불가"의 가드 위치**: TP-00 ③, TP-03 ③, TP-05(TP-00 ③ 준용). 요청과 승인 사이에 회차가 더 확정될 수 있으므로 승인 시 다시 검사한다.

```mermaid
stateDiagram-v2
    [*] --> generating: TP-00 request_revision
    [*] --> proposed: TP-05 revert_revision
    generating --> proposed: TP-01 생성 성공
    generating --> failed: TP-02 실패·취소
    proposed --> approved: TP-03 approve
    proposed --> rejected: TP-04 reject
    approved --> [*]
    rejected --> [*]
    failed --> [*]
```

### 7.3 회차 조정 승인 시 상태 영향 요약
| 대상 | 영향 | 전이 |
|---|---|---|
| ④ 전체 구성 | `stale`(`stale_reason = plan_revision`). 문서 상태는 문서 단위이므로 ④ 전체가 stale이지만, 재생성 범위는 "남은 구간"(마지막 확정 회차+1 ~ 새 총 회차)으로 한정하고 확정 구간 내용은 유지한다(생성 규칙은 Step 6·10) | TD-15 |
| ⑤ 회차별 아웃라인 | `stale`(`plan_revision`). 남은 구간 회차의 아웃라인을 다시 만든다 | TD-15 |
| ①②③⑥ | 영향 없음 | — |
| 집필 게이트 | 닫힘 → **집필 일시 정지**. ④ 재승인 → ⑤ 재승인 후 다시 열림 | 4장 |
| 확정 회차 | 영향 없음 | — |
| 진행 중 회차(번호 ≤ 새 총 회차) | 상태 유지. ④⑤가 새 내용으로 승인되는 시점에 TE-18로 `beats_draft` | TE-18 |
| 진행 중 회차(번호 > 새 총 회차) | `discarded`(새 총 회차 = 확정 회차 수로 줄일 때만 발생) | TE-19 |
| `pending` 회차 | 늘리기: 추가 생성 / 줄이기: 번호 > 새 총 회차인 행 삭제 | TE-00 / TE-20 |

예: 총 100화, 40화까지 확정, 41화 `in_review`인 상태에서 60화로 줄이기 승인 → `total_episodes = 60`, 61~100화 `pending` 행 삭제, 41화는 `in_review` 유지(게이트 닫힘으로 확정 불가), ④⑤ `stale`. ④(41~60화 구간 재구성) 승인 시 41화 → `beats_draft`, ⑤ 승인 후 게이트가 열리면 41화 비트부터 다시 승인한다. 같은 상황에서 40화로 줄이면 41화는 `discarded`.

---

## 8. 비동기 작업 실패 시 상태 복구 규칙

"실패"는 Step 10의 재시도 정책을 모두 소진했거나, 재시도하지 않는 오류(`NonRetryableExternalError`, `01-architecture` 6.1)이거나, 사용자가 작업을 취소한 경우다. 재시도 중에는 상태를 바꾸지 않는다.

| 작업(type) | 시작 시 상태 → 진행 중 상태 | 실패·취소 시 복구 | 남는 데이터 | 전이 |
|---|---|---|---|---|
| 기획 문서 생성·AI 수정 요청(`document_generation`) | 상태 변화 없음(활성 작업만 생김) | 상태 그대로 | 새 버전 없음. `jobs` 오류 요약 | TD-04 |
| 문서 저작권 검사(`copyright_check`) | `draft`/`stale` → `copyright_check` | `check_entry`(`draft` 또는 `stale`) | 보고서 없음 | TD-10 |
| 비트 생성(`beat_generation`) | 상태 변화 없음 | 상태 그대로 | 새 비트 버전 없음 | TE-03 |
| 본문 생성·재생성(`episode_generation`, 분량 재조정 포함) | `beats_approved`/`in_review`/`editing`/`blocked` → `generating` | `pre_job_status` | 새 회차 버전 없음(부분 스트림 폐기). 단, 기본 생성이 성공하고 **분량 재조정만** 실패하면 실패로 보지 않고 마지막 성공 결과를 저장해 TE-09로 진행(분량 경고 표시) | TE-10 |
| 회차 자동 검사(`consistency_check` + `copyright_check`) | `generating`/`editing` → `checking` | `editing`(재검사 필요) | 완료된 검사 결과는 저장 | TE-13 |
| 회차 조정안 생성(`plan_revision`) | (없음) → `generating` | `failed` | 총 회차·문서·회차 변화 없음 | TP-02 |
| 회차 요약·상태 기록(`episode_summary`, `state_extraction`) | `locked` 유지 | `locked` 유지, n+1화 생성 차단 | 요약 없음 | 5.4 |

- **작업 결과 저장 시점의 기대 상태 확인**(`01-architecture` 5.3): 핸들러는 결과 저장 트랜잭션에서 대상의 현재 상태가 위 "진행 중 상태"와 같은지 확인한다. 다르면(예: 대상이 삭제됨, 회차가 `discarded`가 됨) 결과를 저장하지 않고 `jobs.status = canceled`로 끝낸다. 1.4의 `G-NOJOB` 때문에 정상 흐름에서는 생기지 않으며, 이 확인은 방어용이다.
- 워커가 비정상 종료해 `running`으로 남은 작업은 Step 10의 타임아웃 처리로 `failed`가 되고, 그때 위 복구 규칙을 적용한다.
- 모든 실패는 SSE `job.failed`(대상 ID, 작업 type, 사용자용 메시지)를 발행하고, 복구된 상태는 `entity.updated`로 알린다.

---

## 9. 코드값·에러 코드 목록 (후속 문서 계약)

### 9.1 상태 코드값
| enum(가칭) | 값 | 사용처 |
|---|---|---|
| `document_status` | `draft`, `copyright_check`, `in_review`, `approved`, `blocked`, `stale` | `Document.status` |
| `stale_reason` | `upstream_changed`, `project_settings_changed`, `plan_revision` | `Document.stale_reason` |
| `episode_status` | `pending`, `beats_draft`, `beats_approved`, `generating`, `checking`, `in_review`, `editing`, `blocked`, `locked`, `discarded` | `Episode.status` |
| `plan_revision_status` | `generating`, `proposed`, `approved`, `rejected`, `failed` | `PlanRevision.status` |
| `copyright_verdict` | `pass`, `warn`, `block` | `CopyrightReport.verdict`, 항목별 판정 |
| `approval_target` | `document`, `episode_beats`, `episode`, `plan_revision` | `Approval.target_type` |
| `approval_decision` | `approve`, `request_changes`, `reject` | `Approval.decision` |

Step 8은 위 값과 1:1로 같은 enum을 만들고, 값을 추가·삭제하려면 이 문서를 먼저 고친다.

### 9.2 에러 코드
| 코드 | HTTP | 클래스(`01-architecture` 6장) | 발생 전이 |
|---|---|---|---|
| `DOCUMENT_INVALID_TRANSITION` | 409 | `ConflictError` | 문서: 현재 상태에서 정의되지 않은 이벤트 |
| `EPISODE_INVALID_TRANSITION` | 409 | `ConflictError` | 회차: 현재 상태에서 정의되지 않은 이벤트(확정 회차 수정 포함) |
| `PLAN_REVISION_INVALID_TRANSITION` | 409 | `ConflictError` | 회차 조정: 정의되지 않은 이벤트 |
| `JOB_ALREADY_RUNNING` | 409 | `ConflictError` | `G-NOJOB`, TP-03 ② |
| `EPISODE_JOB_RUNNING` | 409 | `ConflictError` | `G-NO-EPISODE-JOB`(TD-11, TP-03) |
| `PLAN_REVISION_IN_PROGRESS` | 409 | `ConflictError` | TP-00 ④, TP-05 |
| `PLAN_REVISION_NOT_LATEST` | 409 | `ConflictError` | TP-05 ②(D-78) |
| `DOCUMENT_DEPENDENCY_NOT_APPROVED` | 422 | `GateError` | `G-DEPS`(TD-01, TD-06, TD-07, TD-11) |
| `DOCUMENT_BASIS_OUTDATED` | 422 | `GateError` | `G-BASIS`(TD-11) |
| `RECONFIRM_NOT_ALLOWED` | 422 | `GateError` | TD-07(`stale_reason = plan_revision`) |
| `CONTENT_EMPTY` | 422 | `GateError` | `G-NONEMPTY`(TD-06, TE-15, TE-17), TD-01(AI 수정 요청) |
| `BLOCKED_CONTENT_UNCHANGED` | 422 | `GateError` | `G-NOT-BLOCKED-HASH`(TD-06, TE-15) |
| `COPYRIGHT_REPORT_MISSING` | 422 | `GateError` | `G-REPORT`(TD-11, TE-17) |
| `COPYRIGHT_BLOCKED` | 422 | `GateError` | `G-REPORT`, `blocked` 상태에서 승인·확정 요청 |
| `WARN_REASON_REQUIRED` | 422 | `GateError` | `G-REASON`(TD-11, TE-17) |
| `WRITING_GATE_CLOSED` | 422 | `GateError` | `G-GATE`(TE-01, TE-06, TE-07, TE-08, TE-15, TE-17) |
| `EPISODE_ORDER_VIOLATION` | 422 | `GateError` | `G-ORDER`(TE-01, TE-07, TE-17) |
| `STORY_STATE_NOT_READY` | 422 | `GateError` | `G-STATE-READY`(TE-01, TE-07) |
| `BEATS_INVALID` | 422 | `GateError` | `G-BEATS`(TE-06, TE-07) |
| `EPISODE_VERSION_INCOMPATIBLE` | 422 | `GateError` | TE-14(되돌리기: 구간 수 ≠ 비트 수, D-659) |
| `TOTAL_UNCHANGED` | 422 | `GateError` | TP-00 ② |
| `TOTAL_BELOW_LOCKED_COUNT` | 422 | `GateError` | TP-00 ③, TP-03 ③ |
| `PLAN_REVISION_PREREQUISITE` | 422 | `GateError` | TP-00 ⑤, TP-03 ⑥(D-74), TP-05(TP-00 ⑤ 준용) |
| `PLAN_REVISION_OUTDATED` | 422 | `GateError` | TP-03 ④ |

### 9.3 구현 형태
```ts
// src/server/domain/document/state-machine.ts (episode·plan-revision도 같은 형태)
// 가드 판정에 필요한 값은 이벤트에 싣는다(D-613).
export type DocumentEvent =
  | { type: 'generate_requested'; mode: 'generate' | 'revise' }
  | { type: 'generation_succeeded'; mode: 'generate' | 'revise'; basis: DocumentBasis;
      basisFresh: boolean; matchesBlockedHash: boolean }   // mode·basis는 TD-01 작업 payload 값
  | { type: 'generation_failed'; canceled: boolean }
  | { type: 'human_edit_saved'; charCount: number } | { type: 'reverted'; charCount: number }
  | { type: 'submit' } | { type: 'reconfirm' }
  | { type: 'check_completed'; verdict: 'pass' | 'warn' | 'block'; reportVersionId: string }
  | { type: 'check_failed'; canceled: boolean }
  | { type: 'approve'; reason?: string } | { type: 'request_changes'; reason?: string }
  | { type: 'upstream_approved_changed'; source: DocumentType }
  | { type: 'project_settings_changed' }
  | { type: 'plan_revision_approved'; planRevisionId: string };

// 가드에 필요한 사실(ctx)은 서비스가 트랜잭션 안에서 조회해 넘긴다. 함수는 DB를 모른다.
export interface DocumentGuardContext {
  hasActiveJob: boolean;                 // G-NOJOB
  hasRunningEpisodeJob: boolean;         // G-NO-EPISODE-JOB
  documents: Record<DocumentType, { status: DocumentStatus; approvedVersionId: string | null }>; // G-DEPS·G-BASIS
  projectSettingsRev: number;            // ①의 G-BASIS
  currentVersion: { id: string; charCount: number; contentHash: string } | null;
  blockedContentHashes: readonly string[];                       // G-NOT-BLOCKED-HASH
  latestReport: { id: string; verdict: CopyrightVerdict } | null; // G-REPORT(현재 버전 대상 최신)
}

export function initialDocumentStates(): DocumentStateSnapshot[]; // TD-00(6종 draft, 위상 순서)
export function transitionDocument(
  doc: DocumentStateSnapshot, event: DocumentEvent, ctx: DocumentGuardContext,
): Result<{ next: DocumentStatus; effects: DocumentEffect[] }, GuardFailure>;
```
- 실패는 `GuardFailure { code: ErrorCode; details? }`로 돌려주고 throw하지 않는다. `DocumentEffect`는 2.3 "부수효과" 열을 판별 유니언으로 옮긴 것이고, 서비스가 같은 트랜잭션에서 실행한다(큐 등록은 커밋 후, 1.2-3)(D-612).
- 가드 평가 순서는 1.3이다. 단, 워커 결과(TD-02~TD-04, TD-08~TD-10)와 시스템 전파(TD-13~TD-15) 이벤트는 자기 작업이 곧 활성 작업이므로 `G-NOJOB`을 보지 않는다(D-612).
- TD-00은 이전 상태가 없으므로 `transitionDocument`가 아니라 `initialDocumentStates()`로 만든다(D-614).
- TD-08/09에서 보고서 대상 버전이 현재 버전과 다르면 실패가 아니라 상태 변화 없이 보고서 저장·작업 종료 효과만 돌려준다. TD-13의 "전이적 하위가 아님", TD-14의 type ≠ ①, TD-15의 type ∉ {④,⑤}는 `DOCUMENT_INVALID_TRANSITION`이다(D-614·D-619).
- TD-14의 설정 리비전 +1(D-42)은 ① 상태와 무관하게 일어나야 하므로 문서 전이 효과가 아니라 프로젝트 도메인이 맡는다. 대상 문서는 `computeSettingsChangeTargets`, 3.2 전파 대상은 `computeStaleTargets`가 위상 순서로 계산한다(D-614·D-615). 집필 게이트(4장)는 `writing-gate.ts`의 `evaluateWritingGate`가 판정한다.
- 회차(`src/server/domain/episode/state-machine.ts`)도 같은 형태다(D-651~D-659).
  - `transitionEpisode(ep, event, ctx): Result<{ next: EpisodeStatus; effects: EpisodeEffect[] }, GuardFailure>`. 이벤트 이름은 5.2 이벤트 열 그대로이고(TE-11·12는 `checks_completed`, TE-19·20은 `plan_revision_approved` 하나), 되돌리기는 별도 이벤트 `body_reverted { versionSegments }`(TE-14)다. 가드 값은 이벤트에 싣는다: `regenerate_body { mode: 'full' | 'beat'; beatIndex? }`, `generation_succeeded { mode; matchesBlockedHash }`, `*_failed { canceled }`, `checks_completed { verdict; reportVersionId }`, `body_edited { bodyLength }`(코드포인트 수), `approve_beats`·`lock { reason? }`, `document_approved_content_changed { documents }`, `plan_revision_approved { planRevisionId; newTotal }`(D-652·D-653).
  - `EpisodeGuardContext`는 `hasActiveJob`, `writingGate`(4장 `evaluateWritingGate` 결과), `previousEpisode`(n−1화 비폐기 행, 없으면 `null` → `G-ORDER` 위반), `storyState { previousSummaryExists; latestAsOfEpisode; summaryFailed }`, `currentBeats`, `currentVersion`, `blockedContentHashes`, `latestReport`다(D-653·D-661).
  - 평가 순서는 1.3(종료 상태 예외 포함)이고, `G-NOJOB`은 사용자 이벤트(TE-01·05~08·14~17)만 본다. 서비스는 낙관적 잠금(`VERSION_CONFLICT`)을 상태 확인 뒤에 보려고 공개 함수 `isEpisodeEventAllowed(status, eventType)`를 먼저 부른다(D-659·D-662).
  - TE-00은 `planEpisodeRows({ existingMaxNumber, newTotal })`(새 번호 목록, 모두 `pending`)로 만든다. TE-20은 결과 형태를 유지하려고 `next = 'pending'` + 효과 `delete_episode`로 표현하고, TE-19·20에서 "번호 > 새 총 회차"가 아니면 `EPISODE_INVALID_TRANSITION`이다(D-655).
  - TE-18 허용 상태는 `beats_approved`·`in_review`·`editing`·`blocked`(`EPISODE_STATUSES_RESET_ON_DOCUMENT_CHANGE`)이고, `pending`·`beats_draft`는 서비스가 대상에서 빼므로 상태 머신에서는 `EPISODE_INVALID_TRANSITION`이다(D-656).
  - 워커 결과의 허용 상태는 TE-02·03 = TE-01 허용 상태, TE-09·10 = `generating`, TE-11~13 = `checking`이다. TE-11·12에서 보고서 대상 버전 ≠ 현재 버전이면 실패가 아니라 상태 변화 없이 결과 저장·작업 종료 효과만 돌려주고, TE-10에서 `pre_job_status`가 `null`이면 불변식 위반(07 `episodes` CHECK)으로 throw한다(D-657).
  - TE-09 버전 출처는 TE-07 진입(`pre_job_status = beats_approved`)이면 `ai_generate`, 아니면 `mode`에 따라 `ai_regenerate_full`·`ai_regenerate_beat`이다. 차단 해시와 같으면 `editing` + 작업 경고 `blocked_content_unchanged`(EC-EP-10)다(D-658).
- 전이 표의 각 행은 단위 테스트 1개 이상과 대응한다(행 ID를 테스트 이름에 넣는다. 예: `TD-11 warn 판정은 사유 10자 미만이면 WARN_REASON_REQUIRED`). Step 15가 추적 표를 만든다.

---

## 10. 자기 검증 결과

| 검증 기준(spec-plan Step 3) | 결과 | 근거 |
|---|---|---|
| 모든 상태에 들어오는/나가는 전이가 정의되어 있고 도달 불가 상태가 없다 | 충족 | 문서: 2.1 표에 6개 상태 모두 진입·이탈 전이 ID 명시. 초기 `draft`(TD-00)에서 TD-06→TD-08→TD-11로 `approved`, TD-09로 `blocked`, TD-13으로 `stale`에 도달. 종료 상태 없음. 회차: 5.1 표에 10개 상태 모두 진입 전이 명시, `pending`→TE-02→TE-06→TE-07→TE-09→TE-11→TE-17로 `locked`, TE-12로 `blocked`, TE-14로 `editing`, TE-19로 `discarded`에 도달. 나가는 전이가 없는 `locked`·`discarded`는 종료 상태로 명시. 회차 조정: 7.1 표에 5개 상태 진입·이탈 명시, 종료 상태 3개 명시. 판정 상태: 6.2 다이어그램 |
| 기획안 3장 문서 상태 다이어그램의 모든 화살표가 전이 표에 대응된다 | 충족 | 2.6 대응 표(화살표 8종 → TD-02~TD-15) |
| 의존 그래프가 기획안 3장 표(①~⑥ 의존 관계)와 정확히 일치한다 | 충족 | 3.1 표의 "직접 의존" 열이 00-overview 7.2 "의존 문서" 열과 동일: ①=사용자 입력, ②=①, ③=①②, ④=①②③, ⑤=④, ⑥=①③ |
| "차단 상태에서 승인 불가"가 가드로 명시 | 충족 | `G-REPORT`(최신 판정 `block`이면 `COPYRIGHT_BLOCKED`), TD-11·TE-17에 적용. `blocked`에는 승인·확정 전이 없음(1.3-3, 2.3, 5.2) |
| "n화 확정 전 n+1화 생성 불가"가 가드로 명시 | 충족 | `G-ORDER`를 TE-01·TE-07·TE-17에 적용(5.2 "순차 확정 규칙의 가드 위치") |
| "확정 회차 수 미만으로 축소 불가"가 가드로 명시 | 충족 | TP-00 ③, TP-03 ③, TP-05(`TOTAL_BELOW_LOCKED_COUNT`) |
| 의존 문서(00-overview)와 모순 없음 | 충족 | 상태 코드값 6종·판정 3종·용어(집필 게이트, 순차 확정, 회차 조정, 남은 구간)·경고 사유 필수·차단 승인 불가·확정 회차 불변(A-4)을 그대로 사용. 00-overview가 Step 3에 위임한 회차 상태 코드값은 9.1에서 정의 |
