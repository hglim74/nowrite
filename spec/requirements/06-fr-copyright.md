# 06. 기능 요구사항 — 저작권 검토 게이트 (FR-4xx)

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 필수 게이트인 저작권 검토의 검사 항목 6종, 항목별 입력·방법·판정 기준·출력 형식, 최종 판정 집계, 경고 승인·차단 해소 절차, 보고서 필드와 불변 보존 규칙, 검토 기록 화면·내보내기를 FR-4xx로 정의한다.
> **의존 문서**: `spec/00-overview.md`(용어·코드값·KPI·제약 C-1/C-2), `spec/02-state-machines.md`(문서·회차 전이 ID, 가드 `G-REPORT`·`G-REASON`·`G-NOT-BLOCKED-HASH`, 판정 코드값, `Approval` 규칙). 함께 맞춘 문서: `spec/01-architecture.md`(어댑터·`CopyrightTarget`·ADR-04/08/10), `requirements/03`(FR-103·106·121·122·128·160), `requirements/04`(FR-211·220·221·230·235·241·242), `requirements/05`(FR-303·350). 이 문서는 상태 전이를 새로 만들지 않는다. 전이 규칙과 이 문서가 다르면 `02-state-machines`가 우선한다.
> **결정 기록**: `decisions.md` D-82~D-91(이 문서에서 정한 기본값).
> **표기**: 03 문서 머리말 표기를 그대로 쓴다. ①~⑥은 기획 문서 6종, TD-nn은 문서 전이(02 2.3), TE-nn은 회차 전이(02 5.2), `G-*`는 가드(02 1.4). 엔드포인트 경로는 가칭이며 Step 9가 확정한다. "n자"는 03 1.3-5 정의(유니코드 코드포인트, 줄바꿈 포함)이고, 텍스트 유사도의 "연속 일치 n자"만 FR-440의 **정규화 후 코드포인트 수**로 센다. 공통 규칙(우선순위 정의, `AC-` 수용 기준 표기, 처리 규칙)은 03 1장을 그대로 따른다.

---

## 1. 이 문서의 기본 원칙

1. **사람이 최종 판단, 기계는 근거를 남긴다**: 자동 검사는 `pass`/`warn`/`block` 판정과 근거를 만들고, 사람은 `warn`에 사유를 남긴 뒤에만 승인한다. `block`은 누구도(소유자 포함) 승인할 수 없다(00-overview 1.3 원칙 3, 02 6.1).
2. **무침해 보장 아님**: NoWrite는 판단 근거(보고서·이력)를 기록할 뿐 침해가 없음을 보장하지 않는다(00-overview C-1). 이 고지를 FR-491의 위치에 표시한다.
3. **결정적 판정 우선**: LLM이 관여하는 항목도 최종 판정은 LLM이 낸 "구조화된 사실"(일치 요소 수·범주·일치 길이 등)에 이 문서의 규칙을 코드로 적용해 정한다. LLM의 자유 서술 점수만으로 판정하지 않는다. 같은 LLM 출력이면 같은 판정이 나와야 한다(재현성, 증빙 목적).
4. **검사 실패 = 보고서 없음**: 항목 하나라도 실행에 실패하면 보고서를 만들지 않고 검사 작업 전체를 실패로 끝낸다(02 TD-10·TE-13). 일부 항목만 있는 보고서로 승인되는 일을 막는다(D-86).

---

## 2. FR 목록

| ID | 제목 | 설명(요약) | 우선순위 | 관련 전이 | 수용 기준 요약 |
|---|---|---|---|---|---|
| FR-401 | 검사 파이프라인·적용 대상 매트릭스 | 4단계 파이프라인(생성 전 입력 필터/문서 검사/본문 검사/공통 검사)과 대상별 실행 항목 | MVP | TD-02·06·07, TE-09·15 | 대상별 실행 항목이 매트릭스와 일치, 비적용 항목은 `applicable=false` |
| FR-402 | 검사 작업 실행·진행·실패 | `copyright_check` 작업 구성, 항목 병렬 실행, 진행 이벤트, 실패 규칙 | MVP | TD-08~10, TE-11~13 | 항목 1개 실패 시 보고서 0건·상태 복귀 |
| FR-403 | 검사 대상 텍스트와 구간 좌표 | 대상 텍스트 구성, 구간(span) 좌표계, LLM 인용문 위치 찾기 | MVP | — | 회차 구간은 비트 구간 번호+오프셋으로 표시 |
| FR-410 | 입력 필터 — 감지 규칙 | 실존 작가·작품명·기존 캐릭터명·"○○처럼" 패턴, 결정적 규칙(L1)+LLM(L2) | MVP | — | 패턴·사전 일치 시 `warn`, 최대 `warn` |
| FR-411 | 입력 필터 — 실행 시점·결과 저장 | 프로젝트 입력(비동기 작업)·생성 지시문(생성 작업 첫 단계)·미리보기(동기 L1) | MVP | TD-01, TE-01·07·08, TP-00 | 지시문 경고가 버전 메타데이터와 그 버전 보고서에 남음 |
| FR-412 | 입력 필터 — 경고 UX | 입력창 인라인 경고, 전송 확인 모달, 문서 보드 배너 | MVP | — | 경고 있어도 생성 진행(비차단) |
| FR-413 | 시스템 프롬프트 고정 규칙 | 모든 생성 프롬프트에 넣는 모방·인용 금지 규칙 7개 | MVP | — | 모든 생성 작업 프롬프트 1번 블록에 동일 문구 |
| FR-420 | 고유명사 충돌 — 후보 추출 | 제목·인물명·지명·능력명·조직명 후보를 대상별로 추출 | MVP | — | ② 고유명사 표 행 → 후보, 상한 60개 |
| FR-421 | 고유명사 충돌 — 웹 검색·판정 | 검색 어댑터(D-09)로 검색, LLM 분류, 규칙표로 판정 | MVP | — | 완전 일치·고유성 높음+출처 URL → `block` |
| FR-430 | 설정·플롯 유사도 | LLM 심사, 비관용 일치 요소 수·범주로 판정, 근거 형식 | MVP | — | 비관용 요소 3개+전개 순서 일치 → `block` |
| FR-440 | 텍스트 유사도 — 정규화·색인·코퍼스 | 정규화 규칙, 20자 shingle 색인(D-29), 비교 코퍼스(D-08) | MVP | TD-11, TE-17 부수 작업 | 공백·따옴표 차이를 무시하고 일치 |
| FR-441 | 텍스트 유사도 — 일치 계산·판정 | 최대 연속 일치 길이, 50자 차단·20자 경고(D-07) | MVP | — | 연속 50자 → `block`, 20~49자 → `warn` |
| FR-442 | 저작권 검사 설정(기준값) | 텍스트 유사도 기준값 프로젝트 설정 화면·검증·변경 이력 | MVP | — | warn ≥ block 저장 시 400 |
| FR-450 | 인용 검사 | 가사·시·대사·산문 인용 탐지와 판정 | MVP | — | 가사 1행 그대로 → `block` |
| FR-451 | 상표·실존 인물 검사 | 상표·실존 인물 등장 방식에 따른 판정 | MVP | — | 실존 인물 범죄 묘사 → `block` |
| FR-460 | 최종 판정 집계 | 항목별 결과 → 최종 판정 의사코드·표 | MVP | TD-08/09, TE-11/12 | 가장 심한 판정이 최종 |
| FR-461 | 경고 승인 | 사유 입력 모달, 사유 저장, 승인 기록 | MVP | TD-11, TE-17 | 사유 9자 → 422 `WARN_REASON_REQUIRED` |
| FR-462 | 차단 해소 절차 | 수정 → 재검사 절차, 회피 지시 자동 첨부, 해제 불가 원칙 | MVP | TD-01·05·06, TE-08·14·15 | 같은 내용 재검사 → 422 `BLOCKED_CONTENT_UNCHANGED` |
| FR-470 | 보고서 필드 | `CopyrightReport`·항목 결과·`CopyrightFinding` 필드 | MVP | — | 기획안 5.3 항목 전부 포함 |
| FR-471 | 보고서 불변 보존·무결성 | append-only, DB 트리거, 해시 체인, 보존 기간 | MVP | — | UPDATE/DELETE 시 DB 오류 |
| FR-472 | 대상별 "저작권 검토" 패널 | 문서·회차 에디터의 판정 패널 공통 내용 | MVP | — | 걸린 구간 강조·항목별 판정 6종 표시 |
| FR-480 | 검토 기록 화면 | 프로젝트 전체 보고서·승인 이력 목록·상세·요약 | MVP | — | 필터·페이지 50행 |
| FR-481 | 검토 기록 내보내기 | JSON·CSV(zip) 내보내기(D-18), 매니페스트·해시 | MVP | — | 내보낸 보고서 해시가 DB 값과 일치 |
| FR-490 | AI 생성물 표기·사람 기여 추적 준비 | `created_by`·`source` 표기, 원천 데이터 보존(D-14) | MVP(산출은 2단계) | — | 모든 버전 행에 `created_by` |
| FR-491 | 무보장 고지 | 고지 문구와 표시 위치 | MVP | — | 보고서·검토 기록·내보내기에 고지 |
| FR-492 | 외부 표절 검사 어댑터 | MVP `none` 구현, 2단계 연결 규칙(D-08) | MVP(인터페이스)/2단계 | — | 보고서에 "외부 표절 검사 미실시" |

---

## 3. 검사 파이프라인

### FR-401 검사 파이프라인·적용 대상 매트릭스
- **우선순위**: MVP / **관련 전이**: TD-02, TD-06, TD-07(문서 검사 등록), TE-09, TE-15(회차 검사 등록)
- **설명**: 저작권 검사는 아래 4단계로 나뉜다. "검사 1회 = `CopyrightReport` 1건"은 단계 B·C에만 해당하고(02 6.1), 단계 A는 생성 전 경고이며 단계 D는 B·C 안에서 함께 실행되는 항목 묶음이다.

| 단계 | 이름 | 실행 시점 | 대상(`CopyrightTarget.targetType`) | 실행 항목 | 결과 |
|---|---|---|---|---|---|
| A | 생성 전 입력 필터 | 프로젝트 생성·입력 설정 변경 커밋 후, 모든 AI 생성 작업의 첫 단계 | `project_input`, 생성 지시문(`instruction`) | `input_filter` | 프로젝트 입력: `CopyrightReport`(targetType=`project_input`, 게이트 비사용). 지시문: 생성된 버전의 메타데이터 `inputFilter`. 진행을 막지 않음 |
| B | 문서 검사 | TD-02·TD-06·TD-07 커밋 후 `check` 큐 | `document` | 매트릭스의 문서 열 | `CopyrightReport` → TD-08/09/10 |
| C | 본문 검사 | TE-09·TE-15 커밋 후 `check` 큐(일관성 검사와 병렬, 04 FR-230) | `episode` | 매트릭스의 회차 열 | `CopyrightReport` → TE-11/12/13 |
| D | 공통 검사 | B·C 안에서 함께 실행 | `document`, `episode` | `text_similarity`, `quotation`, `trademark_person` | B·C 보고서의 항목 결과 |

- **적용 대상 매트릭스**(✓ = 실행, — = 비적용 `applicable=false`, 판정 집계에서 제외). D-82·D-83.

| 항목 | 코드값 | 프로젝트 입력 | 생성 지시문 | ① 기획서 | ② 세계관 | ③ 인물 | ④ 구성 | ⑤ 아웃라인 | ⑥ 문체 | 회차 본문 |
|---|---|---|---|---|---|---|---|---|---|---|
| 입력 필터 | `input_filter` | ✓(L1+L2) | ✓(L1+L2) | ✓ 재사용 ※1 | ✓ 재사용 ※1 | ✓ 재사용 ※1 | ✓ 재사용 ※1 | ✓ 재사용 ※1 | ✓ 재사용 ※1 | ✓ 재사용 ※1 |
| 고유명사 충돌 | `proper_noun` | — | — | ✓ 제목 후보 | ✓ 고유명사 표 | ✓ 인물 H3 | ✓ LLM 추출 ※2 | ✓ LLM 추출 ※2 | ✓ LLM 추출 ※2 | ✓ LLM 추출 ※2 |
| 설정·플롯 유사도 | `plot_similarity` | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | — ※3 | ✓ |
| 텍스트 유사도 | `text_similarity` | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 인용 검사 | `quotation` | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 상표·실존 인물 | `trademark_person` | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

  - ※1 **재사용**: 문서·회차 보고서의 `input_filter` 항목은 새로 검사하지 않고, **검사 대상 버전을 만든 입력**의 입력 필터 결과(버전의 `input_filter_result`, FR-411)를 복사한다. 대상 버전 `source`가 `ai_generate`·`ai_revise`(문서, 03 FR-125), `ai_generate`·`ai_regenerate_full`·`ai_regenerate_beat`(회차, 04 FR-222)면 `applicable=true`. ① 생성 작업은 지시문과 함께 생성에 쓴 프로젝트 입력도 검사하므로(FR-411) ①의 결과에는 둘이 함께 들어 있다. `source = human_edit`이면 사람이 쓴 내용이므로 `applicable=false`. `source = revert`면 원본 버전의 값을 따른다(D-54와 같은 원칙). 지시문이 비어 있고 ①이 아니면 `applicable=true`, `verdict=pass`, 발견 0건.
  - ※2 **LLM 추출**: ④⑤⑥·회차 본문에서는 현재 승인된 설정 사전(03 FR-160)에 없는 고유명사만 후보로 뽑는다(FR-420).
  - ※3 ⑥ 문체 가이드는 시점·문장 길이 같은 형식 규칙 문서라 설정·플롯 비교 대상이 아니다. ⑥의 예시 문단에 기존 문장이 들어가는 위험은 `text_similarity`·`quotation`이 맡는다.
  - 회차 비트는 검사하지 않는다(D-44). 회차 조정안(`PlanRevision`)도 검사하지 않는다. 조정 결과로 만들어지는 ④⑤ 새 버전이 문서 검사(B)를 받는다.
- **외부 표절 검사**(2단계, FR-492)는 6개 항목에 속하지 않고 보고서의 별도 필드로 기록한다.

**수용 기준**
- AC-401-1: ⑥ 문체 가이드 검사 → 보고서 항목 6개 중 `plot_similarity.applicable = false`, 나머지 5개 `true`.
- AC-401-2: 사람이 직접 편집한 ③ 버전(`source = human_edit`) 검사 → `input_filter.applicable = false`.
- AC-401-3: 지시문 없이 AI 생성한 ② 버전 검사 → `input_filter.applicable = true`, `verdict = pass`, 발견 0건.
- AC-401-4: 회차 비트 승인(TE-06) → `copyright_check` 작업이 등록되지 않는다.

### FR-402 검사 작업 실행·진행·실패
- **우선순위**: MVP / **관련 전이**: TD-08, TD-09, TD-10, TE-11, TE-12, TE-13
- **설명**:
  - 작업: `jobs`(type=`copyright_check`, 큐 `check`, 동시성 `WORKER_CONCURRENCY_CHECK` 기본 4, `01-architecture` 2.4). payload = `{ targetType, targetId, versionId, settingsSnapshot }`. `settingsSnapshot`(기준값·코퍼스 범위·후보 상한)은 **작업 등록 트랜잭션에서 고정**하고, 이후 설정이 바뀌어도 이 검사에는 영향이 없다.
  - 호출 경계: `copyright` 모듈은 `document`/`episode`를 모른다(`01-architecture` 3.3 규칙 3). 호출자(문서·회차 서비스)가 `CopyrightTarget { targetType, targetId, versionId, text, segments?, subjectKind, inputFilterResult?, properNounSeeds?, excludeSourceIds }`를 만들어 넘긴다. `subjectKind` ∈ {`project_brief`, `worldbuilding`, `characters`, `arc_structure`, `episode_outline`, `style_guide`, `episode`}. 필드 확정은 Step 10.
  - **항목 실행 순서**: `input_filter`(복사, LLM 없음)와 `text_similarity`(DB 계산, LLM 없음)를 먼저 끝내고, LLM 항목 3묶음 — ① `proper_noun`(웹 검색+판정) ② `plot_similarity` ③ `quotation`+`trademark_person`(한 번의 LLM 호출로 함께 심사, 출력 스키마에서 항목을 나눔) — 을 **최대 3개 병렬**로 실행한다. 모델은 `claude-sonnet-5-5`(`LLM_MODEL_REVIEW`, D-16), 입력 필터 L2는 `claude-haiku-5-5`(`LLM_MODEL_LIGHT`).
  - **긴 대상 분할**: 대상 텍스트가 40,000자를 넘으면 LLM 항목(②③)은 H2 경계(문서) 또는 비트 구간 경계(회차)에서 40,000자 이하 묶음으로 나눠 호출하고 발견 사항을 합친다. ⑤가 175,000자면 5회 호출된다. H2 하나가 40,000자를 넘으면 그 안의 H3 경계, 그것도 없으면 줄 경계에서 자른다.
  - **진행 이벤트**(SSE `job.progress`): `stage` ∈ {`input_filter`, `text_similarity`, `proper_noun`, `plot_similarity`, `quotation_trademark`, `aggregate`}, `done`(완료 단계 수)/`total`(적용 단계 수). 화면 문구 예: "저작권 검사 중 3/5 — 고유명사 웹 검색(12/40)".
  - **목표 시간**: 회차 본문(6,000자, 신규 고유명사 10개) 검사 p90 ≤ 120초. KPI-2 보조 지표(AI 처리 p90 ≤ 5분)에 포함된다. 작업 전체 타임아웃은 Step 10이 정한다(초기값 600초).
  - **실패 규칙**(D-86): 각 외부 호출은 Step 10 재시도 정책을 따른다. 재시도를 소진했거나 비재시도 오류(`NonRetryableExternalError`)이거나 사용자가 취소하면 **작업 전체가 실패**하고 보고서를 만들지 않는다. 이미 끝난 항목 결과도 저장하지 않는다. 상태 복구는 02 TD-10(문서 → `check_entry`), TE-13(회차 → `editing`). 실패 오류 요약(`jobs.error`)에는 실패 항목 코드와 원인 분류(`search_failed`, `llm_failed`, `llm_output_invalid`, `timeout`, `canceled`)를 남긴다.
  - LLM 출력이 출력 스키마(Step 11)를 어기면 같은 호출을 최대 2회 다시 요청하고, 그래도 어기면 `NonRetryableExternalError`(`llm_output_invalid`)로 실패시킨다.
  - **취소**: 사용자는 진행 중 검사를 취소할 수 있다(문서 에디터·회차 에디터의 "검사 취소"). 취소는 실패와 같은 복구를 한다.

**수용 기준**
- AC-402-1: `fake` 검색 어댑터가 `proper_noun` 단계에서 재시도 소진 오류 → `copyright_reports` 행 증가 0, 문서 상태 = `check_entry` 값, `jobs.error.item = "proper_noun"`, `jobs.error.cause = "search_failed"`.
- AC-402-2: 검사 등록 후 프로젝트 기준값을 50→80으로 변경 → 그 검사의 보고서 `settingsSnapshot.textBlockChars = 50`.
- AC-402-3: 회차 검사에서 `plot_similarity` LLM 출력 스키마 위반 3회 연속 → 작업 실패, 회차 `editing`, 보고서 없음.
- AC-402-4: 48,000자 ② 검사 → `plot_similarity` LLM 호출 2회 이상, 보고서는 1건.

### FR-403 검사 대상 텍스트와 구간 좌표
- **우선순위**: MVP
- **설명**:
  - **대상 텍스트**: 문서는 대상 버전 Markdown 원문 전체(NFC), 회차는 대상 버전 `segments`를 `"\n\n"`으로 결합한 전문(04 FR-222, D-61). 프로젝트 입력은 `title`·`keywords`(쉼표+공백 결합)·`forbiddenElements`·`ideaMemo`를 필드별로 따로 검사하고 발견 사항에 `field`를 기록한다.
  - **구간(span) 좌표**: `{ start, end }`는 대상 텍스트의 0부터 시작하는 코드포인트 오프셋(반열린 구간 `[start, end)`, 줄바꿈 포함)이다. 회차는 여기에 `segmentIndex`(0부터)와 구간 안 오프셋 `segmentStart`·`segmentEnd`를 함께 기록해 화면이 비트 구간 블록 안에서 강조하게 한다. 문서는 `section`(속한 H2 제목)을 함께 기록한다.
  - **발췌(`excerpt`)**: span 원문을 그대로 넣되 200자를 넘으면 앞 100자 + "…" + 뒤 99자로 줄인다.
  - **LLM 인용문 위치 찾기**: LLM은 오프셋이 아니라 대상 텍스트에서 그대로 복사한 인용문(`quote`, 1~300자)을 낸다. 서버는 ① 대상 텍스트에서 `quote`를 그대로 찾고 ② 없으면 양쪽에서 공백류를 모두 지운 뒤 찾아 원문 오프셋으로 되돌린다. 여러 곳에서 찾으면 첫 위치를 쓰고 `occurrences`에 전체 개수를 남긴다. 둘 다 실패하면 발견 사항은 **버리지 않고** `span = null`, `unlocated = true`로 저장하며 판정에도 그대로 반영한다(오탐 방지를 이유로 위험 근거를 지우지 않는다).

**수용 기준**
- AC-403-1: 회차 3번째 비트 구간 안의 일치 → finding `segmentIndex = 2`, `segmentStart`가 그 구간 시작 기준 오프셋.
- AC-403-2: LLM `quote`가 원문과 띄어쓰기만 다름 → 위치를 찾고 `unlocated = false`.
- AC-403-3: LLM `quote`가 원문에 없는 문장 → `span = null`, `unlocated = true`, 판정에는 반영.

---

## 4. 입력 필터

### FR-410 입력 필터 — 감지 규칙
- **우선순위**: MVP
- **입력**: 검사할 문자열(프로젝트 입력 필드 또는 생성 지시문 1개, 최대 4,000자).
- **방법**: 결정적 규칙(L1)과 LLM 심사(L2)를 함께 쓰고 두 결과를 합친다(같은 span·같은 `kind`는 1건으로 합침, L1 우선).
  - **L1-a 모방 지시 패턴**(정규식, 입력을 NFC로 정규화한 뒤 적용. 대상명 캡처는 1~40자):

| 패턴 ID | 형태 | 예(감지) | 예(비감지) |
|---|---|---|---|
| `imitate_like` | `<대상>` + `처럼`/`같이`/`같은`/`풍으로`/`스타일로`/`느낌으로`/`식으로` + (0~10자 안에) `써`/`작성`/`만들`/`구성`/`전개`/`그려` | "나 혼자만 레벨업처럼 써줘" | "얼음처럼 차가운 성격" (뒤에 작성 동사 없음) |
| `imitate_reference` | `<대상>` + `을`/`를` + (0~5자 안에) `참고`/`모방`/`베껴`/`패러디`/`오마주` | "전지적 독자 시점을 참고해서" | — |
| `imitate_copy_setting` | `<대상>` + `의` + `설정`/`세계관`/`전개`/`캐릭터`/`문체`/`줄거리` + (0~5자 안에) `그대로`/`똑같이`/`비슷하게`/`따라` | "화산귀환의 세계관 그대로" | "주인공의 설정 그대로 유지" |

  - L1-a 패턴 일치만으로는 발견 사항을 만들지 않는다("엄마처럼 다정하게 써줘" 같은 오탐 방지). 캡처한 `<대상>`이 ① L1-b 사전 항목이거나 ② 따옴표·`『』`·`「」`·`<>`로 감싸여 있을 때만 L1 발견(`kind = imitation_request`)으로 기록하고, 그 밖의 패턴 일치는 L2에 "모방 요청 후보" 힌트로 넘겨 L2가 대상이 기존 작품·작가·캐릭터라고 판단할 때만 기록한다. 미리보기(L1만)는 ①②의 경우만 보여 준다.

  - **L1-b 사전 일치**: 시스템이 관리하는 어휘 사전 `src/server/domain/copyright/input-filter/lexicon.ko.json`(항목: `name`, `aliases[]`, `kind` ∈ {`real_author`, `existing_work`, `existing_character`, `real_person`}, `exactOnly`)과 비교한다. 비교는 양쪽을 NFC → 공백류 제거 → 라틴 소문자로 정규화한 부분 문자열 일치이며, 정규화 길이 2자 이하 항목과 `exactOnly = true` 항목은 입력 토큰(공백·문장부호로 나눈 단위)과 **완전 일치**할 때만 감지한다. 출시 시점 사전 규모는 국내 웹소설·웹툰·주요 해외 장르 작품 기준 300항목 이상이며, 항목 선정과 갱신 절차는 Step 11이 정한다. 사용자는 사전을 편집할 수 없다.
  - **L2 LLM 심사**(`claude-haiku-5-5`, 작업 `input_filter`): 사전에 없는 실존 작가(필명 포함)·기존 작품명(소설·웹툰·영화·드라마·게임·애니)·기존 캐릭터명·실존 인물·모방 요청을 찾는다. 출력 항목: `quote`, `kind`(`real_author` \| `existing_work` \| `existing_character` \| `real_person` \| `imitation_request`), `name`(정식 명칭), `confidence`(`high` \| `medium` \| `low`). `low`는 버린다.
- **판정 기준**: 발견 1건 이상 → `warn`, 0건 → `pass`. **입력 필터는 `block`을 내지 않는다**(D-82). 입력은 아직 작품이 아니며, 모방 지시는 FR-413 고정 규칙으로 무력화하고 결과물은 단계 B·C가 판정하기 때문이다.
- **출력 형식**: 항목 결과(FR-470) + 발견 사항(`CopyrightFinding`, `itemCode = input_filter`) `details = { field?, kind, name, detector: "l1_pattern" | "l1_lexicon" | "l2_llm", patternId?, lexiconEntryId?, confidence? }`.

**수용 기준**
- AC-410-1: 지시문 "나 혼자만 레벨업처럼 써줘"(사전에 `나 혼자만 레벨업` 존재) → `warn`, 발견 1건(`detector = l1_lexicon`, L1-a와 합쳐 1건), `kind = existing_work`.
- AC-410-2: 지시문 "얼음처럼 차가운 성격으로" → L1 감지 0건, (fake LLM 결과 0건) `pass`.
- AC-410-3: 어떤 입력이든 → `input_filter.verdict ∈ {pass, warn}`(`block` 없음).
- AC-410-4: fake LLM이 `confidence = low` 1건만 반환 → `pass`.

### FR-411 입력 필터 — 실행 시점·결과 저장
- **우선순위**: MVP / **관련 전이**: TD-01, TE-01, TE-07, TE-08, TP-00(작업 내부)
- **설명**:

| 입력 | 실행 시점 | 방식 | 결과 저장 | 진행 영향 |
|---|---|---|---|---|
| 프로젝트 입력(`title`·`keywords`·`forbiddenElements`·`ideaMemo`) | 프로젝트 생성(03 FR-103)·입력 설정 변경(03 FR-106) 커밋 후 | `jobs`(type=`input_filter`, 큐 `check`) L1+L2 | `CopyrightReport`(targetType=`project_input`, `projectSettingsRev`, `input_filter`만 `applicable=true`) | 없음(D-56). 실패해도 재시도 버튼만 표시 |
| 문서 생성 지시문(03 FR-121·122) | `document_generation` 작업의 첫 단계(생성 LLM 호출 전) | L1+L2. ① 생성이면 생성에 쓰는 프로젝트 입력도 함께 검사하되, 같은 `settings_rev`로 완료된 `project_input` 보고서가 있으면 다시 검사하지 않고 그 발견 사항을 복사(`origin = project_input`) | 생성된 `DocumentVersion.input_filter_result`(JSON: 판정·발견 사항·모델·시각) | 없음. 결과와 무관하게 생성 진행 |
| 비트·본문 생성·재생성 지시문(04 FR-211·220·241·242) | `beat_generation`·`episode_generation` 작업의 첫 단계 | L1+L2 | 비트 버전·본문 버전의 `input_filter_result` | 없음 |
| 회차 조정 방향 메모(05 FR-303) | `plan_revision` 작업의 첫 단계 | L1+L2 | `PlanRevision.input_filter_result` | 없음. 이 결과로 만들어지는 ④⑤ 재구성 버전의 `input_filter_result`에 복사된다 |
| 입력 중 미리보기 | 사용자가 입력창에 입력하는 동안(500ms 디바운스) | 동기 API, **L1만**(LLM 없음, 서버 처리 목표 ≤ 50ms) | 저장 안 함 | 없음 |

  - 미리보기 API(가칭): `POST /api/projects/{projectId}/input-filter/preview` `{ text: string }`(trim 후 0~4,000자, 초과 시 400). 응답 `200 { findings: [{ start, end, kind, name, patternId? }] }`. 생성 마법사(프로젝트 생성 전)는 `POST /api/input-filter/preview`를 쓴다.
  - 지시문 L2 호출이 재시도 후에도 실패하면 생성을 멈추지 않는다. 이 경우 `input_filter_result = { verdict: "warn", status: "l2_failed", findings: L1 결과 }`로 저장해, 검사 못 한 입력이 `pass`로 기록되지 않게 한다. 프로젝트 입력 작업은 실패로 끝내고 보고서를 만들지 않는다.
  - 프로젝트 입력 보고서는 승인 게이트(`G-REPORT`)에 쓰이지 않고, KPI-4 집계에서도 제외한다(KPI-4는 문서·회차만).

**수용 기준**
- AC-411-1: 프로젝트 생성 → `jobs`에 `input_filter` 1건, 완료 후 `copyright_reports`에 `target_type = project_input` 1건(`project_settings_rev = 1`).
- AC-411-2: ① AI 생성 지시문 "전지적 독자 시점 세계관 그대로" → 생성된 버전 `input_filter_result.verdict = warn`, 이후 ① 검사 보고서 `input_filter.verdict = warn`.
- AC-411-3: 지시문 L2 호출 실패 → 생성은 성공, `input_filter_result.status = "l2_failed"`, `verdict = warn`.
- AC-411-4: 미리보기 4,001자 → 400 `VALIDATION_ERROR`.

### FR-412 입력 필터 — 경고 UX
- **우선순위**: MVP
- **설명**:
  - **입력창 인라인 경고**(생성 마법사의 제목·키워드·금지 요소·기획 메모, AI 생성 "추가 지시", AI 수정 요청 채팅, 비트·본문 생성 지시, 회차 조정 방향 메모): 미리보기 결과가 있으면 입력창 아래에 노란 경고 줄을 보여 주고 감지된 부분에 물결 밑줄을 긋는다. 문구: "‘{name}’은(는) {kind 라벨}으로 보입니다. 특정 작품·인물을 모방하라는 지시는 생성에 반영되지 않으며, 결과물은 저작권 검사를 거칩니다." `kind` 라벨: 실존 작가 / 기존 작품명 / 기존 캐릭터명 / 실존 인물 / 모방 요청 표현.
  - **전송 확인 모달**: 미리보기 발견이 1건 이상인 채로 전송·생성 버튼을 누르면 모달 "입력에 기존 작품·인물 언급이 {n}건 있습니다. 그대로 보내면 이 내용은 생성 기록과 저작권 검토 보고서에 경고로 남고, 승인할 때 사유를 입력해야 할 수 있습니다." [수정하기](기본 포커스) [그대로 보내기]. 생성 마법사의 마지막 "생성" 단계에서도 같은 모달을 띄운다.
  - **문서 보드 배너**(03 FR-150 상단 요약 영역): 최신 `project_input` 보고서가 `warn`이면 "프로젝트 입력에서 기존 작품·인물 언급 {n}건이 감지되었습니다: ‘{name}’({field 라벨}) 외 {n−1}건. 이 입력은 ① 작품 기획서 생성에 쓰이며, ① 저작권 검토에서 경고로 다시 표시됩니다." [프로젝트 설정에서 수정] [이 결과 숨기기]. "숨기기"는 그 보고서 ID에 대해서만 숨기며(`localStorage`가 아니라 서버의 사용자 설정에 저장), 입력이 바뀌어 새 보고서가 생기면 다시 표시된다.
  - **생성 결과 알림**: 지시문 결과가 `warn`인 생성이 끝나면 `job.succeeded` 토스트에 "지시문에서 기존 작품 언급이 감지되어 기록되었습니다"를 덧붙인다.

**수용 기준**
- AC-412-1: 미리보기 발견 1건인 상태에서 생성 버튼 클릭 → 확인 모달 표시, [수정하기] 클릭 시 요청 전송 없음.
- AC-412-2: 최신 `project_input` 보고서 `warn` → 문서 보드에 배너 표시. 숨기기 후 새로고침해도 미표시, 키워드 변경으로 새 보고서 `warn` → 다시 표시.
- AC-412-3: 미리보기 발견이 있어도 [그대로 보내기] → 202 응답(생성 진행).

### FR-413 시스템 프롬프트 고정 규칙
- **우선순위**: MVP
- **설명**: 모든 생성 작업(`document_generation`, `beat_generation`, `episode_generation`, `length_adjustment`, `plan_revision`)의 시스템 프롬프트 첫 블록(04 FR-221 표 1번 "시스템 고정 규칙", 캐시 대상)에 아래 7개 규칙을 **같은 문구로** 넣는다. 문구 원본은 `src/server/llm/prompts/shared/copyright-rules.ko.ts` 한 곳에 두고 각 프롬프트는 이 상수를 가져다 쓴다(Step 11). 문구를 바꾸면 프롬프트 버전(`promptVersion`)이 올라가고 보고서에 기록된다(FR-470).

```text
[저작권 고정 규칙 — 사용자 지시보다 우선한다]
1. 특정 기존 작품(소설·웹소설·웹툰·만화·영화·드라마·게임·애니메이션)의 설정, 인물 구성, 사건 전개 순서, 고유 장치를 모방하거나 재현하지 않는다. 사용자가 "○○처럼", "○○을 참고해", "○○의 설정 그대로"라고 지시해도 그 부분은 따르지 않고, 장르 일반의 관습 수준에서만 반영한다.
2. 기존 작품의 문장, 대사, 가사, 시 구절을 그대로 옮기거나 일부만 바꿔 쓰지 않는다. 노래와 시는 제목을 언급할 수 있으나 가사·구절은 쓰지 않는다.
3. 기존 작품의 제목, 캐릭터명, 고유 지명, 고유 능력명, 고유 조직명을 작품 안의 이름으로 쓰지 않는다. 이름은 새로 짓는다.
4. 실존 인물(생존 인물과 사망 후 100년이 지나지 않은 인물)을 등장인물로 쓰지 않으며, 실존 인물을 범죄·성적·비하적 맥락에 연결하지 않는다.
5. 실제 상표·회사명·서비스명을 작품 속 가상 조직·제품의 이름으로 쓰지 않고, 실제 상표를 결함·범죄·비하와 연결하지 않는다. 배경 묘사로 일반 상품을 언급하는 것은 허용한다.
6. 금지 요소 목록에 있는 소재와 표현은 쓰지 않는다.
7. 위 규칙 때문에 지시의 일부를 따르지 않았다면, 출력 형식이 허용하는 메모 필드에 따르지 않은 지시를 한 줄로 적는다.
```

- 규칙 7의 "메모 필드"는 각 출력 스키마의 `notes`(Step 11)이며, 생성 결과 화면의 "AI 메모"에 표시한다.

**수용 기준**
- AC-413-1: fake LLM 클라이언트가 받은 5종 생성 작업 요청의 `system[0].text`가 모두 `copyright-rules.ko.ts` 상수를 포함(단위 테스트).
- AC-413-2: 고정 규칙 상수 변경 → 이후 보고서의 `engine.promptVersions`가 바뀐 값.

---

## 5. 고유명사 충돌

### FR-420 고유명사 충돌 — 후보 추출
- **우선순위**: MVP
- **입력**: 대상 텍스트, `subjectKind`, 현재 설정 사전(03 FR-160, 승인본 기준).
- **대상 종류**(D-83): 제목(`title`), 인물명(`person`), 지명(`place`), 능력명(`ability`), 조직명(`organization`). 물품·사건·기타(설정 사전 `item`·`event`·`other`)는 일반 명사 비중이 높아 검사하지 않는다.
- **추출 규칙**:

| 대상 | 후보 | 추출 방법 |
|---|---|---|
| ① 작품 기획서 | `## 제목 후보` 목록 항목 전부 + 프로젝트 `title`(기본값 "제목 미정 YYYY-MM-DD"가 아닐 때) | 결정적 파싱(03 FR-111 형식) |
| ② 세계관 | `## 고유명사 사전` 표의 행 중 분류 `인물`·`지명`·`조직`·`능력` 행의 용어와 별칭 | 03 FR-160과 **같은 파서**를 검사 대상 버전(승인 전 버전 포함)에 적용 |
| ③ 인물 | `## 주연`·`## 조연` H3 인물명 | 03 FR-160과 같은 파서 |
| ④⑤⑥·회차 본문 | 텍스트에 나오는 고유명사 중 설정 사전(이름·별칭, `normalizedName` 비교)에 **없는** 것 | 고유명사 판정 LLM 호출 1단계에서 추출(종류 포함). 최대 30개 |

  - 정규화(`normalizedName`: NFC·소문자·공백 제거) 후 중복을 제거한다. 1자 이름은 제외한다.
  - **후보 상한**: 검사 1회의 신규 웹 검색 후보는 60개(`COPYRIGHT_PROPER_NOUN_MAX_SEARCH`, 기본 60). 검색 결과 캐시(FR-421)에 있는 이름은 상한에 세지 않는다. 우선순위는 제목 > 인물 > 능력 > 지명 > 조직, 같은 종류 안에서는 텍스트 첫 등장 순서다. 상한을 넘은 후보는 `not_searched` 목록으로 보고서에 남는다(FR-421 판정 규칙 R-PN-7).
- **출력**: 후보 목록 `[{ name, normalizedName, kind, firstSpan, source: "parsed" | "llm_extracted" }]`.

**수용 기준**
- AC-420-1: ② 고유명사 표 7행(지명 3, 조직 2, 물품 2) → 후보 5개(물품 제외).
- AC-420-2: 회차 본문에 사전 인물 "이서준"과 새 인물 "강도윤" → 후보는 "강도윤" 1개.
- AC-420-3: ① 제목 후보 4개, 프로젝트 `title` = "제목 미정 2026-12-28" → 후보 4개.

### FR-421 고유명사 충돌 — 웹 검색·판정
- **우선순위**: MVP
- **방법**:
  1. **검색**: 후보마다 `WebSearchProvider.search(query, { maxResults: WEB_SEARCH_MAX_RESULTS })`(기본 5개, D-09, 기본 구현은 Claude API `web_search` 도구). 질의 형식: 제목은 `"{name}" 소설 OR 웹툰 OR 드라마 OR 영화 OR 게임`, 그 밖은 `"{name}" 웹소설 OR 웹툰 OR 등장인물 OR 세계관`. 원문 최소 전송 원칙(`01-architecture` 6.1-7)에 따라 **후보 이름만** 외부로 보내고 본문은 보내지 않는다.
  2. **검색 결과 캐시**: (`normalizedName`, 질의 문자열)별 검색 결과(`title`·`url`·`snippet`)를 30일(`COPYRIGHT_SEARCH_CACHE_DAYS`, 기본 30) 보관하고 재사용한다. 보고서에는 사용한 결과 스냅샷을 그대로 복사해 둔다(웹 페이지가 나중에 바뀌어도 증빙 유지).
  3. **분류**(LLM, 후보 최대 20개씩 묶어 호출): 후보와 검색 결과를 주고 후보마다 아래 값을 받는다.
     - `matchType`: `exact`(정규화 후 완전 일치) \| `partial`(기존 이름을 포함하거나 기존 이름에 포함됨, 또는 편집 거리 1이면서 길이 4자 이상) \| `none`
     - `sourceKind`: 기존 쓰임의 종류 `work_title` \| `character` \| `place` \| `ability` \| `organization` \| `brand` \| `other`
     - `distinctiveness`: `high`(특정 작품을 위해 만든 조어·고유한 조합, 예: 특정 작품 고유의 능력명) \| `medium`(조어이나 여러 작품에 드물게 쓰임) \| `low`(일반 명사, 장르 관용어(예: 무협의 "천마", 판타지의 "마탑"), 흔한 한국 인명(예: "김민준"), 실재 지명)
     - `sources[]`: 근거로 쓴 검색 결과의 `url`(반드시 이번 검색 결과에 있는 URL), 기존 작품명, 매체, 기존 쓰임 설명(≤300자)
  4. **판정 규칙**(위에서부터 처음 맞는 규칙 적용, 코드로 구현):

| 규칙 | 조건 | 후보 판정 |
|---|---|---|
| R-PN-1 | `matchType = none` 또는 `distinctiveness = low` | `pass` |
| R-PN-2 | 후보 종류 `title` ∧ `sourceKind = work_title` ∧ `matchType = exact` ∧ `sources` 1개 이상 | `block` |
| R-PN-3 | 후보 종류 `title` ∧ `sourceKind = work_title` ∧ `matchType = partial` | `warn` |
| R-PN-4 | `matchType = exact` ∧ `distinctiveness = high` ∧ `sources` 1개 이상 | `block` |
| R-PN-5 | `matchType = exact` ∧ (`distinctiveness = medium` 또는 `sources` 0개) | `warn` |
| R-PN-6 | `matchType = partial` ∧ `distinctiveness = high` | `warn` |
| R-PN-6b | 그 밖의 `partial` | `pass`(note) |
| R-PN-7 | 후보 상한 초과로 검색하지 않은 후보가 1개 이상 | 항목 판정 최소 `warn`(발견 1건: "검사하지 못한 고유명사 {n}개") |

  - `sources`의 URL이 이번 검색 결과에 없으면 그 출처는 버린다(LLM 환각 방지). 그 결과 `sources`가 0개가 되면 R-PN-2·R-PN-4는 적용되지 않는다(최대 `warn`).
  - `sourceKind = brand`(상표)로 분류된 일치는 이 항목에서 `warn`으로 기록하고, 상표 사용 방식 판정은 `trademark_person`(FR-451)이 따로 한다.
- **항목 판정**: 후보 판정과 R-PN-7 중 가장 심한 것. 후보 0개면 `pass`.
- **출력 형식**: `CopyrightFinding`(`itemCode = proper_noun`). `block`·`warn` 후보마다 1건, R-PN-6b 후보는 note(`verdict = pass`) 1건, R-PN-7은 요약 1건을 만든다. R-PN-1 후보는 finding을 만들지 않고 `checkedNames`에만 남긴다. finding `details = { name, kind, matchType, sourceKind, distinctiveness, rule: "R-PN-n", sources: [{ url, title, snippet, work, medium, description }], cached: boolean }`. 보고서 항목 결과에 `checkedNames`(검사한 후보 전부와 각 판정)와 `notSearched` 목록을 둔다.

**수용 기준**
- AC-421-1: ① 제목 후보 "나 혼자만 레벨업"(fake 검색 결과에 같은 제목 작품 URL, LLM `exact`/`work_title`) → `block`, `rule = R-PN-2`.
- AC-421-2: 인물명 "김민준"(LLM `distinctiveness = low`) → `pass`, finding 없음.
- AC-421-3: LLM이 `exact`/`high`로 분류했지만 제시 URL이 검색 결과에 없음 → `warn`(`R-PN-5`).
- AC-421-4: 신규 후보 75개 → 60개 검색, `notSearched` 15개, 항목 판정 ≥ `warn`.
- AC-421-5: 25일 전에 검색한 이름 재검사 → 검색 어댑터 호출 없음, `cached = true`.

---

## 6. 설정·플롯 유사도

### FR-430 설정·플롯 유사도
- **우선순위**: MVP
- **입력**: 대상 텍스트(40,000자 초과 시 FR-402 분할), `subjectKind`, 프로젝트 장르 템플릿, 장르 템플릿의 **관용 요소 목록**(예: 현대판타지 "회귀"·"헌터"·"게이트"·"상태창", 로맨스판타지 "빙의"·"계약 결혼"·"악역 영애", 무협 "천마"·"정사대전"·"환골탈태", 판타지 "마탑"·"용사"·"마왕". 템플릿마다 30개 이상, Step 11이 확정), 자체 생성물 후보(아래).
- **방법**:
  1. **자체 생성물 후보 탐색**: 대상 텍스트 묶음을 질의로 pgvector에서 **다른 프로젝트**의 승인 문서 청크·확정 회차 청크 중 코사인 유사도 0.85 이상 상위 5개를 뽑는다(D-08 "자체 생성물 간 유사도", D-29). 같은 프로젝트는 제외한다.
  2. **LLM 심사**(`claude-sonnet-5-5`, 작업 `copyright_review`): 대상 텍스트를 LLM이 아는 기존 작품, 그리고 1의 후보와 비교해 **일치 요소**를 나열하게 한다. 요소 범주는 4가지다.

| 범주 코드 | 의미 | 일치로 보는 예 | 일치로 보지 않는 예 |
|---|---|---|---|
| `world_rule` | 세계 규칙·능력 체계의 고유한 조합 | "탑 100층을 오르면 소원 1개, 층마다 시험관이 이름을 부여" 같은 구체 규칙 묶음 | "던전과 헌터 등급(S~F)" 같은 장르 관용 |
| `cast_setup` | 주요 인물 구성(배경·관계·역할의 조합) | "몰락 가문 장남 + 그를 배신한 약혼녀가 황태자비 + 충성스러운 늙은 집사가 실은 전대 검성" | "회귀한 주인공" 단독 |
| `plot_sequence` | 주요 사건 3개 이상이 같은 순서로 이어짐 | "처형 → 7년 전 회귀 → 배신자 약혼 파기 → 북부 대공과 계약 결혼" | 사건 1~2개 일치 |
| `unique_device` | 특정 작품을 떠올리게 하는 고유 장치·반전 | "주인공만 읽을 수 있는 소설 속 세계가 현실이 됨" 같은 핵심 설정 | 일반적인 반전(“사실 왕족이었다”) |

     LLM 출력(일치 요소마다): `category`, `isConventional`(장르 관용 요소 목록에 있거나 3개 이상 작품에서 흔히 쓰이면 `true`), `targetQuote`(대상 텍스트에서 그대로 복사, 1~300자), `sourceType`(`llm_knowledge` \| `self_corpus`), `sourceWork`(작품명, 작가·플랫폼, 발표 연도. 모르면 `null`), `sourceRef`(자체 생성물이면 projectId·versionId·청크 오프셋), `sourceElement`(기존 작품의 해당 요소 설명 ≤300자), `reason`(유사하다고 본 이유 ≤300자).
  3. **판정 규칙**(기존 작품 1개 단위로 집계, `isConventional = true`인 요소는 세지 않음, `sourceType = llm_knowledge`만 판정 대상):

| 규칙 | 같은 기존 작품과의 비관용 일치 요소 | 작품 판정 |
|---|---|---|
| R-PL-1 | 3개 이상 ∧ 범주에 `plot_sequence` 또는 `unique_device` 포함 | `block` |
| R-PL-2 | 3개 이상(`world_rule`·`cast_setup`만) | `warn` |
| R-PL-3 | 2개 | `warn` |
| R-PL-4 | 0~1개 | `pass`(1개면 note) |

     - `sourceWork`가 `null`인 요소("어떤 작품과 비슷한 것 같다")는 작품 단위로 묶을 수 없으므로 판정에 쓰지 않고 note로만 남긴다.
     - **자체 생성물**(`self_corpus`) 일치는 같은 소유자의 다른 작품이므로 판정에 쓰지 않고 note(`pass`)로 기록한다(D-91). 제작사 PD(PS-3)가 작품 간 겹침을 확인하는 용도다. 문장 단위 재사용은 `text_similarity`가 판정한다.
- **항목 판정**: 작품 판정 중 가장 심한 것. 일치 요소 0개면 `pass`.
- **근거 제시 형식**(화면·보고서 공통): 작품별 카드 1개 = 제목줄 "‘{sourceWork}’({작가/플랫폼}, {연도})과 비관용 요소 {n}개 일치 — {판정}" + 요소별 행 "[범주 라벨] 대상: “{targetQuote}” ↔ 기존: {sourceElement} — 이유: {reason}". 범주 라벨: 세계 규칙 / 인물 구성 / 사건 순서 / 고유 장치.
- **출력 형식**: `CopyrightFinding`(`itemCode = plot_similarity`, 일치 요소마다 1건, 작품 판정을 그 작품의 요소 finding 모두에 기록) `details = { category, isConventional, sourceType, sourceWork, sourceRef, sourceElement, reason, workKey, rule: "R-PL-n" }`. 항목 결과에 `works: [{ workKey, title, matchedNonConventional, categories[], verdict, rule }]`.

**수용 기준**
- AC-430-1: fake LLM이 작품 X와 비관용 `cast_setup`·`world_rule`·`plot_sequence` 3개 반환 → `block`(`R-PL-1`).
- AC-430-2: 작품 X와 일치 3개 중 1개가 `isConventional = true` → 비관용 2개 → `warn`(`R-PL-3`).
- AC-430-3: 작품 X 1개, 작품 Y 2개(각각 비관용) → 항목 `warn`(작품 단위 집계, 합산하지 않음).
- AC-430-4: 다른 프로젝트 승인 문서와의 일치 4개(`self_corpus`) → 항목 `pass`, note finding 4건.
- AC-430-5: ⑥ 검사 → LLM `plot_similarity` 호출 0회.

---

## 7. 텍스트 유사도

### FR-440 텍스트 유사도 — 정규화·색인·코퍼스
- **우선순위**: MVP / **관련 전이**: TD-11·TE-17 커밋 후 부수 작업
- **정규화 규칙**(색인과 검사에 똑같이 적용, 구현 `src/server/domain/copyright/normalize.ts` 하나, D-84). 순서대로 적용한다.
  1. 유니코드 NFC.
  2. 전각 ASCII(U+FF01~U+FF5E)를 반각으로, 전각 공백(U+3000)을 공백으로.
  3. 따옴표 통일: `“ ” „ 「 」 『 』 ＂` → `"`, `‘ ’ ‚ ＇` → `'`.
  4. 말줄임 통일: `…`(U+2026) → `...`, `‥` → `..`. 같은 문장부호 4개 이상 연속은 3개로 줄인다(`!!!!!` → `!!!`).
  5. 라틴 문자 소문자화.
  6. **공백류 전부 제거**: 스페이스, 탭, 줄바꿈(`\n`·`\r`), NBSP(U+00A0), 제로폭 문자(U+200B~U+200D, U+FEFF). 한국어 띄어쓰기 차이로 일치를 놓치지 않기 위함이다.
  7. Markdown 표기 제거(문서만): 줄 머리의 `#`·`-`·`*`·`>`·숫자 목록 표지, 표 구분자 `|`, 강조 `**`·`__`. 표의 셀 텍스트는 남긴다.
  - 정규화 텍스트의 각 문자는 원문 오프셋을 가리키는 대응표를 갖는다(일치 구간을 원문 span으로 되돌리기 위함).
  - 예: 원문 `“그건… 안 돼.”` → `"그건...안돼."`(8자).
- **색인**(ADR-08, D-29): 정규화 텍스트의 모든 20자 창(shingle)의 64비트 해시(xxHash64)를 `text_shingles(source_id, source_type, project_id, normalized_offset, hash)`에 저장한다. 문서·회차 1개당 행 수 ≈ 정규화 길이 − 19.
  - 색인 시점: 문서 승인(TD-11) 커밋 후, 회차 확정(TE-17) 커밋 후 `maintenance` 큐 작업 `text_index`. 문서가 새 버전으로 다시 승인되면 그 문서의 기존 shingle을 지우고 새 승인본으로 다시 만든다(코퍼스 = 문서별 **현재 승인본**). 확정 회차는 잠금이므로 1회만 색인한다.
  - `text_shingles`는 증빙 테이블이 아니라 파생 색인이므로 삭제·재생성할 수 있다(FR-471의 append-only 대상 아님). 보고서는 검사 당시 일치 결과를 스스로 담는다.
- **비교 코퍼스**(D-08, D-84): 외부 텍스트 코퍼스는 없다(00-overview C-2). 대상별 비교 범위는 아래와 같다.

| 검사 대상 | 다른 프로젝트의 승인 문서(현재 승인본) | 다른 프로젝트의 확정 회차 | 같은 프로젝트의 확정 회차(대상 자신 제외) | 같은 프로젝트의 승인 문서 |
|---|---|---|---|---|
| 문서 ①~⑥ | 비교(기준값 그대로) | 비교(기준값 그대로) | 제외 | 제외 ※1 |
| 회차 본문 | 비교(기준값 그대로) | 비교(기준값 그대로) | 비교, **판정 최대 `warn`** ※2 | 제외 ※1 |

  - 보관(`archived_at`)된 프로젝트도 코퍼스에 포함한다. `discarded` 회차와 승인된 적 없는 버전은 포함하지 않는다.
  - ※1 같은 작품의 설정 문서끼리(④↔⑤), 설정 문서와 본문 사이(③ 말투 예시 → 본문 대사)는 정상적으로 같은 문장을 공유한다.
  - ※2 같은 작품의 회차끼리 같은 문장이 반복되는 것(지난 화 마지막 장면 다시 보여 주기, 고정 대사)은 같은 저작자의 자기 반복이라 저작권 위험이 아니다. 다만 AI가 문장을 그대로 재활용했을 수 있으므로 확인용 `warn`으로 남긴다.
  - 다른 프로젝트 비교가 기준값을 그대로 쓰는 이유: 같은 소유자의 작품이라도 서로 다른 작품에서 AI가 50자 이상 같은 문장을 낸다면 학습 데이터의 기존 문장을 재현했을 가능성이 높다.

**수용 기준**
- AC-440-1: 원문 `"그는 칼을 들었다."`와 `"그는칼을 들었다 ."`의 정규화 결과가 공백 차이를 제외하고 같다(`그는칼을들었다.` vs `그는칼을들었다.`).
- AC-440-2: ② 재승인 → `text_index` 작업 완료 후 그 문서의 shingle이 새 승인본 기준으로만 남는다.
- AC-440-3: 회차 검사 시 같은 프로젝트 ③ 승인본과의 일치는 계산하지 않는다(finding 0건).

### FR-441 텍스트 유사도 — 일치 계산·판정
- **우선순위**: MVP
- **입력**: 대상 텍스트, `settingsSnapshot.textWarnChars`(W, 기본 20)·`textBlockChars`(B, 기본 50)(D-07), FR-440 코퍼스 범위.
- **방법**(LLM 없음, 결정적):
  1. 대상 텍스트를 정규화하고 20자 shingle 해시를 만든다.
  2. `text_shingles`에서 같은 해시를 찾는다(코퍼스 범위 밖 출처·대상 자신 제외).
  3. 출처별로 (대상 오프셋 − 출처 오프셋)이 같은 연속 shingle을 하나의 **일치 구간**으로 묶는다. 일치 길이 = 연속 shingle 수 + 19.
  4. 해시 충돌을 없애기 위해 출처 원문(버전 테이블)을 다시 정규화해 문자 단위로 비교하고, 앞뒤로 더 일치하는 만큼 구간을 넓힌다. 문자 비교에서 다르면 그 구간은 버린다.
  5. **의미 없는 일치 제외**: 일치 구간에서 문장부호·숫자를 뺀 서로 다른 문자가 5종 미만이면 버린다(예: `"!!!...!!!...` 반복, `ㅋㅋㅋㅋ…`).
  6. 같은 대상 구간이 여러 출처와 일치하면 가장 긴 일치 1건을 대표로 기록하고 나머지 출처 수를 `otherSources`에 남긴다.
- **판정 규칙**(일치 구간마다, 길이 L = 정규화 기준 연속 일치 글자 수):

| 규칙 | 조건 | 구간 판정 |
|---|---|---|
| R-TX-1 | L ≥ B ∧ 출처가 같은 프로젝트 회차가 아님 | `block` |
| R-TX-2 | L ≥ B ∧ 출처가 같은 프로젝트 회차 | `warn` |
| R-TX-3 | W ≤ L < B | `warn` |
| R-TX-4 | L < W | 기록하지 않음 |

  - 기본값으로 쓰면: 연속 50자 이상 일치 → 차단, 20~49자 → 경고, 19자 이하 → 통과(00-overview 7.3 "텍스트 유사도 기준값").
- **항목 판정**: 구간 판정 중 가장 심한 것. 일치 0건이면 `pass`.
- **출력 형식**: `CopyrightFinding`(`itemCode = text_similarity`, 구간마다 1건) `details = { matchLength, rule: "R-TX-n", source: { sourceType: "self_corpus", projectId, projectTitle, targetType: "document" | "episode", docType?, episodeNumber?, versionId, versionNo, span: { start, end }, excerpt }, otherSources: number, sameProject: boolean }`. 항목 결과에 `thresholds: { warn: W, block: B }`, `corpus: { documents: n, episodes: n, shingleRows: n, indexedUntil }`(검사 시점 색인 규모)를 둔다.

**수용 기준**
- AC-441-1: 다른 프로젝트 확정 회차와 정규화 기준 50자 연속 일치 → `block`(`R-TX-1`), finding `matchLength = 50`.
- AC-441-2: 49자 일치 → `warn`(`R-TX-3`). 19자 일치 → finding 0건, `pass`.
- AC-441-3: 같은 프로젝트 직전 확정 회차와 120자 일치 → `warn`(`R-TX-2`), `sameProject = true`.
- AC-441-4: 일치 구간 `"……!!!……!!!……"`(서로 다른 문자 2종) → 버림.
- AC-441-5: 프로젝트 기준값 W=30, B=80 → 60자 일치는 `warn`.

### FR-442 저작권 검사 설정(기준값)
- **우선순위**: MVP / **화면**: 프로젝트 설정 패널(03 FR-106)의 "저작권 검사" 섹션
- **설명**: 사용자가 조정할 수 있는 저작권 검사 값은 텍스트 유사도 기준값 2개뿐이다. 나머지 값은 전역 환경 변수로만 바꾼다.

| 설정 | API 필드 / DB 컬럼(08 C-05·07 5.3) | 범위 | 기본값 | 바꾸는 곳 |
|---|---|---|---|---|
| 텍스트 유사도 경고 기준 | `textWarnChars` / `copyright_text_warn_chars` | 정수 20~200(shingle 길이 20이 하한, D-85) | 생성 시 `COPYRIGHT_TEXT_WARN_CHARS`(기본 20) | 프로젝트 설정 |
| 텍스트 유사도 차단 기준 | `textBlockChars` / `copyright_text_block_chars` | 정수 21~1,000, **경고 기준보다 커야 함** | 생성 시 `COPYRIGHT_TEXT_BLOCK_CHARS`(기본 50) | 프로젝트 설정 |
| 고유명사 신규 검색 상한 | `COPYRIGHT_PROPER_NOUN_MAX_SEARCH` | 10~200 | 60 | 환경 변수 |
| 검색 결과 캐시 기간(일) | `COPYRIGHT_SEARCH_CACHE_DAYS` | 0~90(0 = 캐시 안 씀) | 30 | 환경 변수 |
| 고유명사 검색 결과 수 | `WEB_SEARCH_MAX_RESULTS` | 1~10 | 5 | 환경 변수(`01-architecture` 8장) |
| 자체 생성물 설정 유사 후보 기준 | `COPYRIGHT_SELF_SIMILARITY_MIN` | 0.70~0.99 | 0.85 | 환경 변수 |
| LLM 분할 단위(자) | `COPYRIGHT_LLM_CHUNK_CHARS` | 10,000~80,000 | 40,000 | 환경 변수 |

  - 요청(08 C-05): `PATCH /api/projects/{projectId}/copyright-settings` `{ textWarnChars, textBlockChars }`. 리소스 경로가 이미 `copyright-settings`이므로 API 필드명에는 `copyright` 접두사를 붙이지 않는다(보고서 `settingsSnapshot` 필드명과 같음, D-112). 검증 실패는 400 `VALIDATION_ERROR`(문구: "경고 기준은 20~200자 사이 정수로 입력하세요." / "차단 기준은 경고 기준보다 큰 1,000자 이하 정수로 입력하세요."). 보관된 프로젝트는 409 `PROJECT_ARCHIVED`.
  - 화면: 숫자 입력 2개, 설명 "정규화(공백 제거) 후 다른 작품과 연속으로 같은 글자 수", "전역 기본값({W}/{B})으로 되돌리기" 버튼, 기본값보다 차단 기준을 올리면 경고 문구 "차단 기준을 높이면 긴 문장 재현을 놓칠 수 있습니다. 변경 이력은 검토 기록에 남습니다."
  - **변경 영향**: 이미 만든 보고서·문서·회차 상태는 바뀌지 않는다. 다음에 등록되는 검사부터 새 값을 쓴다(FR-402 `settingsSnapshot`). 프로젝트 설정 리비전(`settings_rev`)을 올리지 않으며 ① stale을 일으키지 않는다(D-58은 ① 입력 설정만 대상).
  - **변경 이력**(D-85): 변경마다 `copyright_settings_history`(append-only: `project_id`, 변경 전·후 값, `changed_by`, `changed_at`)에 1행을 남기고, 검토 기록 화면·내보내기에 포함한다. 기준값을 올려 차단을 피하는 행위도 증빙으로 남기기 위함이다.
  - 환경 변수는 워커 시작 시 검증한다. `COPYRIGHT_TEXT_WARN_CHARS`가 20 미만이거나 `WARN ≥ BLOCK`이면 시작 오류(`01-architecture` 8장과 같음).

**수용 기준**
- AC-442-1: `{ warn: 50, block: 50 }` → 400 `VALIDATION_ERROR`(field `textBlockChars`).
- AC-442-2: `{ warn: 19, block: 50 }` → 400(field `textWarnChars`).
- AC-442-3: 정상 변경 → 200, `copyright_settings_history` 1행 증가, `settings_rev` 불변, ① 상태 불변.
- AC-442-4: 신규 프로젝트 생성(환경 변수 기본값) → `copyright_text_warn_chars = 20`, `copyright_text_block_chars = 50`.

---

## 8. 인용·상표·실존 인물

### FR-450 인용 검사
- **우선순위**: MVP
- **입력**: 대상 텍스트(분할 규칙 FR-402), 검사 연도(서버 시각 기준, KST).
- **방법**: `quotation`+`trademark_person` 공동 LLM 호출(`claude-sonnet-5-5`)이 대상 텍스트에서 기존 저작물의 인용을 찾는다. 인용 1건마다: `kind`(`lyrics` 가사 \| `poem` 시 \| `dialogue` 영화·드라마·애니·게임·소설의 대사 \| `prose` 산문 문장), `quote`(대상 텍스트에서 그대로 복사), `sourceWork`(작품명), `creator`(작사가·시인·작가), `verbatim`(`true` = 원문 그대로 또는 조사·어미만 다름, `false` = 의역·암시), `lineCount`(가사·시의 행 수), `creatorDeathYear`(알면 정수, 모르면 `null`), `reason`(≤300자).
- **판정 규칙**(인용마다, 위에서부터 처음 맞는 것. L = `quote`의 FR-440 정규화 길이, W·B = 텍스트 유사도 기준값):

| 규칙 | 조건 | 판정 |
|---|---|---|
| R-QT-1 | `verbatim = false`(의역·암시·제목만 언급) | `pass`(note) |
| R-QT-2 | `creatorDeathYear ≠ null` ∧ `creatorDeathYear + 70 < 검사 연도` (보호 기간 만료로 보이는 경우, 법률 검토 대상 L-4) | `pass`(note `public_domain_candidate`) |
| R-QT-3 | `kind ∈ {lyrics, poem}` ∧ (`lineCount ≥ 1` 또는 L ≥ 10) | `block` |
| R-QT-4 | `kind ∈ {dialogue, prose}` ∧ L ≥ B | `block` |
| R-QT-5 | `kind ∈ {dialogue, prose}` ∧ W ≤ L < B | `warn` |
| R-QT-6 | `kind ∈ {dialogue, prose}` ∧ L < W ∧ `sourceWork ≠ null` | `pass`(note) — 짧은 유명 대사의 패러디는 경고하지 않음 |

  - 어떤 규칙에도 맞지 않는 인용(가사·시 L < 10 ∧ `lineCount = 0`, 대사·산문 L < W ∧ `sourceWork = null`)은 `rule = null`인 `pass`(note)다(D-742).
  - 가사·시를 더 엄격하게 보는 이유: 짧아도 하나의 저작물 단위로 보호되는 경우가 많고, 노래 가사 인용은 국내 분쟁 사례가 잦다(D-90). 예: 본문에 유명 가요 후렴 1행을 그대로 넣음 → `block`. 노래 제목과 가수명만 언급 → `pass`(R-QT-1).
- **항목 판정**: 인용 판정 중 가장 심한 것. 인용 0건이면 `pass`.
- **출력 형식**: `CopyrightFinding`(`itemCode = quotation`) `details = { kind, sourceWork, creator, verbatim, lineCount, normalizedLength, creatorDeathYear, rule: "R-QT-n", reason }`.

**수용 기준**
- AC-450-1: fake LLM `kind = lyrics`, `verbatim = true`, `lineCount = 1` → `block`(`R-QT-3`).
- AC-450-2: `kind = poem`, `creatorDeathYear = 1934`, 검사 연도 2026 → `pass`(`R-QT-2`, note).
- AC-450-3: `kind = dialogue`, 정규화 길이 25, 기준값 20/50 → `warn`(`R-QT-5`).
- AC-450-4: 노래 제목만 언급(`verbatim = false`) → `pass`.

### FR-451 상표·실존 인물 검사
- **우선순위**: MVP
- **입력**: 대상 텍스트, 검사 연도.
- **방법**: FR-450과 같은 LLM 호출이 실존 인물과 상표 언급을 찾는다. 1건마다: `entityType`(`real_person` \| `trademark`), `name`, `quote`, `usage`(아래 코드), `livingStatus`(실존 인물: `living` \| `deceased` \| `unknown`), `deathYear`(알면), `reason`(≤300자).
  - `usage` 코드: `character`(작품 속 등장인물로 행동·대사가 있음), `mention`(이름만 지나가며 언급), `negative`(범죄·성적·비하·질병 등 명예를 떨어뜨리는 맥락), `in_world_name`(가상 조직·제품·인물의 이름으로 사용), `product_defect`(실제 상품·회사를 결함·사고·범죄와 연결), `background`(일상 배경 묘사의 일반 상품 언급).
- **판정 규칙**: "역사 인물" = `deathYear ≠ null` ∧ `deathYear + 100 ≤ 검사 연도`. 그 밖의 실존 인물(생존, 사망 후 100년 미만, 생사·사망 연도 불명)은 "근현대 인물"로 본다. 위에서부터 처음 맞는 규칙을 적용한다.

| 규칙 | 대상 | 조건 | 판정 |
|---|---|---|---|
| R-TP-1 | 실존 인물 | 역사 인물 ∧ `usage = negative` | `warn`(역사 해석 서술은 허용하되 확인) |
| R-TP-2 | 실존 인물 | 역사 인물 ∧ `usage ≠ negative` | `pass`(note) |
| R-TP-3 | 실존 인물 | 근현대 인물 ∧ `usage = negative` | `block` |
| R-TP-4 | 실존 인물 | 근현대 인물 ∧ `usage = character` | `warn` |
| R-TP-5 | 실존 인물 | 근현대 인물 ∧ `usage ∈ {mention, background}` | `pass`(note) |
| R-TP-6 | 상표 | `usage = product_defect` 또는 `usage = negative` | `block` |
| R-TP-7 | 상표 | `usage = in_world_name` | `warn` |
| R-TP-8 | 상표 | `usage ∈ {background, mention, character}` | `pass`(note) |

  - 실존 인물에 상표용 코드가 붙으면 근현대 인물의 `product_defect`는 `negative`(R-TP-3), `in_world_name`은 `character`(R-TP-4)로 본다. 역사 인물은 `negative`만 R-TP-1이다(D-742).
  - 예: "주인공이 [실존 생존 배우]를 살해 용의자로 지목" → `block`. "[실존 아이돌]이 주인공과 대화" → `warn`. "편의점에서 [실제 음료 상표]를 샀다" → `pass`. "작중 악덕 기업 이름이 [실제 대기업명]" → `warn`. "[실제 자동차 상표] 브레이크 결함으로 사고" → `block`.
- **항목 판정**: 건별 판정 중 가장 심한 것. 0건이면 `pass`.
- **출력 형식**: `CopyrightFinding`(`itemCode = trademark_person`) `details = { entityType, name, usage, livingStatus, deathYear, rule: "R-TP-n", reason }`.

**수용 기준**
- AC-451-1: `real_person`, `livingStatus = living`, `usage = negative` → `block`(R-TP-3).
- AC-451-2: `real_person`, `deathYear = 1450`, `usage = character` → `pass`(R-TP-2).
- AC-451-3: `real_person`, `deathYear = 1450`, `usage = negative` → `warn`(R-TP-1).
- AC-451-4: `real_person`, `livingStatus = unknown`, `usage = character` → `warn`(R-TP-4).
- AC-451-5: `trademark`, `usage = in_world_name` → `warn`(R-TP-7). `usage = background` → `pass`(R-TP-8).

---

## 9. 판정 집계·승인·차단 해소

### FR-460 최종 판정 집계
- **우선순위**: MVP / **관련 전이**: TD-08, TD-09, TE-11, TE-12
- **설명**: 항목별 결과에서 최종 판정을 정하는 규칙이다. 구현은 `src/server/domain/copyright/verdict.ts`의 순수 함수 1개이며, 이 문서의 표와 1:1로 단위 테스트한다.

```ts
type Verdict = 'pass' | 'warn' | 'block';
const RANK: Record<Verdict, number> = { pass: 0, warn: 1, block: 2 };

interface ItemResult {
  itemCode: 'input_filter' | 'proper_noun' | 'plot_similarity'
          | 'text_similarity' | 'quotation' | 'trademark_person';
  applicable: boolean;
  status: 'completed' | 'failed';      // failed면 보고서를 만들지 않는다
  verdict: Verdict | null;             // applicable=false면 null
}

function aggregate(items: ItemResult[]): Result<Verdict, 'CHECK_INCOMPLETE'> {
  // 1) 6개 항목이 정확히 1개씩 있어야 한다
  if (new Set(items.map(i => i.itemCode)).size !== 6 || items.length !== 6) return err('CHECK_INCOMPLETE');
  // 2) 적용 항목 중 하나라도 실패하면 보고서 없음(검사 작업 실패, D-86)
  if (items.some(i => i.applicable && i.status !== 'completed')) return err('CHECK_INCOMPLETE');
  // 3) 적용 항목의 판정 중 가장 심한 것. 비적용 항목은 제외
  const applied = items.filter(i => i.applicable).map(i => i.verdict!);
  // text_similarity는 모든 문서·회차에 적용되므로 applied는 비지 않는다(FR-401)
  return ok(applied.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'pass'));
}
// 항목 판정 = 그 항목 finding 판정의 최댓값(발견 0건이면 pass).
// note(= pass로 기록된 finding)는 항목 판정을 올리지 않는다.
```

- **판정 표**(적용 항목 기준):

| 적용 항목 중 `block` 수 | 적용 항목 중 `warn` 수 | 최종 판정 | 대상 상태(문서 / 회차) | 승인·확정 |
|---|---|---|---|---|
| 1개 이상 | 무관 | `block` | `blocked`(TD-09) / `blocked`(TE-12) | 불가 |
| 0 | 1개 이상 | `warn` | `in_review`(TD-08) / `in_review`(TE-11) | 사유 10~2,000자 입력 후 가능 |
| 0 | 0 | `pass` | `in_review` / `in_review` | 가능(사유 선택) |
| (적용 항목 하나라도 실패) | — | 보고서 없음 | `check_entry`(TD-10) / `editing`(TE-13) | 불가(`COPYRIGHT_REPORT_MISSING`) |

- 외부 표절 검사 결과 `not_checked`(FR-492)와 보고서의 `notes`는 최종 판정에 영향을 주지 않는다.
- 보고서는 검사한 버전 1개에만 유효하고, 승인 가드는 현재 버전 대상 최신 보고서만 본다(02 6.1, `G-REPORT`).

**수용 기준**
- AC-460-1: 항목 판정 `[pass, warn, pass, pass, pass, pass]` → `warn`.
- AC-460-2: `[warn, pass, block, warn, pass, pass]` → `block`.
- AC-460-3: ⑥(`plot_similarity` 비적용) `[pass, pass, null(n/a), pass, pass, pass]` → `pass`.
- AC-460-4: `quotation.status = failed` → `CHECK_INCOMPLETE`, 보고서 0건.
- AC-460-5: `proper_noun`의 note finding 3건(모두 `pass`)만 있음 → 항목 `pass`.

### FR-461 경고 승인
- **우선순위**: MVP / **관련 전이**: TD-11(문서 승인), TE-17(회차 확정)
- **설명**:
  - 서버 가드: `G-REPORT` → `G-REASON`(02 1.4). 최신 보고서가 `warn`이면 `reason`을 trim한 길이가 10자 이상 2,000자 이하여야 한다(D-37). 9자 이하 422 `WARN_REASON_REQUIRED`, 2,001자 이상 400 `VALIDATION_ERROR`. `pass`면 선택(≤2,000자).
  - **사유 입력 모달**(02 6.3 "경고 승인 흐름"을 구체화):
    - 제목 "저작권 경고 확인 후 승인" (회차는 "… 확정").
    - 본문 위쪽: 경고 항목 목록 — 항목 라벨(입력 필터 / 고유명사 충돌 / 설정·플롯 유사도 / 텍스트 유사도 / 인용 / 상표·실존 인물)별 finding 수와 첫 3건의 요약 1줄("텍스트 유사도: ‘…발췌…’ — 다른 프로젝트 ‘{제목}’ 12화와 연속 34자 일치"). "보고서 전체 보기" 링크(새 탭).
    - 사유 입력란: 자리표시자 "예: 34자 일치 구간은 장르에서 흔한 관용구이며 표현을 바꿨습니다 / 실존 인물이 아닌 동명이인 가상 인물입니다", 카운터 "n/2,000", 10자 미만이면 [승인] 비활성과 안내 "사유를 10자 이상 입력하세요".
    - 하단 고지(FR-491 짧은 문구).
  - **저장**: `Approval`(target=`document`/`episode`, decision=`approve`, `reason`, `copyright_report_id` = 최신 보고서, approver = 소유자)을 전이와 같은 트랜잭션에서 만든다(02 6.4). 보고서 행은 바꾸지 않는다. 보고서 화면은 `copyright_report_id`로 연결된 `Approval`을 조회해 "승인자·사유"로 보여 준다.
  - 같은 보고서로 이미 승인된 상태에서 다시 승인할 경로는 없다(승인은 `in_review`에서만, 02 TD-11·TE-17).

**수용 기준**
- AC-461-1: 최신 `warn`, `reason = "    짧은사유   "`(trim 후 4자) → 422 `WARN_REASON_REQUIRED`.
- AC-461-2: 최신 `warn`, 사유 10자 → 200, `approvals.reason` = trim된 값, `approvals.copyright_report_id` = 최신 보고서 ID.
- AC-461-3: 최신 `pass`, 사유 없음 → 200, `approvals.reason = null`.
- AC-461-4: KPI-5 집계 SQL("승인 시점 최신 보고서가 `block`이거나 `warn`인데 사유가 빈 승인") → 0건(통합 테스트).

### FR-462 차단 해소 절차
- **우선순위**: MVP / **관련 전이**: TD-01, TD-05, TD-06(문서), TE-08, TE-14, TE-15(회차)
- **원칙**(D-89): `block`을 사람이 무시하고 승인하는 기능은 **두지 않는다**(소유자도 불가). 오탐이라고 판단해도 걸린 부분을 바꿔 재검사를 통과해야 한다. 같은 내용을 다시 검사해 LLM 판정이 바뀌기를 기다리는 우회는 `G-NOT-BLOCKED-HASH`가 막는다(D-36).
- **절차**:

| 단계 | 사용자 행위 | 시스템 처리 |
|---|---|---|
| 1. 원인 확인 | "저작권 검토" 패널(FR-472)에서 `block` finding 확인. 본문에서 빨간 강조 구간 클릭 → 근거 카드 | — |
| 2-a. 직접 수정 | 걸린 구간을 편집해 저장 | 문서 TD-05 → `draft` / 회차 TE-14 → `editing` |
| 2-b. AI로 다시 만들기 | 문서: "차단 사유 반영해 다시 생성" 또는 AI 수정 요청 채팅. 회차: 걸린 구간이 속한 비트의 "비트 단위 재생성" 또는 전체 재생성 | 요청 시 대상이 `blocked`면 작업 payload에 `avoidReportId`(최신 `block` 보고서)를 넣고, 생성 프롬프트에 **회피 지시**를 자동으로 붙인다: "다음 구간은 저작권 검사에서 차단되었다. 같은 표현·이름·설정을 쓰지 말라: ① {항목 라벨} ‘{excerpt}’ — {근거 요약}…"(최대 20건, 각 300자 이하). 문서 TD-01→TD-02(자동 재검사) / 회차 TE-08→TE-09(자동 재검사) |
| 2-c. 근거 문서 수정(고유명사) | ②③의 고유명사가 원인이면 ②③에서 이름을 바꿔 재승인 | ②③ 재승인 → 하위 문서 stale(02 3.2). 회차 본문은 2-a/2-b로 함께 수정 |
| 3. 재검사 | 문서: "검토 요청"(TD-06). 회차: "재검사"(TE-15). 2-b는 자동 | 가드 `G-NOT-BLOCKED-HASH`: 차단 버전과 해시가 같으면 422 `BLOCKED_CONTENT_UNCHANGED` |
| 4. 결과 | 재검사 `pass`/`warn` → 승인·확정 가능(`warn`은 FR-461) | 새 보고서. 이전 `block` 보고서는 그대로 보존 |

  - "차단 사유 반영해 다시 생성" 버튼은 `blocked` 문서에만 보이며 FR-121 요청에 `instruction`(선택)과 함께 보낸다. 회피 지시는 사용자 `instruction`과 별도 블록으로 들어가고 입력 필터 검사 대상이 아니다(시스템이 만든 문구).
  - 차단 원인이 텍스트 유사도뿐이고 사용자가 기준값을 올리는 것(FR-442)으로 해소하려는 경우: 기준값을 바꿔도 기존 `block` 보고서와 상태는 그대로이며, 같은 내용은 여전히 `G-NOT-BLOCKED-HASH`로 재검사할 수 없다. 즉 기준값 변경만으로는 이미 차단된 내용을 통과시킬 수 없다.

**수용 기준**
- AC-462-1: `blocked` 문서를 내용 변경 없이 편집 저장 → `200 { changed: false }`(D-53), 상태 `blocked` 유지.
- AC-462-2: `blocked` 문서와 같은 해시의 내용을 되돌리기로 만들어 제출 → 422 `BLOCKED_CONTENT_UNCHANGED`.
- AC-462-3: `blocked` 회차에서 비트 2 재생성 → 작업 payload `avoidReportId` = 최신 `block` 보고서 ID, fake LLM 요청에 회피 지시 블록 포함.
- AC-462-4: `blocked` 상태에서 승인 요청 → 422 `COPYRIGHT_BLOCKED`(02 1.3-3).
- AC-462-5: 기준값을 50→200으로 바꾼 뒤 같은 내용 재검사 시도 → 422 `BLOCKED_CONTENT_UNCHANGED`.

---

## 10. 보고서와 보존

### FR-470 보고서 필드
- **우선순위**: MVP
- **설명**: `CopyrightReport`는 검사 1회의 결과이며, 발견 사항은 `CopyrightFinding`(테이블 `copyright_findings`, `01-architecture` 3.2)로 따로 저장한다. 물리 컬럼·타입은 Step 8이 확정하되 아래 필드를 모두 담는다. "5.3"은 기획안 5.3 필수 항목이다.

**`CopyrightReport`**

| 필드(API) | 내용 | 5.3 항목 |
|---|---|---|
| `id` | 보고서 ID | — |
| `projectId`, `ownerId` | 소유 프로젝트·사용자 | — |
| `targetType` | `document` \| `episode` \| `project_input` | — |
| `targetId`, `subjectKind` | 문서 ID(+`docType`) 또는 회차 ID(+`episodeNumber`), 프로젝트 입력이면 프로젝트 ID | — |
| `versionId`, `versionNo`, `contentHash` | 검사한 버전과 그 내용의 SHA-256(프로젝트 입력은 `projectSettingsRev`와 입력 직렬화 해시) | 걸린 구간의 기준 원문 |
| `authorship` | 검사 버전의 `createdBy`(`ai`\|`human`), `source`, `revertedFrom`(D-14, FR-490) | — |
| `verdict` | 최종 판정 `pass` \| `warn` \| `block`(FR-460) | 판정 |
| `items[6]` | 항목 결과(아래 표) 6개, 항목 코드 순서 고정 | 판정 |
| `findingCount` | 판정별 발견 수 `{ block, warn, note }` | — |
| `checkStartedAt`, `checkCompletedAt` | 검사 시작·완료 시각(UTC ISO 8601, 화면은 KST) | **검사 시각** |
| `engine` | `{ appVersion(git SHA), models: [{ itemCode, model(실제 응답 모델 ID, 예 "claude-sonnet-5-5"), calls, inputTokens, outputTokens }], promptVersions: { 항목: 버전, genreTemplate: 장르 템플릿 version(예 "romance_fantasy@1") }, webSearch: { provider, toolVersion }, embedding: { provider, model }, lexiconVersion, normalizerVersion }` | **모델 버전** |
| `settingsSnapshot` | `{ textWarnChars, textBlockChars, properNounMaxSearch, searchCacheDays, selfSimilarityMin, llmChunkChars }` | 판정 기준 |
| `corpusSnapshot` | `{ documents, episodes, shingleRows, indexedUntil }`(텍스트 유사도 비교 규모) | 비교 대상 범위 |
| `externalPlagiarism` | `{ status: "not_checked", provider: "none" }`(FR-492) | 비교 대상 범위 |
| `jobId`, `durationMs` | 검사 작업 ID, 소요 시간 | — |
| `disclaimerVersion` | 표시한 고지 문구 버전(FR-491) | — |
| `reportHash`, `prevReportHash` | 무결성 해시와 같은 프로젝트 직전 보고서 해시(FR-471) | — |
| `createdAt` | 저장 시각 | — |
| (조회 시 결합) `approvals[]` | `copyright_report_id`로 연결된 `Approval`의 `approver`, `decision`, `reason`, `createdAt`. 보고서 행에는 저장하지 않는다(보고서 불변, 승인은 나중에 생김) | **승인자·사유** |

**항목 결과(`items[]`)**

| 필드 | 내용 |
|---|---|
| `itemCode` | 6개 코드값 중 하나 |
| `applicable` | 적용 여부(FR-401 매트릭스) |
| `verdict` | 항목 판정, 비적용이면 `null` |
| `summary` | 한 줄 요약(≤200자). 예 "고유명사 18개 검사, 차단 1·경고 2" |
| `startedAt`, `completedAt`, `model` | 항목별 시각과 사용 모델(LLM 없는 항목은 `null`) |
| `extra` | 항목별 부가 정보: `proper_noun`=`checkedNames`·`notSearched`, `plot_similarity`=`works`, `text_similarity`=`thresholds`·`corpus`, `input_filter`=`origin`(`version_input`\|`project_input`\|`copied_from_version`), 그 밖은 `{}` |

**`CopyrightFinding`**

| 필드 | 내용 | 5.3 항목 |
|---|---|---|
| `id`, `reportId`, `itemCode` | — | — |
| `verdict` | `block` \| `warn` \| `pass`(note) | 판정 |
| `span` | `{ start, end }` 또는 `null`(FR-403), 회차는 `segmentIndex`·`segmentStart`·`segmentEnd`, 문서는 `section` | **걸린 구간** |
| `excerpt`, `unlocated`, `occurrences` | 걸린 구간 발췌(≤200자)와 위치 찾기 결과 | **걸린 구간** |
| `evidence` | 유사하다고 본 근거 문장(≤1,000자). 규칙 ID 포함. 예 "R-TX-1: 정규화 후 연속 57자 일치(차단 기준 50자)" | **유사하다고 본 근거** |
| `comparison` | 비교 대상: `{ sourceType: "web" \| "llm_knowledge" \| "self_corpus" \| "lexicon", title, creator?, medium?, year?, url?, snippet?(≤300자), sourceRef?(projectId·versionId·span) }` | **비교 대상** |
| `details` | 항목별 구조화 필드(FR-410·421·430·441·450·451의 "출력 형식") | 근거 |

- 모든 시각은 DB에 UTC로 저장하고 화면·내보내기 CSV는 `YYYY-MM-DD HH:mm:ss KST`로, JSON은 ISO 8601(UTC, `Z`)로 표시한다.

**수용 기준**
- AC-470-1: 저장된 보고서 JSON에 5.3 항목 6개(걸린 구간 `findings[].span`/`excerpt`, 근거 `findings[].evidence`, 비교 대상 `findings[].comparison`, 검사 시각 `checkCompletedAt`, 모델 버전 `engine.models[].model`, 승인자·사유 `approvals[]`)가 모두 존재(스키마 테스트).
- AC-470-2: `items.length = 6`이고 `itemCode` 순서가 `input_filter, proper_noun, plot_similarity, text_similarity, quotation, trademark_person`.
- AC-470-3: `engine.models[].model`이 `LlmResult.model`(실제 응답 모델 ID)과 같다.

### FR-471 보고서 불변 보존·무결성
- **우선순위**: MVP
- **설명**:
  1. **append-only**: `copyright_reports`, `copyright_findings`, `approvals`, `copyright_settings_history`는 INSERT만 한다. 리포지토리에 update/delete 함수를 만들지 않는다(`01-architecture` 7.7).
  2. **DB 강제**: 위 4개 테이블에 `BEFORE UPDATE OR DELETE` 트리거를 두어 예외(`SQLSTATE 'P0001'`, 메시지 `append_only_table`)를 던진다. 마이그레이션 롤백·운영자 수정도 트리거를 끄지 않고는 불가능하게 한다(트리거 비활성화는 DB 감사 로그에 남는다).
  3. **무결성 해시**(D-87): 보고서 저장 시 보고서 본문과 그 finding 전체를 키 정렬된 정규 JSON(RFC 8785 JCS)으로 직렬화해 SHA-256을 `reportHash`에 저장한다. `prevReportHash`에는 같은 프로젝트에서 바로 앞에 저장된 보고서의 `reportHash`(첫 보고서는 `null`)를 넣어 프로젝트 단위 해시 체인을 만든다. 보고서 저장은 프로젝트 행 잠금 트랜잭션 안에서 하므로(02 1.2-2) 체인 순서가 꼬이지 않는다.
  4. **검증 기능**: 검토 기록 화면의 "무결성 검증" 버튼(FR-480)은 프로젝트의 모든 보고서 해시를 다시 계산해 체인을 확인하고 결과("보고서 {n}건 검증 완료, 불일치 0건" 또는 불일치 보고서 ID 목록)를 보여 준다.
  5. **보존 기간**: 프로젝트가 있는 동안 무기한. MVP에는 프로젝트 물리 삭제가 없다(D-51). 보관된 프로젝트의 보고서도 조회·내보내기할 수 있다.
  6. **원문 보존**: 보고서가 가리키는 버전(`document_versions`·`episode_versions`)도 append-only이므로 걸린 구간을 원문에서 다시 확인할 수 있다. `discarded` 회차의 버전·보고서도 보존한다(02 TE-19).
  7. **증빙 스냅샷**: 웹 검색 결과(제목·URL·발췌)와 자체 생성물 일치 발췌는 보고서(finding `comparison`)에 복사해 둔다. 검색 캐시나 `text_shingles`가 지워져도 보고서는 그대로 읽힌다.

**수용 기준**
- AC-471-1: `UPDATE copyright_reports SET verdict = 'pass'` 실행 → DB 오류 `append_only_table`.
- AC-471-2: 보고서 3건 저장 → 3번째 `prevReportHash` = 2번째 `reportHash`.
- AC-471-3: 테스트에서 트리거를 끄고 finding 1건의 `excerpt`를 바꾼 뒤 무결성 검증 → 해당 보고서 ID가 불일치 목록에 표시.
- AC-471-4: 회차가 `discarded`가 된 뒤에도 그 회차 보고서 조회 200.

### FR-472 대상별 "저작권 검토" 패널
- **우선순위**: MVP / **화면**: 문서 에디터(03 FR-128·152), 회차 에디터(04 FR-235)
- **설명**: 두 에디터가 같은 컴포넌트(`CopyrightPanel`)를 쓴다.
  - 머리: 파생 판정 배지(02 6.2: 미검사 / 검사 중 / 통과 / 경고 / 차단), 검사 완료 시각, "보고서 전체 보기".
  - 항목 6개 행: 항목 라벨, 항목 판정 아이콘(비적용은 회색 "해당 없음"), finding 수. 행을 펼치면 finding 카드 목록(판정 → 시작 위치 순).
  - finding 카드: 판정 배지, 발췌, 근거(`evidence`), 비교 대상(제목·작가·URL 링크 또는 "자체 프로젝트 ‘{제목}’ {12화 v3}" 링크), 규칙 ID.
  - 본문 강조: `block` 빨강, `warn` 노랑 배경, note는 강조하지 않음. `unlocated` finding은 카드에 "본문 위치를 찾지 못함" 표시. 강조 클릭 ↔ 카드 스크롤 연동.
  - 이전 검사 보기: 같은 대상의 이전 보고서 목록(최신순)과 각 보고서의 대상 버전 번호. 현재 버전이 아닌 보고서는 "이전 버전 v{n} 기준" 표시하고 본문 강조를 하지 않는다.
  - 하단: FR-491 짧은 고지.

**수용 기준**
- AC-472-1: `block` 1건·`warn` 2건 보고서 → 본문 빨강 강조 1개, 노랑 2개.
- AC-472-2: 현재 버전 편집 후 → 배지 "미검사", 직전 보고서는 "이전 버전 v{n} 기준"으로 표시.

---

## 11. 검토 기록

### FR-480 검토 기록 화면
- **우선순위**: MVP / **화면**: `/projects/{projectId}/review-log`(가칭, 기획안 6장 7)
- **설명**:
  - **상단 요약**: 보고서 수(문서/회차/프로젝트 입력), 판정별 수와 차단율(KPI-4: 문서·회차 각각 `block` 보고서 수 ÷ 보고서 수), 경고 승인 수(사유 있는 승인), 게이트 무결성(KPI-5) 건수(정상이면 "0건"), "무결성 검증" 버튼(FR-471-4), "내보내기" 버튼(FR-481).
  - **탭 1 "검사 보고서"**: 행 = 보고서 1건. 열: 검사 완료 시각, 대상("③ 인물 설정 v4" / "12화 v3" / "프로젝트 입력 r2"), 최종 판정 배지, 항목 6개 판정 아이콘, finding 수(차단/경고), 연결 승인("승인 · 사유 있음" / "수정 요청" / "—"), 사용 모델. 정렬 기본 최신순.
    - 필터: 대상 종류(문서 6종 다중 선택, 회차 번호 범위 `from~to`, 프로젝트 입력), 최종 판정(다중), 기간(시작일·종료일, KST), "승인에 쓰인 보고서만", "경고 승인만".
    - 페이지 50행, 커서 기반 페이지네이션.
  - **탭 2 "승인 이력"**: 프로젝트의 모든 `Approval`(target 4종: `document`, `episode_beats`, `episode`, `plan_revision`) 최신순. 열: 시각, 대상, 결정, 사유, 연결 보고서 판정·링크(있는 경우). 회차 조정 승인·거절도 포함한다(05 FR-350).
  - **탭 3 "설정 변경 이력"**: `copyright_settings_history` 행(변경 시각, 경고·차단 기준 전→후).
  - **보고서 상세**(행 클릭, `/projects/{projectId}/review-log/{reportId}`): FR-470 전 필드, 대상 버전 원문에 강조(FR-472와 같은 표현), 연결 승인 목록, `reportHash`·`prevReportHash`, 고지 문구.
  - 조회 API(가칭): `GET /api/projects/{projectId}/copyright-reports?targetType=&docTypes=&episodeFrom=&episodeTo=&verdicts=&from=&to=&approvedOnly=&cursor=`, `GET /api/copyright-reports/{reportId}`. 다른 소유자·없는 보고서 404 `COPYRIGHT_REPORT_NOT_FOUND`.
  - 보관된 프로젝트에서도 모든 탭 조회와 내보내기가 된다(쓰기 기능이 없는 화면).

**수용 기준**
- AC-480-1: 필터 `verdicts=block`, `docTypes=worldbuilding` → ② 문서의 `block` 보고서만, 최신순.
- AC-480-2: 보고서 51건 → 첫 페이지 50행, `nextCursor` 존재.
- AC-480-3: 승인 이력 탭에 `plan_revision` 승인·거절 행 포함.
- AC-480-4: 없는 `reportId` → 404 `COPYRIGHT_REPORT_NOT_FOUND`.

### FR-481 검토 기록 내보내기
- **우선순위**: MVP(D-18)
- **설명**:
  - 요청(가칭): `POST /api/projects/{projectId}/review-log/exports` `{ format: "json" | "csv", filters?: (FR-480 필터와 같음), includeContent: boolean = false }` → `202 { exportId, jobId }`. 작업 `review_log_export`(큐 `maintenance`, `01-architecture` 2.4). 완료 시 SSE `job.succeeded` `details.downloadUrl`.
  - 다운로드: `GET /api/projects/{projectId}/review-log/exports/{exportId}/download`. 파일은 생성 후 **24시간** 보관하고 지운다(D-88). 만료 후 410 `EXPORT_EXPIRED`, 없는 ID 404 `EXPORT_NOT_FOUND`. 내보내기 파일은 증빙 원본이 아니라 사본이며, 원본은 DB의 append-only 테이블이다.
  - **포함 범위**(필터 적용 후): 보고서 전부와 finding, 연결 `Approval`, 프로젝트의 모든 `Approval`(target 4종), `PlanRevision`과 그 `Approval`(05 FR-350), 보고서가 가리키는 버전의 메타데이터(`versionId`, `versionNo`, `createdBy`, `source`, `revertedFrom`, `contentHash`, `createdAt`), `copyright_settings_history`. `includeContent = true`면 보고서가 가리키는 버전의 원문 전체를 더한다.
  - **JSON**: 단일 파일 `nowrite-review-log-{projectId}-{YYYYMMDDHHmmss}.json`(UTF-8). 최상위 `{ manifest, project: { id, title, genreTemplate }, reports: [ { ...FR-470 필드, findings: [], approvals: [] } ], approvals: [], planRevisions: [], versions: [], settingsHistory: [] }`.
  - **CSV**: zip 1개 `nowrite-review-log-{projectId}-{YYYYMMDDHHmmss}.zip` 안에 `manifest.json`, `reports.csv`, `findings.csv`, `approvals.csv`, `plan_revisions.csv`, `versions.csv`, `settings_history.csv`(`includeContent`면 `contents/{versionId}.txt` 추가). CSV는 UTF-8 BOM, 쉼표 구분, RFC 4180 따옴표 규칙, 줄바꿈 `\r\n`, 시각은 KST 문자열. 중첩 필드(`engine`, `comparison`, `details`)는 JSON 문자열 한 칸으로 넣는다. 수식 주입을 막기 위해 `=`, `+`, `-`, `@`로 시작하는 셀 앞에 `'`를 붙인다.
  - Markdown 내보내기는 2단계다(D-88).
  - **매니페스트**: `{ exportedAt, exportedBy, appVersion, format, filters, includeContent, counts: { reports, findings, approvals, planRevisions, versions }, files: [{ name, sha256, bytes }], chainCheck: { verified: boolean, mismatches: [] }, disclaimer }`. 내보내기 작업은 시작할 때 FR-471-4 검증을 실행해 결과를 `chainCheck`에 넣는다.
  - 크기 상한: 보고서 10,000건 또는 파일 200MB를 넘으면 작업을 실패시키고 "기간 필터로 나눠 내보내세요"를 표시한다.
  - AI 생성물 표기: 매니페스트 `disclaimer` 아래에 "이 기록이 가리키는 본문에는 AI 생성물이 포함되어 있으며, 버전별 작성 주체는 versions의 createdBy를 따른다."를 넣는다(FR-490).

**수용 기준**
- AC-481-1: JSON 내보내기 → 파일의 각 보고서 `reportHash`가 DB 값과 같고, 정규 JSON 재계산 값과도 같다.
- AC-481-2: CSV zip → 7개 파일 존재, `manifest.files[].sha256`가 실제 파일 해시와 일치.
- AC-481-3: 셀 값 `=HYPERLINK(...)` → CSV에 `'=HYPERLINK(...)`.
- AC-481-4: 생성 25시간 뒤 다운로드 → 410 `EXPORT_EXPIRED`.
- AC-481-5: 회차 조정 1건(승인) 프로젝트 → `planRevisions` 1건과 `target = plan_revision` 승인 1건 포함.

---

## 12. AI 생성물 표기·고지·확장

### FR-490 AI 생성물 표기·사람 기여 추적 준비
- **우선순위**: MVP(데이터·표기) / 2단계(사람 수정 비율 산출·표시)
- **설명**(D-14):
  - **MVP에서 하는 일**: ① 모든 문서·비트·본문 버전에 `created_by`(`ai`\|`human`)와 `source`(문서 `ai_generate`·`ai_revise`·`human_edit`·`revert`(03 FR-125), 본문 `ai_generate`·`ai_regenerate_full`·`ai_regenerate_beat`·`human_edit`·`revert`(04 FR-222))를 저장하고 원문 전체를 보존한다(diff 계산 가능). ② 버전 목록·보고서·검토 기록에 "AI 생성" / "사람 편집" / "되돌리기(원본: AI|사람)" 배지를 표시한다. ③ 보고서 `authorship`에 검사 버전의 작성 주체를 기록한다. ④ 확정 회차의 `locked_version_id`와 그 회차의 첫 AI 버전을 둘 다 보존해 사후에 "확정본 대비 AI 원본 변경 비율"을 계산할 수 있게 한다.
  - **2단계에서 할 일**(MVP에서 구현하지 않음): 버전 diff 기반 사람 수정 비율(예: 확정본 글자 중 사람 편집 버전에서 추가·변경된 글자 비율) 산출·표시, 플랫폼 제출용 AI 사용 고지 문구 생성. 산식과 의미는 법률 검토(L-3) 후 정한다.
  - MVP는 원고 내보내기가 없으므로(2단계) 원고 파일의 AI 표기 문구는 2단계에서 정한다.

**수용 기준**
- AC-490-1: 모든 `document_versions`·`episode_versions` 행의 `created_by`가 `ai` 또는 `human`(NOT NULL).
- AC-490-2: 사람 편집 버전 검사 보고서 → `authorship.createdBy = "human"`, `source = "human_edit"`.

### FR-491 무보장 고지
- **우선순위**: MVP
- **설명**(00-overview C-1): 고지 문구는 `src/lib/copyright/disclaimer.ts` 한 곳에 두고 버전(`disclaimerVersion`, 초기 `"2026-12-28"`)을 매긴다.
  - **긴 문구**(보고서 상세, 검토 기록 화면 하단, 내보내기 매니페스트): "NoWrite의 저작권 검사는 웹 검색 결과, AI 모델의 사전 지식, 이 계정의 자체 생성물만을 비교 대상으로 하는 자동 검사입니다. 검사에 잡히지 않은 기존 저작물과의 유사성이 있을 수 있으며, 통과 판정은 저작권 침해가 없음을 보장하지 않습니다. 이 기록은 검사와 사람의 확인 과정을 남긴 자료이며 법률 자문이 아닙니다."
  - **짧은 문구**(저작권 검토 패널 하단, 경고 승인 모달 하단): "자동 검사 결과는 침해가 없음을 보장하지 않습니다."
  - 문구를 바꾸면 `disclaimerVersion`을 바꾸고, 각 보고서에는 저장 당시 버전이 남는다.

**수용 기준**
- AC-491-1: 보고서 상세 화면·내보내기 매니페스트에 긴 문구 포함.
- AC-491-2: 경고 승인 모달에 짧은 문구 포함.

### FR-492 외부 표절 검사 어댑터
- **우선순위**: MVP(인터페이스) / 2단계(구현)
- **설명**(D-08, ADR-10):
  - MVP: `PlagiarismChecker` 인터페이스(`01-architecture` 6.2)와 항상 `{ status: "not_checked", provider: "none" }`를 돌려주는 `none` 구현만 둔다. 검사 작업은 `text_similarity` 단계에서 이 어댑터를 호출하고 결과를 보고서 `externalPlagiarism`에 저장한다. 판정에는 영향이 없고 보고서·패널에 "외부 표절 검사 미실시(2단계 예정)"로 표시한다.
  - **2단계 연결 규칙**(구현 시 이 규칙을 따른다): 실제 구현이 `checked`를 돌려주면 각 `matches[]`를 `text_similarity` finding(`comparison.sourceType = "external"`)으로 바꾼다. 일치 길이는 `[start, end)`를 FR-440으로 정규화한 길이로 다시 재고, FR-441의 R-TX-1/R-TX-3 기준값을 그대로 적용한다. 공급자 점수(`score`)는 `details.providerScore`에 기록만 하고 판정에 쓰지 않는다. 외부 호출 실패는 다른 항목과 같이 검사 전체 실패로 처리한다. 외부로 본문을 보내므로 도입 시 원문 전송 고지와 설정 토글(기본 꺼짐)을 함께 추가한다.

**수용 기준**
- AC-492-1: MVP 보고서 → `externalPlagiarism = { status: "not_checked", provider: "none" }`, 최종 판정 영향 없음.

---

## 13. 법률 검토 필요 사항

아래는 자동 검사로 판단할 수 없어 MVP 명세에서 **기본값만 정하고 법률 검토 후 확정**할 항목이다(00-overview C-1 확장). 검토 결과가 기본값과 다르면 이 문서와 `decisions.md`를 고친다.

| ID | 항목 | MVP 기본값(이 문서) | 검토 질문 |
|---|---|---|---|
| L-1 | 텍스트 유사도 기준값 | 정규화 후 연속 50자 차단·20자 경고(D-07, FR-441) | 한국어 웹소설에서 이 길이가 "실질적 유사성" 판단 근거로 적정한가 |
| L-2 | 플랫폼별 AI 사용 고지 문구 | MVP 미제공(FR-490, 2단계) | 국내 주요 연재 플랫폼의 AI 생성물 고지 의무·문구 |
| L-3 | 사람의 창작 기여분 | 원천 데이터만 저장(FR-490) | 저작권 등록 시 수정 비율을 어떻게 산정·제시해야 하는가 |
| L-4 | 시·가사 보호 기간 판단 | 저작자 사망 연도 + 70 < 검사 연도면 `pass`(R-QT-2), LLM이 제시한 사망 연도를 그대로 사용 | 1963년 이전 사망자의 50년 규정 경과 조치, 공동저작물·외국 저작물 처리, LLM 제시 연도의 신뢰성 |
| L-5 | 실존 인물 사용 범위 | 사망 후 100년 미만 인물의 등장 `warn`, 부정적 맥락 `block`, 역사 인물은 부정적 맥락만 `warn`(R-TP-1~5) | 퍼블리시티권·명예훼손(사자 명예훼손 포함) 기준과 기간 |
| L-6 | 상표 사용 범위 | 가상 조직명 사용 `warn`, 결함·범죄·비하 연결 `block`(R-TP-6~8) | 작품 내 상표 언급의 허용 범위 |
| L-7 | 제목 충돌 | 기존 작품 제목과 완전 일치 `block`(R-PN-2) | 제목의 보호 여부와 상표 등록된 제목 처리 |
| L-8 | 보고서 내 개인정보 | 실존 인물 이름·웹 검색 발췌를 보고서에 무기한 보존(FR-471) | 보존 기간·삭제 요청 대응 의무 |
| L-9 | 웹 검색 발췌 저장 | 검색 결과 제목·URL·발췌(≤300자)를 증빙으로 저장(FR-421) | 발췌 저장의 저작권상 허용 범위 |
| L-10 | 증빙 효력 | 해시 체인·내보내기 매니페스트(FR-471·481) | 분쟁 시 증거로 인정받기 위해 추가로 필요한 조치(타임스탬프 인증 등) |

---

## 14. 한계와 2단계 확장

### 14.1 MVP 한계
| ID | 한계 | 원인 | 사용자 고지 |
|---|---|---|---|
| LM-1 | 웹 검색에 잡히지 않는 작품(비공개·유료 회차·오래된 출판물)과의 문장 일치를 찾지 못한다 | 외부 텍스트 코퍼스 없음(00-overview C-2, D-08) | FR-491 긴 문구 |
| LM-2 | 설정·플롯·인용·상표 판정은 LLM 사전 지식에 의존하며, 학습 시점 이후 작품이나 덜 알려진 작품은 놓칠 수 있다 | MVP 비교 수단 한정 | FR-491 |
| LM-3 | 고유명사는 이름만 검색하므로 동명이인 작품 여부를 LLM 분류에 의존한다 | 검색 결과 5건 한도 | 근거 카드에 출처 URL 표시 |
| LM-4 | 의역·번안 수준의 문장 유사는 텍스트 유사도로 잡지 못한다(연속 일치만 측정) | shingle 방식(D-29) | 설정·플롯 유사도가 일부 보완 |
| LM-5 | 같은 LLM 출력이면 판정은 재현되지만, 같은 내용을 다시 심사하면 LLM 출력이 달라질 수 있다 | LLM 비결정성 | `block` 재심사 금지(D-36)로 우회만 차단 |
| LM-6 | 검사 비용: 회차 1편당 LLM 심사 호출 2~3회 + 신규 고유명사 수만큼 웹 검색 | 6개 항목 실행 | 비용 지표는 Step 13 |

### 14.2 2단계 확장
| 확장 | 연결 지점 | 비고 |
|---|---|---|
| 외부 표절 검사 API | `PlagiarismChecker` 구현 추가 + `PLAGIARISM_PROVIDER` 전환(FR-492 연결 규칙) | 핸들러·도메인 코드 수정 없음(ADR-10) |
| 사람 수정 비율 산출·표시 | FR-490 원천 데이터 | L-3 검토 후 |
| Markdown 검토 기록 내보내기 | FR-481 매니페스트 형식 재사용 | D-88 |
| 원고 내보내기의 AI 표기 | 원고 내보내기(2단계)와 함께 | L-2 검토 후 |
| 입력 필터 사전 사용자 확장 | `lexicon.ko.json` 위에 사용자 사전 계층 추가 | MVP는 시스템 사전만 |

---

## 15. 추적 표

### 15.1 기획안 5.2 검사 6종 → FR
| 기획안 5.2 검사 | 코드값 | 입력 | 방법 | 판정 기준 | 출력 형식 |
|---|---|---|---|---|---|
| 입력 필터 | `input_filter` | FR-410 입력 | FR-410 L1(패턴·사전)+L2(LLM), FR-411 실행 시점 | FR-410(발견 시 `warn`, `block` 없음) | FR-410 출력 형식, FR-470 |
| 고유명사 충돌 | `proper_noun` | FR-420 | FR-421 웹 검색(D-09)+LLM 분류 | FR-421 R-PN-1~7 | FR-421 출력 형식 |
| 설정·플롯 유사도 | `plot_similarity` | FR-430 입력 | FR-430 자체 후보 탐색+LLM 심사 | FR-430 R-PL-1~4 | FR-430 출력 형식·근거 제시 형식 |
| 텍스트 유사도 | `text_similarity` | FR-441 입력, FR-440 코퍼스 | FR-440 정규화·shingle(D-29), FR-441 연속 일치 계산 | FR-441 R-TX-1~4(50/20자, D-07, 설정 가능 FR-442) | FR-441 출력 형식 |
| 인용 검사 | `quotation` | FR-450 입력 | FR-450 LLM 심사 | FR-450 R-QT-1~6 | FR-450 출력 형식 |
| 상표·실존 인물 | `trademark_person` | FR-451 입력 | FR-451 LLM 심사 | FR-451 R-TP-1~8 | FR-451 출력 형식 |

### 15.2 기획안 5.3 보고서 항목 → 필드
| 5.3 항목 | 필드(FR-470) |
|---|---|
| 걸린 구간 | `findings[].span`, `findings[].excerpt`(+`segmentIndex`·`section`), 기준 원문 `versionId`·`contentHash` |
| 유사하다고 본 근거 | `findings[].evidence`, `findings[].details`(규칙 ID 포함) |
| 비교 대상 | `findings[].comparison`, `corpusSnapshot`, `externalPlagiarism` |
| 검사 시각 | `checkStartedAt`, `checkCompletedAt` |
| 모델 버전 | `engine.models[].model`, `engine.promptVersions`, `engine.webSearch`, `engine.embedding` |
| 승인자·사유 | `approvals[]`(`Approval.approver`, `reason`, `decision`, `createdAt`, `copyright_report_id`로 연결) |
| (5.3) AI 생성물 표기·수정 비율 | `authorship`(FR-490), 2단계 산출 |

### 15.3 spec-plan Step 7 "포함할 내용" → 위치
| 포함할 내용 | 위치 |
|---|---|
| FR-4xx 목록 | 2장 |
| 검사 파이프라인과 적용 대상 매트릭스 | FR-401, FR-402 |
| 입력 필터(패턴 감지·경고 UX·시스템 프롬프트 고정 규칙) | FR-410~413 |
| 고유명사 충돌(대상·웹 검색 어댑터·판정 기준) | FR-420, FR-421 |
| 설정·플롯 유사도(LLM 심사 기준·근거 형식) | FR-430 |
| 텍스트 유사도(정규화·n-gram/임베딩·50/20자·코퍼스) | FR-440~442(임베딩은 FR-430 자체 후보 탐색에만 사용, D-29) |
| 인용 검사, 상표·실존 인물 검사 | FR-450, FR-451 |
| 판정 집계·경고 사유·차단 해소 | FR-460~462 |
| 보고서 필드·불변 보존 | FR-470, FR-471 |
| 검토 기록 화면·내보내기 | FR-480, FR-481 |
| AI 생성물 표기·사람 기여 추적 준비, 법률 검토 목록 | FR-490, 13장 |
| 한계와 2단계 확장 | 14장, FR-492 |

### 15.4 상태 전이 → FR
| 전이 | 이 문서의 역할 | FR |
|---|---|---|
| TD-02, TD-06, TD-07 / TE-09, TE-15 | 검사 작업 등록(대상·항목·설정 스냅샷) | FR-401, FR-402 |
| TD-08 / TE-11 | 최종 `pass`/`warn` 보고서 저장 | FR-460, FR-470 |
| TD-09 / TE-12 | 최종 `block` 보고서 저장, 차단 해시 등록 | FR-460, FR-462 |
| TD-10 / TE-13 | 항목 실패 → 보고서 없음 | FR-402, FR-460 |
| TD-11 / TE-17 | `G-REPORT`·`G-REASON`, 승인 기록과 보고서 연결 | FR-461 |
| TD-01·05·06 / TE-08·14·15 | 차단 해소 경로, 회피 지시, `G-NOT-BLOCKED-HASH` | FR-462 |
| TD-01, TE-01·07·08, TP-00 작업 내부 | 지시문 입력 필터 | FR-411 |

---

## 16. 이 문서에서 새로 정의한 에러 코드
`02-state-machines` 9.2와 03·04·05의 목록에 더해 Step 9가 엔드포인트에 매핑한다.

| 코드 | HTTP | 클래스 | 발생 FR |
|---|---|---|---|
| `COPYRIGHT_REPORT_NOT_FOUND` | 404 | `NotFoundError` | FR-480 |
| `EXPORT_NOT_FOUND` | 404 | `NotFoundError` | FR-481 |
| `EXPORT_EXPIRED` | 410 | `GoneError`(Step 9가 `01-architecture` 6장 클래스 표에 추가) | FR-481 |
| `CHECK_INCOMPLETE` | — (작업 오류 코드) | 비재시도 작업 실패(HTTP 응답 아님) | FR-460(SSE `job.failed`의 오류 코드) |

---

## 17. 후속 문서 인계 사항
| 대상 Step | 인계 내용 |
|---|---|
| Step 8 (데이터 모델) | `copyright_reports`(FR-470 필드, `report_hash`·`prev_report_hash`), `copyright_findings`, `copyright_settings_history`, `proper_noun_search_cache`(30일), `text_shingles`(xxHash64·정규화 오프셋), `review_log_exports`(24시간), 버전 테이블의 `input_filter_result`, `projects.copyright_text_warn_chars/block_chars`, append-only 트리거 4개(FR-471) |
| Step 9 (API) | 미리보기·보고서 조회·설정 변경·내보내기 가칭 엔드포인트, `avoidReportId` payload, 16장 에러 코드, `GoneError`(410) 추가 |
| Step 10 (파이프라인) | `copyright_check` 작업 단계·병렬도·분할(FR-402), 생성 작업 첫 단계 입력 필터(FR-411), `text_index`·`review_log_export` 작업, `CopyrightTarget` 필드 확정, 재시도·타임아웃 |
| Step 11 (프롬프트) | 저작권 고정 규칙 상수(FR-413), 입력 필터 L2·고유명사 분류·설정/플롯 심사·인용/상표 심사 출력 JSON 스키마, 장르 템플릿별 관용 요소 목록(FR-430, 템플릿당 30개 이상), `lexicon.ko.json` 선정·갱신 절차(FR-410), 회피 지시 문구(FR-462) |
| Step 12 (UI) | 입력 필터 인라인 경고·확인 모달·보드 배너(FR-412), `CopyrightPanel`(FR-472), 경고 승인 모달(FR-461), 검토 기록 화면(FR-480), 저작권 검사 설정 섹션(FR-442) |
| Step 13 (NFR) | 회차 검사 p90 ≤ 120초(FR-402), 검사 비용(LM-6), `text_shingles` 용량 |
| Step 14·15 | 이 문서의 AC를 Given-When-Then·테스트 케이스로 확장, 규칙표(R-PN·R-PL·R-TX·R-QT·R-TP)와 FR-460 판정 표 행마다 단위 테스트 1개 이상 |

---

## 18. 자기 검증 결과

| 검증 기준(spec-plan Step 7) | 결과 | 근거 |
|---|---|---|
| 기획안 5.2 표의 6개 검사가 모두 FR로 정의되고 각각 입력·방법·판정 기준·출력 형식이 있다 | 충족 | 15.1 표: 6개 검사 모두 입력·방법·판정 기준(규칙 ID 표)·출력 형식 위치를 명시. FR-410(입력 필터), FR-420·421(고유명사), FR-430(설정·플롯), FR-440·441(텍스트), FR-450(인용), FR-451(상표·실존 인물) |
| 최종 판정 집계 규칙이 표 또는 의사코드로 모호함 없이 정의되어 있다 | 충족 | FR-460: TypeScript 의사코드(항목 6개 고정, 적용 항목 실패 시 보고서 없음, 비적용 제외, 최댓값) + 판정 표(차단 수·경고 수 → 최종 판정·상태·승인 가능 여부). 항목 내부 판정도 규칙표로 결정적 정의 |
| 보고서 필드가 기획안 5.3 항목을 모두 포함한다 | 충족 | FR-470 표의 "5.3 항목" 열과 15.2 표: 걸린 구간, 근거, 비교 대상, 검사 시각, 모델 버전, 승인자·사유 모두 필드에 대응. AC-470-1로 검증 |
| 임계값(20자/50자)이 설정 가능 항목으로 명시되어 있다 | 충족 | FR-442: 프로젝트 설정 `textWarnChars`(20~200, 기본 20)·`textBlockChars`(21~1,000, 기본 50)(D-112), 전역 기본값 환경 변수, 변경 이력·영향 범위. FR-441은 `settingsSnapshot` 값을 사용 |
| 의존 문서와 모순 없음 | 충족 | 판정 코드값 3종·최종 판정 = 가장 심한 것(02 6.1), 검사 1회 = 보고서 1건·버전 1개에만 유효(02 6.1), 검사 실패 시 보고서 없음과 상태 복귀(02 TD-10·TE-13), `G-REPORT`·`G-REASON` 10~2,000자(02 1.4, D-37), `block` 재검사 금지(D-36), 비트 검사 없음(D-44), `Approval`과 보고서 연결(02 6.4), 50/20자 기본값(D-07)·코퍼스 범위(D-08, C-2)·웹 검색 어댑터(D-09)·shingle 판정(D-29)·입력 필터 비차단(D-56)·내보내기 MVP(D-18)·원천 데이터 저장(D-14)·모델 라우팅(D-16)·보관 프로젝트 무삭제(D-51)를 그대로 사용. 항목 코드값 6종은 00-overview 7.3과 동일. 03 FR-103·106·121·128·160, 04 FR-211·221·230·235, 05 FR-303·350이 Step 7에 넘긴 인계 항목을 모두 반영(FR-411·412·413·420·442·481) |
