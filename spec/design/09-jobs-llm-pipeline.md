# 09. 비동기 작업·LLM 파이프라인 설계

> 근거 문서: `spec/01-architecture.md`(Step 2, 런타임·큐 초기값·어댑터 원칙), `spec/02-state-machines.md`(Step 3, 전이·가드·8장 실패 복구), `spec/requirements/04-fr-episodes.md`(Step 5, 비트·본문·검사·요약), `spec/requirements/06-fr-copyright.md`(Step 7, 저작권 파이프라인), `spec/design/07-data-model.md`(Step 8, `jobs` 등 테이블). 이벤트·작업 오류 코드는 `spec/design/08-api.md` 5장·6.3을 그대로 쓴다.
> 이 문서가 확정하는 것: 작업 종류별 입력·출력·모델·재시도·실패 상태, 큐·우선순위·동시성, 작업 체인, 동시 실행 금지 조합, 재시도·타임아웃·취소·멱등성, 진행 보고 경로, 맥락 조립·토큰 예산, 모델 라우팅, 프롬프트 캐싱, 스트리밍·구조화 출력, 사용량·비용 기록, LLM·웹 검색·임베딩 어댑터 인터페이스.
> 이 문서에서 정한 기본값은 `decisions.md` D-119~D-136에 한 줄씩 남겼다.

---

## 0. 용어

| 용어 | 뜻 |
|---|---|
| 작업(job) | `jobs` 행 1개 = BullMQ job 1개(`jobId = jobs.id`, `01-architecture` 5.3). `jobs.type`은 07 4.2 `job_type` 12종 |
| LLM 호출(call) | 작업 안에서 `LlmClient.generate()`를 1번 부르는 것. 호출 종류는 `LlmTask`(01 6.2) 10종 |
| 호출 재시도 | 한 LLM·검색·임베딩 호출을 같은 작업 안에서 다시 보내는 것(5.1) |
| 작업 재시도 | BullMQ가 작업 전체를 처음부터 다시 실행하는 것(5.2) |
| 최종 실패 | 호출·작업 재시도를 모두 소진했거나, 비재시도 오류이거나, 취소·타임아웃인 경우. 02 8장 복구 전이를 실행한다 |
| 결과 저장 트랜잭션 | 작업 결과를 DB에 쓰고 상태를 전이하는 트랜잭션 1개. 항상 `projects` 행 `FOR UPDATE`로 시작한다(D-45) |
| 고정 블록 A / 문서 묶음 블록 B | 프롬프트 캐싱 대상 시스템 블록(9장) |

---

## 1. 작업 종류 카탈로그

### 1.1 요약 표

| # | `jobs.type` | 안에서 쓰는 `LlmTask` | 큐 | 우선순위(2.2) | 대상(`target_type`) | 등록 시점(전이) | 작업 타임아웃 | 작업 재시도(`attempts`) | 취소 |
|---|---|---|---|---|---|---|---|---|---|
| J1 | `document_generation` | `input_filter`, `document_generation` | `generation` | 3 | `document` | TD-01(생성·AI 수정·④⑤ 재구성) | 900초(⑤는 5.3 식, 최대 3,600초) | 1 | 가능 |
| J2 | `beat_generation` | `input_filter`, `beat_generation` | `generation` | 2 | `episode` | TE-01 | 600초 | 1 | 가능 |
| J3 | `episode_generation` | `input_filter`, `episode_generation`, `length_adjustment` | `generation` | 1 | `episode` | TE-07, TE-08 | 1,200초 | 1 | 가능 |
| J4 | `plan_revision` | `input_filter`, `plan_revision` | `generation` | 3 | `plan_revision` | TP-00 | 900초 | 1 | 가능 |
| J5 | `copyright_check` | `copyright_review`(웹 검색 포함), `input_filter`(프로젝트 입력은 J7) | `check` | 회차 1 / 문서 2 | `document` \| `episode` | TD-02, TD-06, TD-07, TE-09, TE-15 | 회차 600초 / 문서 5.3 식(최대 1,800초) | 1 | 가능(회차는 짝 J6 함께) |
| J6 | `consistency_check` | `consistency_check` | `check` | 1 | `episode` | TE-09, TE-15(J5와 같은 트랜잭션) | 480초 | 1 | 가능(짝 J5 함께) |
| J7 | `input_filter` | `input_filter` | `check` | 5 | `project` | 프로젝트 생성·입력 설정 변경 커밋 후(03 FR-103·106) | 180초 | 1 | 가능 |
| J8 | `episode_summary` | `episode_summary` | `maintenance` | 1 | `episode` | TE-17, 재실행 API(FR-254) | 300초 | 1 | 가능 |
| J9 | `state_extraction` | `state_extraction`(동일인 판정 후보가 있을 때만) | `maintenance` | 1 | `episode` | J8 결과 저장 트랜잭션, 재실행 API | 180초 | 3 | 불가 |
| J10 | `text_index` | — | `maintenance` | 2 | `document_version` \| `episode_version` | TD-11(승인 내용 해시 변경 시), TE-17 | 300초 | 3 | 불가 |
| J11 | `embedding_index` | — | `maintenance` | 3 | `document_version` \| `episode_version` | TD-11(승인 내용 해시 변경 시), TE-17 | 600초 | 3 | 불가 |
| J12 | `review_log_export` | — | `maintenance` | 4 | `project` | 내보내기 요청(C-08) | 1,800초 | 1 | 가능 |

- 큐 배정은 07 5.24 `jobs` CHECK(`queue = CASE …`)와 같다. 01 2.4 표의 `maintenance` 큐 모델 "Haiku"는 J8·J9만 해당하고 J10~J12는 LLM을 쓰지 않는다.
- "분량 조정"은 별도 작업이 아니라 J3 안의 `length_adjustment` 호출이다(04 1.2-4). "저작권 검사 각 항목"은 J5 안의 단계다(1.6). "회차 조정 재구성"은 J4(조정안)와, 조정 승인 뒤 ④⑤에 대한 J1(재구성 payload 포함)로 나뉜다(1.2·1.5).
- 취소 불가 3종(J9·J10·J11)은 08 J-03의 409 `JOB_NOT_CANCELABLE`과 같다(D-117).

### 1.2 J1 `document_generation`

| 항목 | 정의 |
|---|---|
| payload | `{ documentId, docType, mode: 'generate'\|'revise', instruction: string\|null, basis: { [docType]: versionId } \| { project_settings_rev }, baseVersionId: uuid\|null(revise면 필수), avoidReportId: uuid\|null(D-89), planRevision: null \| { planRevisionId, lockedCount, remainingRange: {from,to}, selectedOptionId }(05 FR-341·342) }` |
| 처리 단계(08 5.4) | `preparing`(맥락 조립 7.2) → `input_filter`(지시문 L1+L2, ①이면 프로젝트 입력 포함, 06 FR-411) → `generating`(LLM, ⑤는 5.3 분할 호출) → `validating`(구조 검사 03 FR-110, ④ 재구성이면 확정 구간 보존 검사 05 FR-341, ⑤ 재구성이면 결정적 병합 05 FR-342) → `saving` |
| 출력(저장) | `document_versions` 1행(`created_by = ai`, `source = ai_generate`\|`ai_revise`, `basis_snapshot = payload.basis`, `structure_warnings`, `input_filter_result`, `model`, `job_id`) + TD-02(→ `copyright_check`, J5 등록) 또는 TD-03(→ `draft`, `warning = basis_outdated`\|`blocked_content_unchanged`). `jobs.result = { versionId, warning?, genreTemplateVersion, promptVersion }` |
| 모델 | `LLM_MODEL_GENERATION`(기본 `claude-opus-5-5`), 입력 필터 L2는 `LLM_MODEL_LIGHT` |
| 호출 재시도 | 일시 오류 3회(5.1), 출력 검증 실패 2회 재요청(5.1). 출력 검증 실패 = 응답이 `max_tokens`로 잘림, `section_missing`·`format_invalid` 구조 경고 1개 이상, `<<<NOTES>>>` 뒤 메모가 300자 초과, ④ 재구성의 보존 규칙 위반 |
| 최종 실패 코드 | `OUTPUT_SCHEMA_INVALID`, `LOCKED_RANGE_MODIFIED`(④ 재구성 보존 위반으로 소진), `CONTEXT_TOO_LARGE`(7.2), `LLM_UNAVAILABLE`, `LLM_REFUSED`, `JOB_TIMEOUT`, `JOB_CANCELED`, `TARGET_STATE_CHANGED` |
| 실패 시 상태 | TD-04: 문서 상태·`current_version_id` 그대로, 새 버전 없음 |
| 빈 남은 구간 ⑤(N = L) | LLM 호출 0회. 1~L화 항목만 남긴 버전을 바로 만든다(`model = null`, 05 FR-342) |

### 1.3 J2 `beat_generation`

| 항목 | 정의 |
|---|---|
| payload | `{ episodeId, episodeNumber, instruction: string\|null, basis: { documents: {×6 approved_version_id}, storyStateAsOf: n−1 }, requestedStatus: 'pending'\|'beats_draft'\|'beats_approved' }` |
| 처리 단계 | `preparing`(7.3) → `input_filter` → `generating` → `validating` → `saving` |
| 출력 | `episode_beats_versions` 1행(`created_by = ai`, `source = ai_generate`, 근거 맵, `input_filter_result`) + TE-02(→ `beats_draft`). 저장 시 payload 근거 맵이 현재 6종 `approved_version_id`와 다르면 상태 전이는 그대로 하고 `warning = basis_outdated`를 붙인다(D-130). ⑤ n화 항목이 없으면 `warning = outline_missing`(D-62) |
| 모델 | `LLM_MODEL_GENERATION` |
| 출력 검증(위반 = 출력 검증 실패) | JSON 스키마(Step 11), 비트 3~6개, 필수 필드(`purpose`·`characters`·`summary`) 비어 있지 않음, `targetChars` 합계가 허용 분량 범위 안(D-57), ⑤ n화 "회수할 떡밥" ID가 어느 비트의 `foreshadowing.resolve`에 있음(04 FR-211) |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청 |
| 최종 실패 코드 | `OUTPUT_SCHEMA_INVALID`, `CONTEXT_TOO_LARGE`, `LLM_UNAVAILABLE`, `LLM_REFUSED`, `JOB_TIMEOUT`, `JOB_CANCELED`, `TARGET_STATE_CHANGED`(회차가 `discarded`가 됨 등) |
| 실패 시 상태 | TE-03: 회차 상태·비트 그대로 |

### 1.4 J3 `episode_generation`(분량 재조정 포함)

| 항목 | 정의 |
|---|---|
| payload | `{ episodeId, episodeNumber, mode: 'full'\|'beat', beatIndex: int\|null, beatsVersionId, baseVersionId: uuid\|null(beat 모드 필수), instruction, basis: { documents, storyStateAsOf }, lengthSettings: { min, max, tolerance, allowedMin, allowedMax }, beatTargets: int[], avoidReportId: uuid\|null }` |
| 처리 단계 | `preparing`(7.4 맥락 조립·토큰 측정·축소) → `input_filter` → `generating`(스트리밍, `<<<BEAT k>>>` 마커 출력, D-61) → `length_adjusting`(0~2회, `done`/`total`) → `saving` |
| 분량 재조정 | 판정(04 FR-231)이 `below`/`above`이면 `length_adjustment` 호출을 최대 2회(D-15·D-65). `within`이면 즉시 멈춘다. beat 모드는 구간 k만 재조정(04 FR-232). 재조정 호출이 최종 실패하거나 마커 구조를 깨면 그 시도는 실패로 기록하고 직전 결과를 유지한다(`adjustmentFailed = true`). 이 경우에도 작업은 성공이다(02 8장) |
| 출력 | `episode_versions` 1행(`segments`, `body`, `content_hash`, `char_count`, `length_result`, `beat_targets`, `basis_snapshot`, `context_manifest`, `length_adjustments`, `input_filter_result`, `model`, `job_id`) + TE-09(→ `checking`, J5·J6 등록) 또는 생성 결과 해시가 과거 `block` 해시와 같으면 TE-09 단서(→ `editing`, 검사 미등록, `warning = blocked_content_unchanged`). 분량 범위 밖으로 저장되면 `warning = length_out_of_range` |
| 모델 | 생성·재조정 모두 `LLM_MODEL_GENERATION`(04 FR-232) |
| 출력 검증 | 구간 수 = 비트 수(마커 개수), 구간마다 1자 이상, `body` ≤ 30,000자(04 FR-222), 응답이 `max_tokens`로 잘리지 않음 |
| 호출 재시도 | 생성: 일시 오류 3회, 출력 검증 실패 2회 재요청. 재조정: 일시 오류 3회, 출력 검증 실패는 재요청 없이 그 시도를 실패로 센다 |
| 최종 실패 코드 | `OUTPUT_SCHEMA_INVALID`, `CONTEXT_TOO_LARGE`, `LLM_UNAVAILABLE`, `LLM_REFUSED`, `JOB_TIMEOUT`, `JOB_CANCELED`, `TARGET_STATE_CHANGED`(회차가 `generating`이 아님) |
| 실패 시 상태 | TE-10: `pre_job_status`로 복귀, 부분 스트림 폐기, 새 버전 없음 |

### 1.5 J4 `plan_revision`

| 항목 | 정의 |
|---|---|
| payload | `{ planRevisionId, kind: 'extend'\|'shrink', oldTotal, newTotal, lockedCount: L, instruction, basis: { arc_structure: versionId, episode_outline: versionId } }` |
| 처리 단계 | `preparing`(7.6) → `input_filter`(방향 메모) → `generating` → `validating`(05 FR-322 검증 규칙 ①~⑥, 옵션 수: 늘리기 1개, 줄이기 2~3개, N = L이면 1개, D-75) → `saving` |
| 출력 | `plan_revisions.diff`·옵션·미회수 떡밥·`input_filter_result` 갱신 + TP-01(→ `proposed`) |
| 모델 | `LLM_MODEL_GENERATION` |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청 |
| 최종 실패 코드 | `OUTPUT_SCHEMA_INVALID`, `CONTEXT_TOO_LARGE`, `LLM_UNAVAILABLE`, `LLM_REFUSED`, `JOB_TIMEOUT`, `JOB_CANCELED` |
| 실패 시 상태 | TP-02: `failed`, `plan_revisions.failure = { code, message }`. 총 회차·문서·회차 변화 없음 |
| 되돌리기 조정(TP-05) | 작업을 만들지 않는다(D-81, LLM 없음) |

### 1.6 J5 `copyright_check`

| 항목 | 정의 |
|---|---|
| payload | `{ target: CopyrightTargetRef { targetType: 'document'\|'episode', targetId, versionId }, settingsSnapshot: { textWarnChars, textBlockChars, properNounMaxSearch, searchCacheDays, splitChars: 40000 }, pairJobId: uuid\|null(회차는 J6 ID) }`. `settingsSnapshot`은 등록 트랜잭션에서 고정(06 FR-402) |
| 처리 단계(08 5.4 `checking` + `item`) | `preparing`(`CopyrightTarget` 조립 12.4) → `checking`: ① `input_filter` 복사(LLM 없음, 06 FR-401 ※1) ② `text_similarity`(DB 계산, 시작 전 3.4 색인 대기) ③ LLM 항목 3묶음을 최대 3개 병렬: `proper_noun`(추출 → 웹 검색 → 분류), `plot_similarity`(pgvector 후보 → 심사), `quotation`+`trademark_person`(1호출 공동 심사) → `aggregating`(06 FR-460) → `saving` |
| 분할 | 대상이 40,000자를 넘으면 ②③ LLM 묶음을 H2(문서)·비트 구간(회차) 경계에서 40,000자 이하로 나눠 호출(06 FR-402). 분할 묶음끼리는 순차, 묶음 종류끼리는 병렬 |
| 웹 검색 | 후보마다 1회, 동시 4개, 검색 결과 캐시 30일(`proper_noun_search_cache`), 신규 검색 60개 상한(D-86) |
| 출력 | `copyright_reports` 1행 + `copyright_findings` N행(`report_hash`·`prev_report_hash` 체인, D-87) + 문서 TD-08/TD-09, 회차는 J6과 합류(3.3) 후 TE-11/TE-12. `jobs.result = { reportId, verdict, promptVersion, corpusPendingSourceIds? }` |
| 모델 | 심사·분류·웹 검색 호출 `LLM_MODEL_REVIEW`(기본 `claude-sonnet-5-5`) |
| 호출 재시도 | LLM 일시 오류 3회, 출력 검증 실패 2회 재요청(06 FR-402), 웹 검색 일시 오류 2회 |
| 최종 실패 코드 | `CHECK_INCOMPLETE`(`jobs.error.item` = 실패 항목 코드, `cause` ∈ `search_failed`·`llm_failed`·`llm_output_invalid`·`timeout`·`canceled`, 06 FR-402), `JOB_TIMEOUT`, `JOB_CANCELED`, `TARGET_STATE_CHANGED` |
| 실패 시 상태 | 보고서 없음. 문서 TD-10(→ `check_entry`), 회차 TE-13(→ `editing`, 3.3 합류 규칙) |

### 1.7 J6 `consistency_check`

| 항목 | 정의 |
|---|---|
| payload | `{ episodeId, episodeNumber, versionId, beatsVersionId, storyStateAsOf, pairJobId(J5 ID) }` |
| 처리 단계 | `preparing`(7.7, 결정적 사전 검사 D-66: 죽은 인물·떡밥 목록·금지 요소·대사 비율) → `checking`(LLM 1회) → `saving` |
| 출력 | `consistency_check_results` 1행(지적 최대 30건, 초과 시 심각도 순 30건 + `truncated = true`). 결정적 사전 검사의 `high` 결과는 LLM 출력과 무관하게 포함(04 AC-233-3). 이후 3.3 합류 |
| 모델 | `LLM_MODEL_REVIEW` |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청(지적 31건 이상은 검증 실패가 아니라 잘라서 저장) |
| 최종 실패 코드 | `CHECK_INCOMPLETE`(`cause` 같은 값), `JOB_TIMEOUT`, `JOB_CANCELED`, `TARGET_STATE_CHANGED` |
| 실패 시 상태 | TE-13(→ `editing`), 짝 J5의 완료 결과는 저장(04 FR-230) |

### 1.8 J7 `input_filter`(프로젝트 입력)

| 항목 | 정의 |
|---|---|
| payload | `{ projectId, settingsRevisionId, settingsRev }` |
| 처리 | `checking`(필드별 L1 패턴 + L2 LLM, 06 FR-410·411) → `saving` |
| 출력 | `copyright_reports`(target=`project_input`, `input_filter`만 `applicable = true`) 1행 |
| 모델 | `LLM_MODEL_LIGHT`(기본 `claude-haiku-5-5`) |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청 |
| 실패 시 상태 | 상태 변화 없음(D-56). 보고서 없음, 보드 배너에 "입력 검사 다시 실행" 버튼 |
| 참고 | 생성 작업(J1~J4) 첫 단계의 지시문 입력 필터는 이 작업이 아니라 그 작업 안의 호출이다. 그 L2가 최종 실패하면 생성은 계속하고 `input_filter_result = { verdict: 'warn', status: 'l2_failed', findings: L1 }`(06 FR-411) |

### 1.9 J8 `episode_summary`

| 항목 | 정의 |
|---|---|
| payload | `{ episodeId, episodeNumber, lockedVersionId, storyStateAsOf: n−1 }` |
| 처리 | `summarizing`(7.8 입력, LLM 1회) → `saving` |
| 출력 | `episode_summaries` 1행(`headline` 1~80자, `summary` 300~600자, `state_delta` ≤ 20,000자, 04 FR-252) + 같은 트랜잭션에서 J9 행 생성(`parent_job_id` = J8, D-68) |
| 모델 | `LLM_MODEL_LIGHT` |
| 출력 검증 | JSON 스키마, 필드 길이, `stateDelta` 배열 상한(`characters` 30, `facts` 30, `foreshadowing` 20, `newTerms` 20), `facts[].op = update`면 `factId` 필수 |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청 |
| 최종 실패 코드 | `OUTPUT_SCHEMA_INVALID`, `LLM_UNAVAILABLE`, `LLM_REFUSED`, `JOB_TIMEOUT`, `JOB_CANCELED` |
| 실패 시 상태 | n화 `locked` 유지, J9 미생성, n+1화 `G-STATE-READY` 차단(02 5.4, 04 FR-254) |

### 1.10 J9 `state_extraction`

| 항목 | 정의 |
|---|---|
| payload | `{ episodeId, episodeNumber, summaryId, prevAsOf: n−1 }` |
| 처리 | `merging`: `applyStateDelta(prev, delta, ctx)` 결정적 병합(04 FR-253). `dictionaryEntryId = null`이고 기존 인물 이름과 편집 거리 ≤ 2 또는 별칭 부분 일치 후보가 있는 인물이 1명 이상일 때만 `state_extraction` LLM 호출 1회(후보 전원을 한 호출로 판정) → `saving` |
| 출력 | `story_states`(as_of = n) 1행 + `entity.updated(story_state)` |
| 모델 | `LLM_MODEL_LIGHT`(호출할 때만) |
| 호출 재시도 | 일시 오류 3회, 출력 검증 실패 2회 재요청. 동일인 판정 호출이 최종 실패하면 판정 없이 새 인물(`role = other`)로 병합하고 `warn` 로그(작업은 성공) |
| 작업 재시도 | 3회(지수 백오프 10초·20초). 결정적 병합이라 재실행해도 결과가 같다 |
| 비재시도 실패 | `STORY_STATE_TOO_LARGE`(직렬화 > 1MB, D-106), `as_of`가 n−1 다음이 아님(코드 `TARGET_STATE_CHANGED`) |
| 실패 시 상태 | n화 `locked` 유지, n+1화 차단, 재실행 API로 J9만 재등록 |

### 1.11 J10 `text_index`, J11 `embedding_index`

| 항목 | J10 `text_index` | J11 `embedding_index` |
|---|---|---|
| payload | `{ sourceType: 'document'\|'episode', sourceId(documentId\|episodeId), versionId }` | 같음 |
| 처리 | 정규화(06 FR-440, D-84) → 20자 shingle xxHash64 → `text_index_sources`·`text_shingles` 교체 | 청크 분할(07 5.7·5.12, 최대 600자) → `EmbeddingProvider.embed(chunks, 'passage')` 32개 단위 배치 → `document_chunks`/`episode_chunks` 교체 |
| 출력 | 그 소스의 이전 버전 색인 DELETE + 새 버전 INSERT(5,000행 단위 다중 INSERT), 한 트랜잭션 | 같은 방식. 청크 행은 384차원 벡터가 있어 1,000행 단위 다중 INSERT(D-730) |
| 모델 | 없음 | 임베딩 어댑터(`EMBEDDING_PROVIDER`, 기본 로컬 e5-small) |
| 재시도 | 작업 재시도 3회(지수 백오프 10초·20초), 임베딩 배치 호출 재시도 2회 | 같음 |
| 대체된 버전 | 시작 시와 저장 트랜잭션에서 `versionId`가 문서의 현재 `approved_version_id`가 아니면 저장 없이 `succeeded`(`result.skipped = 'superseded'`). 회차는 확정본이라 대체되지 않음 | 같음 |
| 실패 시 상태 | 상태 변화 없음. 색인이 빠진 소스는 J5 텍스트 유사도·맥락 pgvector 발췌에서 빠진다. reconciler가 매일 03:00(서버 로컬)에 "승인본·확정본인데 색인이 없는 버전"을 찾아 다시 등록한다 | 같음 |

### 1.12 J12 `review_log_export`

| 항목 | 정의 |
|---|---|
| payload | `{ exportId, format: 'json'\|'csv', filters, includeContent }` |
| 처리 | `verifying_chain`(06 FR-471-4) → `collecting`(REPEATABLE READ 스냅샷 1개로 조회) → `writing`(임시 파일 `{EXPORT_DIR}/.tmp/{exportId}` → 완료 후 rename) → `saving` |
| 출력 | `{EXPORT_DIR}/{projectId}/{fileName}`(권한 0600), `review_log_exports` `ready`·`sha256`·`bytes`·`expires_at = completed_at + 24h` |
| 재시도 | 작업 재시도 1회(없음). 실패 시 임시 파일 삭제 |
| 실패 코드 | `EXPORT_TOO_LARGE`(> 200MB, D-88), `JOB_TIMEOUT`, `JOB_CANCELED` |
| 실패 시 상태 | `review_log_exports.status = failed`, 다운로드 410 |
| 만료 파일 정리 | reconciler가 10분마다 `expires_at < now() AND file_deleted_at IS NULL` 파일을 지우고 `file_deleted_at` 기록 |

### 1.13 작업 payload 스키마 위치
- `src/server/jobs/payloads.ts`에 위 payload를 `z.discriminatedUnion('type', …)`로 정의한다. 등록(`enqueue`)과 워커 시작 시 모두 이 스키마로 검증한다. 워커 시작 검증 실패는 프로그래머 오류라 비재시도 실패(`error.code = OUTPUT_SCHEMA_INVALID`가 아니라 `INTERNAL`, 로그 `error`)로 끝내고 복구 전이를 실행한다.
- payload에는 원문 텍스트를 넣지 않는다(ID와 고정값만). 원문은 워커가 DB에서 읽는다. payload 직렬화 크기 상한 16KB(`instruction` 4,000자 포함).

---

## 2. 큐 구성

### 2.1 큐와 동시성

| 큐 | 작업 | 동시성 기본값(환경 변수) | BullMQ 워커 설정 |
|---|---|---|---|
| `generation` | J1~J4 | 2(`WORKER_CONCURRENCY_GENERATION`) | `lockDuration 60000`, `stalledInterval 30000`, `maxStalledCount 1` |
| `check` | J5~J7 | 4(`WORKER_CONCURRENCY_CHECK`) | 같음 |
| `maintenance` | J8~J12 | 2(`WORKER_CONCURRENCY_MAINTENANCE`) | 같음 |

- 워커 프로세스 1개가 큐마다 `Worker` 인스턴스 1개를 만든다(01 2.1). 핸들러 매핑은 `src/server/jobs/registry.ts`.
- `check` 큐 동시성 4는 "회차 J5 + J6 짝 1쌍 + 문서 검사 2건"을 동시에 돌리는 크기다. J5 안의 LLM 3묶음 병렬과 웹 검색 동시 4개는 큐 동시성과 별개로 작업 안에서 제한한다.
- 완료 작업 보존: `removeOnComplete: { age: 86400, count: 1000 }`, `removeOnFail: { age: 604800 }`. 영구 기록은 `jobs` 테이블이다(07 5.24).

### 2.2 우선순위
BullMQ `priority`(작을수록 먼저). 사용자가 화면 앞에서 기다리는 작업과 다음 회차를 막는 작업을 앞에 둔다.

| 큐 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| `generation` | J3 본문 생성 | J2 비트 생성 | J1 문서 생성, J4 조정안 | — | — |
| `check` | J5(회차), J6 | J5(문서) | — | — | J7 프로젝트 입력 필터 |
| `maintenance` | J8 요약, J9 상태 기록 | J10 shingle 색인 | J11 임베딩 | J12 내보내기 | — |

같은 우선순위 안에서는 등록 순서(FIFO)다.

### 2.3 등록 함수
```ts
// src/server/jobs/queue.ts (도메인이 import 가능한 유일한 jobs 파일, 01 3.3). 구현은 job-rows.ts·queue-config.ts·service.ts에 두고 여기서 다시 내보낸다(D-692).
export async function createJobRow(tx: Tx, input: {
  ownerId: string; projectId: string; type: JobType; target: { type: JobTargetType; id: string };
  payload: JobPayload; parentJobId?: string; now: Date;   // now는 앱 Clock 값(D-180)
}): Promise<DispatchRef>;   // { jobId, type, targetType }. 트랜잭션 안: jobs INSERT(status=queued). 부분 유일 인덱스 위반 → ConflictError(JOB_ALREADY_RUNNING)

export async function dispatchJobs(refs: DispatchRef[], deps?: { queue?: QueuePort; logger?: Logger }): Promise<void>;
// 커밋 후: queue(QUEUE_OF[type]).add(type, { jobId }, { jobId, priority: priorityOf(type, targetType), attempts: ATTEMPTS_OF[type],
//   backoff: { type: 'exponential', delay: 10000 }, removeOnComplete, removeOnFail }). 실패해도 throw하지 않고 warn 로그 `job.dispatch_failed`(reconciler가 재등록)
```
- BullMQ 데이터에는 `{ jobId }`만 넣고 payload는 `jobs.payload`에서 읽는다(DB가 진실 원천).

---

## 3. 작업 체인과 합류

### 3.1 체인 표

| 흐름 | 단계(→ = 앞 단계 결과 저장 트랜잭션에서 다음 `jobs` 행 생성, 커밋 후 dispatch / ⇢ = 사람 행위 뒤) |
|---|---|
| 프로젝트 입력 | 생성·입력 설정 변경 → J7 |
| 기획 문서 | TD-01 → J1 → (TD-02) J5(문서) ⇢ 승인 TD-11 → J10 + J11(승인 내용 해시가 바뀐 경우만, 07 5.7) |
| 회차 비트 | TE-01 → J2 ⇢ 비트 승인 TE-06 |
| 회차 본문 | TE-07/TE-08 → J3[입력 필터 → 생성 → 분량 검사 → 재조정 0~2회] → (TE-09) **J6 ∥ J5(회차)** → 합류(3.3) → TE-11/12/13 ⇢ 확정 TE-17 → J8 + J10 + J11 → (J8 성공) J9 |
| 재검사 | TE-15 → J6 ∥ J5 → 합류 |
| 회차 조정 | TP-00 → J4 → (TP-01) `proposed` ⇢ TP-03 승인 → ④ stale ⇢ ④ 재구성 TD-01 → J1(planRevision payload) → J5 ⇢ ④ 승인 ⇢ ⑤ 재구성 J1 → J5 ⇢ ⑤ 승인 |
| 검토 기록 | 내보내기 요청 → J12 |

- 요청에 쓰인 "본문 생성 → 분량 검사 → 일관성 → 저작권" 체인은 위 "회차 본문" 행이다. 분량 검사는 J3 안에서 결정적으로 끝나고(04 FR-230), 일관성·저작권은 병렬이다(04 FR-230 "병렬로 실행").
- 다음 작업 행은 반드시 앞 작업의 결과 저장 트랜잭션 안에서 만든다. 그래야 결과 저장과 후속 작업 등록이 원자적이고, 커밋 후 dispatch가 실패해도 reconciler가 살린다(01 2.3-2).

### 3.2 다음 회차로 넘어가는 조건
n화 TE-17 커밋 → J8(우선순위 1) → J9 → `story_states(as_of = n)` 생성 → n+1화 `G-STATE-READY` 통과. J10·J11은 n+1화 진행을 막지 않는다(우선순위 2·3).

### 3.3 회차 자동 검사 합류(J5 ∥ J6)
1. TE-09/TE-15 트랜잭션에서 J5·J6 행을 함께 만들고 서로의 ID를 `payload.pairJobId`에 넣는다.
2. 각 작업은 자기 결과 저장 트랜잭션에서 ① `projects` 행 `FOR UPDATE` ② 자기 `jobs` 행을 `succeeded`(또는 `failed`/`canceled`)로 갱신 ③ 결과 행 INSERT(J5 성공: 보고서, J6 성공: 일관성 결과) ④ 짝 작업 행을 다시 읽는다.
3. 짝이 아직 `queued`/`running`이면 커밋만 하고 끝낸다(회차는 `checking` 유지).
4. 짝이 끝나 있으면 같은 트랜잭션에서 두 결과로 전이를 결정한다: 둘 다 성공 + 보고서 `pass`/`warn` → TE-11 / 둘 다 성공 + `block` → TE-12 / 하나라도 실패·취소 → TE-13. 대상 버전 ≠ 현재 버전이면 결과만 저장하고 전이하지 않는다(02 TE-11 가드).
5. `projects` 행 잠금 때문에 두 작업의 4번 판단이 동시에 일어나지 않는다. 마지막에 끝난 작업이 항상 전이를 실행한다.
6. 한 작업이 실패해도 짝을 취소하지 않는다(완료된 보고서를 저장하기 위해, 04 AC-230-3). 사용자 취소만 짝을 함께 취소한다(08 J-03).

### 3.4 텍스트 유사도 단계의 색인 대기
J5의 `text_similarity` 단계는 시작 전에 같은 소유자의 활성 J10(`queued`/`running`)이 있으면 2초 간격으로 최대 120초 기다린다. 120초 뒤에도 남아 있으면 그대로 계산하고, 대기 중이던 소스 버전 ID를 `jobs.result.corpusPendingSourceIds`에 남기며 `warn` 로그를 쓴다(D-129). n화 확정 직후 n+1화 검사에서 n화 원문 비교가 빠지는 일을 막기 위함이다.

---

## 4. 동시 실행 금지 조합과 방지 방법(프로젝트 단위 직렬화)

### 4.1 공통 직렬화 장치
1. **트랜잭션 직렬화**: 모든 전이·결과 저장 트랜잭션은 `projects` 행 `FOR UPDATE`로 시작한다(D-45). 웹의 요청 처리와 워커의 결과 저장이 같은 잠금을 쓰므로, 한 프로젝트의 상태 변경은 한 번에 하나씩만 커밋된다. 트랜잭션 안에서는 외부 호출을 하지 않으므로(01 3.4) 잠금 보유 시간은 DB 작업 시간(목표 ≤ 200ms)뿐이다.
2. **대상 단위 활성 작업 1개**: `G-NOJOB` 조회 + 부분 유일 인덱스 `jobs_active_target_uq`(07 5.24)로 이중 보장한다.
3. **큐 단위 그룹 직렬화는 쓰지 않는다**: 단일 사용자(A-1)이고 아래 4.2의 가드로 충돌 조합이 모두 막히므로, BullMQ 그룹(프로젝트별 동시성 1)은 두지 않는다. 같은 프로젝트의 서로 다른 문서 생성(예: ④와 ⑥)은 동시에 돌 수 있다.

### 4.2 금지 조합 표

| # | 동시에 실행되면 안 되는 조합 | 이유 | 방지 방법(어디서) |
|---|---|---|---|
| C1 | 같은 문서의 J1 + J1, J1 + J5 | 결과 버전·상태가 서로 덮어씀 | `G-NOJOB`(TD-01·05·06·07) + `jobs_active_target_uq`(문서 대상 `document_generation`·`copyright_check`) |
| C2 | 같은 회차의 J2·J3·J5 중 2개 | 같음 | `G-NOJOB` + `jobs_active_target_uq`(회차 대상 `beat_generation`·`episode_generation`·`copyright_check`) |
| C3 | 같은 회차의 J6 + J6 | 결과 중복 | J6은 J5와 같은 트랜잭션에서만 생성되고 J5가 C2로 1개뿐이므로 J6도 1개 |
| C4 | 회차 J3·J5·J6(`generating`/`checking`) + 문서 승인 TD-11 / 회차 조정 승인 TP-03 | 생성 중 근거 문서·총 회차가 바뀜 | `G-NO-EPISODE-JOB`(409 `EPISODE_JOB_RUNNING`, 02 1.4). J3 payload의 근거 맵은 작업 중 바뀌지 않는다 |
| C5 | 서로 다른 회차의 J2·J3 | 순차 집필 위반 | `G-ORDER` + `G-STATE-READY`(TE-01·TE-07). n+1화는 n화 확정·상태 기록 후에만 시작하므로 진행 중 회차는 프로젝트에 최대 1개 |
| C6 | n화 J8·J9 + n+1화 J2·J3 | 상태 기록 없이 생성 | `G-STATE-READY`(422 `STORY_STATE_NOT_READY`) |
| C7 | 같은 프로젝트의 J9 두 개 | 스냅샷 순서 꼬임 | J9는 J8 성공 시에만 생기고 n+1화 확정은 n화 상태 기록 뒤라 순차. 방어로 `story_states (project_id, as_of_episode)` 유일 제약 + 시작 시 `max(as_of) = n−1` 확인(아니면 비재시도 실패) |
| C8 | 같은 프로젝트의 J4 두 개 | 조정 동시 진행 | TP-00 ④(409 `PLAN_REVISION_IN_PROGRESS`, `generating`·`proposed` 조회를 `projects` 잠금 안에서) |
| C9 | 같은 소스(문서)의 J10 두 개, J11 두 개(서로 다른 승인 버전) | 이전 버전 색인이 나중에 저장돼 코퍼스가 옛 승인본이 됨 | 저장 트랜잭션에서 `pg_advisory_xact_lock(hashtextextended('index:' \|\| sourceId, 0))` 후 `versionId = 현재 approved_version_id` 확인, 아니면 `skipped = superseded`(1.11) |
| C10 | 같은 프로젝트 보고서 INSERT 두 개(J5·J7 동시 완료) | `prev_report_hash` 체인 분기(D-87) | 보고서 INSERT는 결과 저장 트랜잭션 안에서 `projects` 행 잠금 뒤 "프로젝트 최신 보고서 해시"를 읽어 체인을 잇는다 |
| C11 | 활성 작업 + 프로젝트 보관 | 보관 프로젝트에서 결과 저장 | 보관 요청 409 `PROJECT_HAS_ACTIVE_JOBS`(D-51) |
| C12 | 진행 중 작업 + 작업 취소 확정 경합 | 성공 저장과 취소가 동시에 커밋 | J-03 취소 트랜잭션도 `projects` 행을 잠근다. 워커 결과 저장 트랜잭션은 잠금 뒤 `cancel_requested_at IS NULL AND status = 'running'`을 다시 확인한다(5.5) |

### 4.3 허용하는 동시 실행(막지 않음)과 그 처리

| 조합 | 처리 |
|---|---|
| 하위 문서 J1 실행 중 상위 문서 승인 | J1 결과 저장 시 근거 불일치 → TD-03(`draft`, `basis_outdated`) |
| J2 실행 중 문서 승인 | 결과는 `beats_draft`로 저장, `warning = basis_outdated`(D-130). 비트 승인 때 사람이 확인 |
| J4 실행 중 ④⑤ 변경 | 승인 시 TP-03 ④(422 `PLAN_REVISION_OUTDATED`) |
| 문서 J5 여러 개(서로 다른 문서) | 허용(C10만 직렬화) |
| J12 실행 중 새 보고서 저장 | J12는 시작 시점 스냅샷으로 읽는다(새 보고서는 다음 내보내기에 포함) |

---

## 5. 재시도·타임아웃·취소·멱등성·실패 복구

### 5.1 호출 재시도(작업 안)

| 오류 분류 | 판정 기준 | 재시도 | 대기 |
|---|---|---|---|
| 일시 오류(`RetryableExternalError`, 01 6.1) | HTTP 408·429·500·502·503·504·529, 연결 오류, 호출 타임아웃, 스트림 무응답 60초 | LLM·count_tokens 3회(총 4번), 웹 검색 2회, 임베딩 배치 2회 | 2초 → 8초 → 30초(±20% 지터). `retry-after` 헤더가 있으면 max(헤더, 위 값), 상한 120초 |
| 출력 검증 실패 | 응답이 `stop_reason = max_tokens`, JSON 파싱 실패, zod 실패, 작업별 도메인 검증 실패(1장 각 표) | 같은 호출을 2회 재요청(총 3번, 06 FR-402와 같은 횟수) | 없음. 재요청에는 위반 내용 요약(최대 5건, 1,000자)을 마지막 user 메시지 뒤에 덧붙인다(캐시 접두는 유지, 9장) |
| 거절 | `stop_reason = refusal`(서버 측 대체 모델까지 거절, 8.3) | 재시도 없음 | — → `LLM_REFUSED` |
| 비재시도 오류(`NonRetryableExternalError`) | HTTP 400·401·403·404·413, 웹 검색 결과 블록 오류 `invalid_input`·`max_uses_exceeded` | 재시도 없음 | — → `LLM_UNAVAILABLE`(J5·J6은 `CHECK_INCOMPLETE`) |

- 대기 합계가 작업 마감(5.3)까지 남은 시간을 넘으면 더 기다리지 않고 최종 실패로 끝낸다.
- Anthropic SDK 자체 재시도는 끈다(`maxRetries: 0`). 재시도 횟수·기록을 한 곳(`src/server/llm/retry.ts`)에서 관리하기 위함이다(D-119).

### 5.2 작업 재시도(BullMQ)
- LLM을 쓰는 작업(J1~J8)은 `attempts: 1`: 작업 전체 재실행은 이미 끝난 LLM 호출 비용을 다시 쓰므로 하지 않는다. 일시 오류는 5.1에서 흡수한다.
- 결정적 작업(J9·J10·J11)은 `attempts: 3`, `backoff: exponential 10초`(10초·20초). J12는 `attempts: 1`.
- 워커 비정상 종료로 잠금이 풀린 작업(stalled)은 `maxStalledCount: 1`이라 1번 다시 실행된다. 다시 실행된 핸들러는 5.4 시작 규칙으로 중복 저장을 막는다. 두 번째 stall은 BullMQ `failed` → 핸들러 `failed` 이벤트 훅이 `JOB_TIMEOUT`으로 최종 실패 처리한다.
- `jobs.attempts_made`는 핸들러 시작마다 +1한다(BullMQ 시도 횟수 미러, 07 5.24).

### 5.3 타임아웃

| 구분 | 값 | 적용 방법 |
|---|---|---|
| LLM 생성 호출(`generation` 큐 작업의 생성·재조정) | 300초 | 호출별 `AbortSignal.timeout`(01 6.1-3) |
| LLM 심사·요약·입력 필터·동일인 판정 호출 | 120초 | 같음 |
| 스트림 무응답 | 60초 동안 스트림 이벤트 0개 | 호출 중단 → 일시 오류 |
| 웹 검색 호출 | 60초 | 같음 |
| 임베딩 배치 | 30초 | 같음 |
| count_tokens 호출 | 30초 | 같음 |
| 작업 마감 | 1.1 표의 작업 타임아웃 | 핸들러 시작 시 `deadline = now + timeout`. 모든 호출 신호는 `AbortSignal.any([호출 타임아웃, 마감, 취소])` |
| ⑤ 생성 작업 마감 | min(3,600, 300 × 분할 호출 수 + 300)초 | 분할 호출 수는 7.2.3 |
| 문서 J5 마감 | min(1,800, 600 + 120 × (분할 묶음 수 − 1))초 | ⑤ 175,000자면 5묶음 → 1,080초 |

- **reconciler 타임아웃 처리**(60초 주기): `status = 'running' AND started_at < now() − (타임아웃 + 120초)`인 행을 찾아 `projects` 잠금 트랜잭션에서 `failed`(`JOB_TIMEOUT`)로 바꾸고 02 8장 복구 전이를 실행한 뒤, BullMQ job이 남아 있으면 제거한다. 120초 유예는 마감 직후 정상 실패 처리가 먼저 끝나게 하기 위함이다.

### 5.4 멱등성(중복 실행·중복 저장 방지)
1. **등록**: `jobs` 행은 도메인 트랜잭션 안에서 만들고 커밋 후 `jobId = jobs.id`로 dispatch한다. 같은 `jobId` 재등록은 BullMQ가 무시하므로 reconciler 재등록이 안전하다(01 2.3-2). API 재요청은 `G-NOJOB`(409)과 `Idempotency-Key`(D-108)가 막는다.
2. **시작**: 핸들러는 `UPDATE jobs SET status='running', started_at=coalesce(started_at, now()), attempts_made=attempts_made+1 WHERE id=$1 AND status IN ('queued','running') RETURNING *`. 0행이면(이미 종료) 아무것도 하지 않고 끝낸다. `cancel_requested_at`이 있으면 바로 취소 처리(5.5).
3. **저장**: 결과 저장 트랜잭션은 ① `projects` `FOR UPDATE` ② `SELECT … FROM jobs WHERE id = $1 FOR UPDATE` → `status = 'running' AND cancel_requested_at IS NULL`이 아니면 롤백하고 결과 폐기 ③ 대상 기대 상태 확인(5.6) ④ 결과 INSERT·전이·후속 작업 행 생성 ⑤ `jobs.status = 'succeeded'`, `result`, `usage`, `finished_at` 순서로 한다. 따라서 stall 재실행·타임아웃 처리·취소와 겹쳐도 결과는 많아야 1번 저장된다.
4. **후속 작업**: 4번 단계에서 만든 행만 커밋 후 dispatch한다. 커밋은 됐는데 dispatch 전에 워커가 죽으면 reconciler가 60초 뒤 재등록한다.
5. **LLM 호출 자체는 멱등이 아니다**: 재실행되면 비용이 다시 든다. 그래서 작업 재시도를 LLM 작업에서 끈다(5.2).

### 5.5 취소
- 요청: J-03이 `projects` 잠금 트랜잭션에서 `cancel_requested_at = now()`. `queued`면 같은 트랜잭션에서 `canceled` + 복구 전이 + BullMQ job 제거 시도(08 J-03).
- `running` 작업의 확인 지점:
  1. 단계 경계마다(`preparing` → `input_filter` → … 전환 직전)
  2. 진행 보고 타이머(2초 주기)마다 `SELECT cancel_requested_at FROM jobs WHERE id = $1`. 값이 있으면 작업의 `AbortController.abort('canceled')` → 진행 중 스트림·검색·임베딩 호출 중단
  3. 결과 저장 트랜잭션의 5.4-3 ② 확인
- 확인되면 `projects` 잠금 트랜잭션에서 `jobs.status = 'canceled'`, `error = { code: 'JOB_CANCELED' }`, 02 8장 복구 전이, 커밋 후 `entity.updated` → `job.failed(status = canceled)`(08 5.3 발행 순서).
- 회차 짝 작업(J5·J6): J-03이 두 행에 모두 `cancel_requested_at`을 넣는다. 합류 규칙(3.3)에 따라 마지막에 끝난 쪽이 TE-13을 실행한다.
- 취소 불가(J9·J10·J11): J-03이 409 `JOB_NOT_CANCELABLE`로 거절하므로 확인 지점이 없다.

### 5.6 결과 저장 시 대상 기대 상태(01 5.3·02 8장)

| 작업 | 기대 상태(다르면 `canceled` + `TARGET_STATE_CHANGED`, 결과 폐기) |
|---|---|
| J1 | 문서 행 존재, 프로젝트 미보관 |
| J2 | 회차 상태 ∈ {`pending`, `beats_draft`, `beats_approved`}, `discarded` 아님 |
| J3 | 회차 상태 = `generating` |
| J4 | `plan_revisions.status = generating` |
| J5(문서) | 문서 상태 = `copyright_check`. 대상 버전 ≠ `current_version_id`면 보고서는 저장하고 전이만 생략(TD-08 가드) |
| J5·J6(회차) | 회차 상태 = `checking`. 대상 버전 ≠ 현재 버전이면 결과 저장, 전이 생략 |
| J8·J9 | 회차 상태 = `locked` |
| J10·J11 | 1.11 대체 버전 규칙 |

### 5.7 실패 시 상태 복구(02 8장 연계)
핸들러 공통 래퍼 `runJob()`이 최종 실패를 잡아 아래 도메인 함수 1개를 `projects` 잠금 트랜잭션에서 호출한다.

| 작업 | 복구 함수(도메인 공개 API) | 복구 전이 | SSE(커밋 후, 순서대로) |
|---|---|---|---|
| J1 | `document.onGenerationFailed` | TD-04(상태 그대로) | `job.failed(recovered = 현재 상태)` |
| J2 | `episode.onBeatsFailed` | TE-03 | 같음 |
| J3 | `episode.onBodyFailed` | TE-10(`pre_job_status`) | `entity.updated(episode)` → `job.failed` |
| J4 | `planRevision.onGenerationFailed` | TP-02(`failed`) | `entity.updated(plan_revision)` → `job.failed` |
| J5(문서) | `document.onCheckFailed` | TD-10(`check_entry`) | `entity.updated(document)` → `job.failed` |
| J5·J6(회차) | `episode.onAutoCheckJobFinished`(3.3 합류) | 짝 종료 시 TE-13(`editing`) | 전이 시 `entity.updated(episode)` → `job.failed` |
| J7 | `copyright.onInputFilterFailed` | 없음 | `job.failed` |
| J8·J9 | `storyState.onUpdateFailed` | 없음(`locked` 유지) | `entity.updated(episode n+1)`(배너용) → `job.failed` |
| J10·J11 | 없음 | 없음 | `job.failed`(화면 표시 없음, 로그 `warn`) |
| J12 | `copyright.onExportFailed` | `review_log_exports.status = failed` | `entity.updated(review_log_export)` → `job.failed` |

- 재시도 중(5.1·5.2)에는 상태를 바꾸지 않는다(02 8장).
- 모든 최종 실패는 `jobs.error = { code, message, item?, cause? }`와 그때까지의 `usage`를 저장한다(실패한 작업의 비용도 집계, 11장).

### 5.8 작업 오류 코드와 재시도 여부(08 6.3 확정)

| 코드 | 발생 | 호출 재시도 | 작업 재시도 | 사용자 문구(08 6.2 기본값 보완) |
|---|---|---|---|---|
| `CONTEXT_TOO_LARGE` | J1·J2·J3·J4 맥락 측정 | 없음 | 없음 | "생성 맥락이 너무 큽니다. 비트 수나 등장인물을 줄여 다시 시도하세요." |
| `OUTPUT_SCHEMA_INVALID` | 생성 작업·J8 | 2회 재요청 후 | 없음 | "AI 응답 형식이 올바르지 않아 저장하지 못했습니다. 다시 시도하세요." |
| `LOCKED_RANGE_MODIFIED` | J1 ④ 재구성 | 2회 재요청 후 | 없음 | 05 FR-341 문구 |
| `CHECK_INCOMPLETE` | J5·J6 | 원인 호출의 재시도 후 | 없음 | "검사를 끝내지 못했습니다({item}). 다시 검사하세요." |
| `STORY_STATE_TOO_LARGE` | J9 | 없음 | 없음(비재시도) | "상태 기록이 너무 커졌습니다. 관리자 확인이 필요합니다." |
| `EXPORT_TOO_LARGE` | J12 | 없음 | 없음 | "기간 필터로 나눠 내보내세요." |
| `LLM_UNAVAILABLE` | LLM 작업 | 3회 후(비재시도 오류는 즉시) | 없음 | "AI 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요." |
| `LLM_REFUSED` | LLM 작업 | 없음 | 없음 | "AI가 이 요청을 처리하지 않았습니다. 지시를 바꿔 다시 시도하세요." |
| `JOB_TIMEOUT` | 전부 | — | 없음 | "작업 시간이 초과되었습니다. 다시 시도하세요." |
| `JOB_CANCELED` | 전부(취소 가능 작업) | — | — | "작업을 취소했습니다." |
| `TARGET_STATE_CHANGED` | 전부 | — | 없음 | "작업 중 대상이 바뀌어 결과를 저장하지 않았습니다." |
| `INTERNAL` | 전부(payload 검증 실패 등 프로그래머 오류) | 없음 | 없음 | "알 수 없는 오류가 발생했습니다." |

`INTERNAL`은 이 문서가 추가한 작업 오류 코드다(08 6.3 표에 추가 인계, D-133).

### 5.9 reconciler 일정과 워커 하트비트(12-nfr 11장 인계)
reconciler(`src/server/jobs/reconciler.ts`)는 워커 프로세스 안에서 아래 일정을 돈다. 알림은 12-nfr 8.3 채널(`ALERT_WEBHOOK_URL`, 같은 조건 키 재알림 30분)을 쓴다.

| 일정 | 주기 | 하는 일 | 로그·알림 | 출처 |
|---|---|---|---|---|
| 미등록 작업 재등록 | 60초(`WORKER_RECONCILE_INTERVAL_MS`) | `queued`이고 60초 넘게 지난 행을 같은 `jobId`로 다시 `add` | `warn` `reconciler.redispatch` | 01 2.3-2, 5.4 |
| 타임아웃 처리 | 60초 | 5.3 reconciler 타임아웃 처리 | `warn` `reconciler.timeout` + 웹훅(1건) | 5.3, 12-nfr 8.3 |
| 큐 대기 정체 감지 | 60초 | `queued` 작업 중 `created_at`이 5분 넘게 지난 행 ≥ 1이면 알림 | 웹훅 | 12-nfr 8.3 |
| 월 예산 계산 | 5분 | 이번 달(KST 1일 00:00부터) `jobs.usage` 추정 비용 합계를 `LLM_MONTHLY_BUDGET_USD`와 비교해 80%·100% 첫 도달 시 각 1회 알림. `0`이면 끔. 작업 등록은 막지 않는다(D-168) | `warn` `budget.threshold` + 웹훅·배너 | 12-nfr 3.6 |
| 만료 내보내기 파일 정리 | 10분 | 1.12 만료 파일 정리 | — | 1.12 |
| 디스크 확인 | 1시간 | DB 볼륨 또는 `EXPORT_DIR` 사용률 ≥ 80%이면 알림(백업 스크립트의 매일 확인과 별개) | 웹훅 | 12-nfr 8.3 |
| 누락 색인 재등록 | 매일 03:00(서버 로컬) | 1.11 실패 시 상태의 재등록 | — | 1.11 |
| 무결성 일일 검증 | 매일 03:30 KST | 직전 24시간 안에 보고서가 추가된 프로젝트와, 7일에 한 번 전체 프로젝트를 C-06과 같은 함수로 검증. DB에 쓰지 않는다 | `info` `integrity.chain_verified` / `error` `integrity.chain_mismatch` + 웹훅·검토 기록 화면 배너 | 12-nfr 6.2(D-173) |

- **워커 하트비트**(12-nfr 8.2): 워커가 15초마다 `SET nowrite:worker:heartbeat {"at":…, "version":…, "queues":{"generation":{"active":n,"waiting":n}, …}} EX 45`. 누락(45초) 감지·배너는 웹의 `/api/health`가 맡는다(`worker.heartbeat_missing`, 08 A-04).
- **작업 비용 경보**(12-nfr 3.4): 작업 결과 저장 시(성공·실패 모두) 11.2의 `costEstimateUsd > COST_ALERT_JOB_USD`(기본 10)이면 `error` 로그 `cost.job_exceeded { jobId, jobType, costEstimateUsd }` + 웹훅. 결과는 그대로 저장한다(차단 아님).

---

## 6. 진행 상황 보고 → SSE 전달 경로

### 6.1 경로
```
핸들러 → ProgressReporter.report(stage, { percent, done, total, outputChars, item })
        → (스로틀 통과 시) ① UPDATE jobs SET progress = $json, updated_at = now() WHERE id = $1   (트랜잭션·프로젝트 잠금 없음)
                          ② XADD nowrite:events:{projectId} MAXLEN ~ 1000 * event job.progress data {...}
웹 SSE 핸들러(XREAD BLOCK 15000) → 브라우저 EventSource → TanStack Query 캐시의 progress만 갱신(08 5.6)
```
- 스로틀: 직전 발행 후 2초 이상 지났거나, `percent`가 10%p 이상 변했거나, `stage`가 바뀌었을 때만 발행(01 5.3, 08 5.3). 마지막 `saving` 진입은 항상 발행.
- `job.started`는 5.4-2 시작 UPDATE 커밋 후, `job.succeeded`/`job.failed`는 결과·복구 트랜잭션 커밋 후 `entity.updated` 다음에 발행한다(08 5.3).
- 이벤트 발행 실패(Redis 오류)는 작업을 실패시키지 않는다. `warn` 로그 후 계속(08 5.3, DB가 진실 원천).

### 6.2 단계별 `percent` 계산(08 5.4 단계 코드 사용, 단계 추가 없음)

| 작업 | 계산 |
|---|---|
| J1·J2·J4 | `preparing` 0 → `input_filter` 5 → `generating` 10 + 75 × min(1, outputChars / 예상 글자 수) → `validating` 90 → `saving` 95. 예상 글자 수: J1은 같은 문서 최근 승인본 글자 수(없으면 문서 종류별 기본값 ① 6,000 ② 20,000 ③ 20,000 ④ 15,000 ⑤ 350 × 총 회차 ⑥ 8,000), J2는 3,000, J4는 8,000. ⑤ 분할 생성은 `done`/`total` = 완료 분할 수/전체 분할 수 |
| J3 | `preparing` 0 → `input_filter` 5 → `generating` 10 + 65 × min(1, outputChars / ⌊(min+max)/2⌋) → `length_adjusting` 75 + 10 × 완료 시도 수 → `saving` 95 |
| J5 | `checking` = 100 × done / total(적용 항목 수, 1~6), `item`에 현재 항목(08 JobProgress 필드 그대로). 병렬 항목이 여러 개면 가장 최근에 시작한 항목을 `item`에 넣는다 |
| J6·J7·J8·J9 | 단계 진입 시 고정값(`preparing` 0, `checking`/`summarizing`/`merging` 30, `saving` 90) |
| J10·J11 | `indexing` = 100 × 처리 청크(또는 shingle 배치) 수 / 전체 |
| J12 | `verifying_chain` 0 → `collecting` 20 → `writing` 40 + 50 × 기록 행 비율 → `saving` 95 |

- `outputChars`는 스트리밍 텍스트 델타의 `countChars()`(D-15) 누적값이다. 구조화 출력(JSON) 작업은 JSON 문자열 길이를 그대로 쓴다.

---

## 7. 맥락 조립기

### 7.1 공통 규칙
1. **위치**: `src/server/jobs/context/*.ts`. 조립기는 DB에서 읽고 `PromptParts { systemA, systemB?, messages, manifest }`를 돌려준다. LLM 모듈은 도메인을 모르므로(01 3.3 규칙 7) 프롬프트 템플릿 렌더링(Step 11)에 필요한 값은 모두 조립기가 인자로 넘긴다.
2. **승인본만 사용**: 문서 발췌는 payload 근거 맵의 `approved_version_id` 버전에서만 읽는다. 미승인 현재 버전은 넣지 않는다(04 FR-221, D-55). 예외: AI 수정(`revise`)의 "현재 버전 전문"과 J5·J6의 검사 대상 버전.
3. **필요 부분 추출 방법**: Markdown을 순수 함수 `parseSections(markdown)`(`src/lib/markdown-sections.ts`)로 H2/H3 트리(`{ level, title, start, end, text }`)로 만들고, 03 FR-111~116의 고정 H2 제목 문자열로 섹션을 고른다. 인물은 `## 주연`·`## 조연` 아래 H3 제목(인물명)으로, 회차 항목은 `### n화:` 접두로 고른다. 설정 사전 항목(03 FR-160)은 `normalizedName`(NFC·소문자·공백 제거)이 비트 `characters`·`summary`·`location`·⑤ n화 항목 텍스트의 정규화 문자열에 부분 문자열로 들어 있으면 선택한다.
4. **잘라 넣는 단위**: 문서 발췌는 H2/H3 단위로 넣고, 한 단위가 남은 한도를 넘으면 그 단위를 건너뛰고 다음 단위로 간다(문장 중간 절단 금지, 04 FR-221). 원문·요약은 회차 단위.
5. **결정적 출력**: 같은 입력이면 바이트까지 같은 문자열을 만든다(캐시 적중 조건, 9장). 정렬 기준을 명시한다: 문서는 ①→⑥ 순, 인물은 ③ 문서 등장 순, 사전 항목은 ② 표 행 순, 회차는 번호 오름차순, pgvector 청크는 유사도 내림차순 후 `chunk_index` 오름차순. 시각·요청 ID·난수는 넣지 않는다.
6. **블록 머리표**: 각 항목은 `### [항목명 · 출처@v버전번호]` 한 줄로 시작한다(예: `### [문체 가이드 · style_guide@v4]`). 이 머리표가 `context_manifest.ref`와 같은 문자열을 쓴다.
7. **토큰 측정**: 조립 직후 `LlmClient.countTokens()`(Anthropic `messages.count_tokens`, 실제 요청과 같은 `model`·`system`·`messages`)로 입력 토큰을 잰다. `fake` 클라이언트는 `countChars × 1.0`을 돌려준다.

### 7.2 문서 생성 맥락(J1, `document-context.ts`)

#### 7.2.1 항목

| 순서 | 항목 | 내용 | 한도 | 위치 |
|---|---|---|---|---|
| 1 | 고정 블록 A | 공통 저작권 고정 규칙(06 FR-413) + 공통 작가 역할 문구 | 4,000자 | `system[0]`, 캐시 |
| 2 | 문서 묶음 블록 B | 직접 의존 문서 승인본 **전문**(02 3.1 의존 순서 ①→⑥, D-55). ①은 의존 문서가 없으므로 블록 B 없음 | 문서당 200,000자 | `system[1]`, 캐시 |
| 3 | 작업 지시 | 이 문서 종류 생성 지침(Step 11) + 장르 템플릿의 해당 문서 지침(D-92) + 출력 형식(Markdown 본문 + `<<<NOTES>>>` 메모) | 8,000자 | `messages[0]` |
| 4 | 프로젝트 설정 | 장르 템플릿 라벨·키워드·금지 요소·기획 메모·총 회차·1회 분량 | 8,000자 | `messages[0]` |
| 5 | (revise) 현재 버전 전문 + 지시문 | D-55 | 200,000 + 4,000자 | `messages[0]` |
| 6 | (generate) 추가 지시 | `instruction` | 4,000자 | `messages[0]` |
| 7 | (재구성) 조정 근거 ④ 전문·선택 조정안·L·N·미회수 떡밥(05 FR-341), ⑤는 ④ 새 승인본·L−2~L화 항목·이전 남은 구간 항목·떡밥 상태(05 FR-342) | — | 120,000자 | `messages[0]` |
| 8 | (차단 회피) `avoidReportId` 보고서의 걸린 구간·근거 최대 20건(D-89) | — | 10,000자 | `messages[0]` 끝 |

- **입력 상한**: `DOCUMENT_CONTEXT_MAX_INPUT_TOKENS`(기본 400,000). 의존 문서 전문을 넣는 것이 D-55 규칙이라 축소 단계를 두지 않는다. 넘으면 비재시도 실패 `CONTEXT_TOO_LARGE`(문구 "앞 문서들이 너무 길어 생성할 수 없습니다. 앞 문서를 줄인 뒤 다시 시도하세요.", D-128). 최대 입력 예: ④ 생성 = ①②③ 각 200,000자 상한이면 600,000자로 상한을 넘지만, 운영 중 문서 길이 중앙값(① 6,000·② 20,000·③ 20,000자)이면 약 50,000 토큰이다.
- **출력 `max_tokens`**: 64,000(adaptive thinking 포함, 8.2). ⑤ 분할 호출은 32,000.

#### 7.2.2 ④ 재구성·⑤ 재구성
- payload `planRevision`이 있으면 7번 항목을 넣고 출력 검증에 05 FR-341 보존 검사(④) 또는 FR-342 병합(⑤)을 더한다.

#### 7.2.3 ⑤ 분할 생성 규칙(03 FR-115 인계)
1. 총 회차(재구성이면 남은 구간 회차 수)가 **40화 이하**면 1회 호출.
2. 넘으면 ④ 승인본 `## 아크 구분` 표의 아크 범위로 나누고, 40화를 넘는 아크는 다시 40화 이하 연속 구간으로 나눈다(예: 41~130화 아크 → 41~80, 81~120, 121~130).
3. 분할 호출은 **순차**로 실행한다. 두 번째 호출부터 직전 호출 결과의 마지막 3개 회차 항목(최대 1,050자)을 "연결용 앞 항목"으로 넣는다. 블록 A·B(④ 전문)는 모든 분할 호출에서 같아 캐시가 적중한다.
4. 각 분할 결과는 그 구간의 `### n화` 항목만 가져야 한다(범위 밖 번호·누락 번호 = 출력 검증 실패, 그 분할만 재요청).
5. 모든 분할이 끝나면 번호순으로 이어 붙여 `## 회차별 아웃라인` 섹션 1개로 만들고 버전 1개로 저장한다. 분할 하나라도 최종 실패하면 작업 전체 실패(TD-04, 부분 결과 폐기).
6. 경계는 ④ 아크 표의 **시작 회차**만 쓴다. 표가 없거나 빈틈·겹침·총 회차 밖 범위가 있어도 1~총 회차를 빠짐없이 한 번씩 덮는다. 입력 토큰은 분할마다 실제 요청으로 잰다(7.1-7). AI 수정 요청(revise)도 같은 분할로 나누고, 분할마다 현재 버전 중 그 범위 항목만 싣는다. 버전 `model`은 마지막 분할의 응답 모델, NOTES는 분할 순서대로 이어 앞 5줄을 쓴다(D-728).
- 예: 총 200화, 아크 4개(1~50, 51~100, 101~160, 161~200) → 분할 1~40, 41~50, 51~90, 91~100, 101~140, 141~160, 161~200 = 7회, 작업 마감 min(3,600, 300 × 7 + 300) = 2,400초.

### 7.3 비트 생성 맥락(J2, `episode-context.ts#buildBeatsContext`)
04 FR-211의 항목 1~8을 그대로 쓴다(합계 60,000자). 블록 A만 캐시하고(블록 B 없음), 항목은 모두 `messages[0]`에 넣는다. 항목별 한도 초과 시 FR-221 축소 순서 중 해당 항목(요약 줄이기 → `StoryState` 그 밖의 인물 제거)을 적용한다. 토큰 상한은 7.4와 같은 `EPISODE_CONTEXT_MAX_INPUT_TOKENS`, 초과 시 `CONTEXT_TOO_LARGE`. 출력 `max_tokens` 16,000.

### 7.4 본문 생성 맥락(J3, `episode-context.ts#buildBodyContext`) — 토큰 예산과 축약 우선순위

#### 7.4.1 항목과 예산
항목·선택 규칙·글자 한도는 04 FR-221 표 1~12를 그대로 쓴다. 이 문서는 각 항목의 **배치 위치·캐시·토큰 예산**을 정한다. 토큰 예산은 한국어 1자 ≈ 1토큰(측정 전 보수적 추정)으로 글자 한도를 환산하되 합계가 입력 상한 160,000 토큰이 되도록 배분한 값이다.

| # | 항목(04 FR-221) | 글자 한도 | 토큰 예산 | 배치 | 캐시 | 축소 대상 단계 |
|---|---|---|---|---|---|---|
| 1 | 시스템 고정 규칙(블록 A) | 3,000 | 3,000 | `system[0]` | 1시간 | 보존 |
| 3 | ⑥ 문체 가이드 발췌 | 12,000 | 10,000 | `system[1]`(블록 B) | 1시간 | 6단계(예시 문단 2→1) |
| 4 | ① 기획서 발췌 | 3,000 | 3,000 | `system[1]`(블록 B) | 1시간 | 보존 |
| — | 작업 지시(출력 형식 `<<<BEAT k>>>`, Step 11) | 5,000 | 5,000 | `messages[0]` 첫 블록 | 없음 | 보존 |
| 2 | 프로젝트 설정 | 2,000 | 2,000 | `messages[0]` | 없음 | 보존 |
| 5 | ② 세계관 발췌 | 12,000 | 10,000 | `messages[0]` | 없음 | 4단계(pgvector 청크 제거) |
| 6 | ③ 인물 발췌 | 15,000 | 13,000 | `messages[0]` | 없음 | 보존 |
| 7 | ④ 구성 발췌 | 8,000 | 7,000 | `messages[0]` | 없음 | 보존 |
| 8 | ⑤ 아웃라인 발췌 | 2,000 | 2,000 | `messages[0]` | 없음 | 보존 |
| 10 | 이전 회차 요약 | 60,000 | 30,000 | `messages[0]` | 없음 | 1단계·2단계 |
| 9 | 직전 회차 원문 | 60,000 | 50,000 | `messages[0]` | 없음 | 3단계(3화→2화) |
| 11 | 상태 기록 | 20,000 | 17,000 | `messages[0]` | 없음 | 5단계(그 밖의 인물 줄 제거) |
| 12 | 이번 회차 비트 + `instruction` | 10,000 | 8,000 | `messages[0]` 끝 | 없음 | 보존 |
| — | 합계 | 212,000 | **160,000** | | | |
| — | (비트 단위 재생성 추가) 구간 k−1·k+1 전문 + 나머지 비트 요약 | 30,000 | 예산 밖(축소로 흡수) | `messages[0]` 12번 앞 | 없음 | 보존 |
| — | 출력 `max_tokens` | — | 64,000(thinking 포함) | — | — | — |

- 글자 합계 212,000자 = 04 FR-221 합계 207,000자 + 작업 지시 5,000자(Step 11 프롬프트 본문). 작업 지시는 FR-221 표 밖의 고정 문구라 축소 대상이 아니다.
- **강제 규칙**: 항목별 글자 한도(04 FR-221)와 합계 입력 토큰 ≤ `EPISODE_CONTEXT_MAX_INPUT_TOKENS`(기본 160,000, D-64)다. 위 토큰 예산은 항목별 강제 한도가 아니라 축소 판단과 모니터링 기준이다(`context_manifest`에 항목별 추정 토큰을 기록). 실제 상한 판정은 count_tokens 측정값으로 한다.
- 160,000은 모델 컨텍스트 창(1M)보다 훨씬 작다. 상한을 두는 이유는 호출당 비용(입력 160,000 토큰 × Opus 5.5 $4/MTok ≈ $0.64)과 긴 맥락의 주의 분산을 제한하기 위함이다.
- 배치 순서 원칙: 캐시 블록(A·B) → 회차마다 거의 같은 발췌(②~⑤) → 회차마다 바뀌는 원문·요약·상태 → 이번 비트 순. 모델이 마지막에 읽는 위치에 이번 회차 지시가 오게 한다.

#### 7.4.2 측정·축소 절차
1. 1~12 항목을 글자 한도 안에서 조립(초과분은 7.1-4 단위로 제외)하고 각 항목의 `truncated`를 기록한다.
2. count_tokens로 측정한다. ≤ 상한이면 끝.
3. 넘으면 04 FR-221 축소 순서를 **위에서부터 하나씩** 적용하고 매번 다시 잰다.

| 우선순위(먼저 줄임) | 축소 내용 | 줄어드는 양(40화 생성 예) |
|---|---|---|
| 1 | 항목 10의 `headline` 구간을 오래된 회차부터 제거 | 1~6화 headline 약 480자 |
| 2 | 항목 10의 `summary` 30화 → 15화(나머지는 headline 전환 후 1단계 규칙 재적용) | 약 9,000자 |
| 3 | 항목 9 직전 원문 3화 → 2화 | 약 5,500자 |
| 4 | 항목 5의 pgvector 청크 제거 | 최대 3,000자 |
| 5 | 항목 11의 "그 밖의 인물" 줄 제거 | 인물 수 × 약 40자 |
| 6 | 항목 3 예시 문단 2개 → 1개 | 약 1,000자 |

4. 6단계 뒤에도 넘으면 비재시도 실패 `CONTEXT_TOO_LARGE`(04 FR-221, TE-10).
5. 결과 `context_manifest = { items[], reductions: [적용 단계 번호], inputTokens }`를 버전에 저장한다(04 FR-221 형식).
- 절대 줄이지 않는 항목: 1(저작권 규칙), 2(금지 요소), 4, 6, 7, 8, 12. 설정 충돌·금지 요소 위반을 막는 근거이기 때문이다.
- count_tokens 호출은 최대 7회(최초 1 + 축소 6)다.

#### 7.4.3 분량 재조정 맥락(`length_adjustment`)
블록 A + 블록 B(본문 생성과 바이트 동일, 캐시 적중) + `messages[0]` = 재조정 작업 지시 + 항목 2 + 항목 12 + 현재 결과 전문(≤ 30,000자, 마커 포함) + 현재 `char_count`·목표 글자 수 ⌊(min+max)/2⌋·방향 + 비트별 현재/목표 분량 차이 표(04 FR-232). 상한은 7.4와 같고 실제로는 약 60,000 토큰 이하다. `max_tokens` 64,000.

### 7.5 저작권 검사 맥락(J5)
- 호출별 입력: 대상 텍스트 묶음(≤ 40,000자) + 항목별 심사 지시(Step 11) + 장르 템플릿 관용 요소 목록(템플릿당 30개 이상, 06 FR-430) + (`plot_similarity`) pgvector 자체 생성물 후보 최대 5개(청크 600자 이하) + (`proper_noun` 분류) 후보 20개 묶음과 검색 결과 스냅샷.
- 블록 A_review(심사 공통 규칙 + 장르 관용 요소 목록)만 캐시(5분, 9장). 대상 텍스트는 `messages`에 둔다.
- 최대 입력: 40,000자 + 3,000자(후보) + 8,000자(지시·목록) ≈ 51,000 토큰. 상한 검사 불필요(분할로 보장).

### 7.6 회차 조정안 맥락(J4)
블록 A + 블록 B(④ 근거 버전 전문) + `messages[0]` = 조정 지시 + L·N·old_total + ⑤ (L−2)~old_total화 항목 + 미회수 떡밥 목록(05 FR-321) + `instruction`. 상한은 `DOCUMENT_CONTEXT_MAX_INPUT_TOKENS`(400,000), 초과 시 `CONTEXT_TOO_LARGE`. `max_tokens` 32,000.

### 7.7 일관성 검사 맥락(J6)
04 FR-233 검사 입력을 쓴다. 크기: 본문 ≤ 30,000 + 비트 ≤ 10,000 + 상태 기록 ≤ 20,000 + 사전 발췌 ≤ 12,000 + ③ ≤ 15,000 + ② 규칙 체계 ≤ 6,000 + ④ 떡밥 ≤ 8,000 + ⑤ n화 ≤ 2,000 + ⑥ 두 섹션 ≤ 2,000 + 금지 요소 ≤ 3,000 + 직전 3화 요약 ≤ 1,800 + 사전 검사 결과 ≤ 3,000 = 최대 112,800자이므로 160,000 토큰 상한을 넘지 않는다(축소 단계 불필요). 블록 A_review만 캐시. `max_tokens` 16,000.

### 7.8 요약 맥락(J8)
04 FR-252 입력: 확정본 전문(≤ 30,000) + 승인 비트(≤ 10,000) + `StoryState`(≤ 20,000) + 설정 사전 이름·별칭·kind 목록(≤ 10,000) + ④ 떡밥 ID·내용(≤ 8,000) + ⑤ n화(≤ 1,000) = 최대 79,000자. 블록 A_light(요약 공통 규칙)만 캐시(5분). `max_tokens` 8,000.

---

## 8. 모델 라우팅

### 8.1 라우팅 표(D-16)

| `LlmTask` | 모델 환경 변수 | 기본 모델 | effort(초기값) | 사용 작업 |
|---|---|---|---|---|
| `document_generation` | `LLM_MODEL_GENERATION` | `claude-opus-5-5` | `high` | J1 |
| `beat_generation` | `LLM_MODEL_GENERATION` | `claude-opus-5-5` | `high` | J2 |
| `episode_generation` | `LLM_MODEL_GENERATION` | `claude-opus-5-5` | `high` | J3 |
| `length_adjustment` | `LLM_MODEL_GENERATION` | `claude-opus-5-5` | `high`(본문 생성과 같게 두어 캐시 조건을 맞춤, 9.3) | J3 |
| `plan_revision` | `LLM_MODEL_GENERATION` | `claude-opus-5-5` | `high` | J4 |
| `copyright_review` | `LLM_MODEL_REVIEW` | `claude-sonnet-5-5` | `plot_similarity`·`quotation_trademark` `high`, 고유명사 추출·분류 `medium`, 웹 검색 호출 `low` | J5 |
| `consistency_check` | `LLM_MODEL_REVIEW` | `claude-sonnet-5-5` | `high` | J6 |
| `input_filter` | `LLM_MODEL_LIGHT` | `claude-haiku-5-5` | `low` | J1~J4 첫 단계, J7 |
| `episode_summary` | `LLM_MODEL_LIGHT` | `claude-haiku-5-5` | `medium` | J8 |
| `state_extraction` | `LLM_MODEL_LIGHT` | `claude-haiku-5-5` | `low` | J9(동일인 판정) |

### 8.2 설정 방식
- `src/server/llm/models.ts`가 `LlmTask → { modelEnv, effort, maxTokens, cacheTtl }` 상수 표를 갖고, 모델 ID는 프로세스 시작 시 `env.ts`가 읽은 3개 환경 변수에서 고른다. 프로젝트별 모델 설정은 MVP에 없다.
- `models.ts` 상수 표(심사·경량 `max_tokens`는 10 1.2 표 값, D-148). `maxTokens`·`effort` 기본값은 10 1.2에서 그 `LlmTask`를 쓰는 첫 행 값이고, 같은 task 안에서 값이 다른 호출은 호출부가 `maxTokens`·`effort`로 덮어쓴다. `cacheTtl`은 9.1 표의 블록 TTL이다.

| `LlmTask` | `modelEnv` | `effort` | `maxTokens` | `cacheTtl` | 호출부 덮어쓰기(10 1.2) |
|---|---|---|---|---|---|
| `document_generation` | `LLM_MODEL_GENERATION` | `high` | 64,000 | `1h` | ⑤ 분할 생성·⑤ 재구성(P-DOC-RB5) 32,000 |
| `beat_generation` | `LLM_MODEL_GENERATION` | `high` | 16,000 | `1h` | — |
| `episode_generation` | `LLM_MODEL_GENERATION` | `high` | 64,000 | `1h` | — |
| `length_adjustment` | `LLM_MODEL_GENERATION` | `high` | 64,000 | `1h` | — |
| `plan_revision` | `LLM_MODEL_GENERATION` | `high` | 32,000 | `1h` | — |
| `copyright_review` | `LLM_MODEL_REVIEW` | `medium` | 8,000 | `5m` | P-CR-WS 4,000·`low`(캐시 없음, 9.1), P-CR-PN-C 16,000·`medium`, P-CR-PL·P-CR-QT 16,000·`high` |
| `consistency_check` | `LLM_MODEL_REVIEW` | `high` | 16,000 | `5m` | — |
| `input_filter` | `LLM_MODEL_LIGHT` | `low` | 4,000 | `5m` | — |
| `episode_summary` | `LLM_MODEL_LIGHT` | `medium` | 8,000 | `5m` | — |
| `state_extraction` | `LLM_MODEL_LIGHT` | `low` | 4,000 | `5m` | — |

- effort 덮어쓰기: `LLM_EFFORT_OVERRIDES`(JSON, 예 `{"episode_generation":"xhigh"}`). 허용 값 `low`·`medium`·`high`·`xhigh`·`max`, 그 밖의 값은 시작 시 오류.
- thinking은 모든 호출에서 `{ type: 'adaptive' }`로 둔다. Opus 5.5는 thinking을 끌 수 없고(끄면 400) effort가 유일한 조절 수단이며 기본 effort가 `medium`이라 위 표 값을 항상 명시한다. thinking 토큰은 출력 토큰에 포함되므로 `max_tokens`(7장 각 항목·위 표)는 thinking 여유를 포함한 값이다.
- 모델 교체 시 확인: 모델이 바뀌면 캐시가 모두 무효(9.4)이고 보고서 `engine.models`가 바뀐다(06 FR-470). 시작 로그에 `task → model, effort` 표를 1회 `info`로 남긴다.

### 8.3 거절(refusal) 처리
- Opus·Sonnet 호출은 서버 측 대체 모델 기능(`fallbacks: "default"`, 베타 헤더 `server-side-fallback-2026-07-01`)을 켠다. 안전 분류기가 거절하면 API가 범주에 맞는 모델로 다시 처리한다. `LLM_REFUSAL_FALLBACK=off`로 끌 수 있다(D-131). Haiku는 서버 측 대체가 없어 바로 거절 처리한다.
- SDK(`@anthropic-ai/sdk` 1.25.0)에서 `fallbacks`는 beta 네임스페이스에만 있다. 대체 모델을 켤 때는 `sdk.beta.messages.stream({ ..., betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })`, 그 밖에는 `sdk.messages.stream`을 쓴다. 대체 발생 여부는 응답 `usage.iterations`의 `fallback_message` 항목으로, 실제 모델은 `response.model`로, 거절 범주는 최상위 `stop_details.category`로 읽는다(X-03 확인, D-395).
- 대체 처리된 응답은 `LlmResult.model`에 실제 응답 모델이 들어가며, 그 값을 버전 `model`·보고서 `engine`에 그대로 기록한다(01 6.1-5 증빙).
- 대체 후에도 `stop_reason = refusal`이면 `LLM_REFUSED`(비재시도). `stop_details.category`를 `jobs.error.cause`에 남긴다.

---

## 9. 프롬프트 캐싱

### 9.1 적용 대상과 배치
렌더링 순서는 `tools → system → messages`이고 접두가 1바이트라도 다르면 그 뒤 캐시는 모두 빗나간다. 따라서 바뀌지 않는 것부터 앞에 둔다. 요청당 명시 중단점은 최대 4개이며 이 설계는 최대 2개를 쓴다.

| 블록 | 내용 | 쓰는 호출 | 중단점·TTL | 적중이 생기는 경우 |
|---|---|---|---|---|
| 고정 블록 A(생성) | 저작권 고정 규칙 상수(06 FR-413, `copyright-rules.ko.ts`) + 공통 작가 역할 문구(`prompts/shared/writer-role.ko.ts`) | `document_generation`, `beat_generation`, `episode_generation`, `length_adjustment`, `plan_revision`(모두 같은 모델) | `system[0]` 끝, `ttl: "1h"` | 생성 모델로 하는 모든 호출(프로젝트 무관) |
| 문서 묶음 블록 B(문서) | J1·J4: 직접 의존 문서(J4는 ④) 승인본 전문, 의존 순서대로 | J1, J4 | `system[1]` 끝, `ttl: "1h"` | 같은 문서 재생성·AI 수정, ⑤ 분할 호출 2회차부터, ④ 재구성 반복 |
| 문서 묶음 블록 B(회차) | ⑥ 발췌(FR-221 항목 3) + ① 발췌(항목 4) | `episode_generation`, `length_adjustment` | `system[1]` 끝, `ttl: "1h"` | 같은 작업의 재조정 1~2회, 같은 회차 재생성, 다음 회차 생성(1시간 안) |
| 고정 블록 A_review | 심사 공통 규칙 + 장르 관용 요소 목록 | `copyright_review`, `consistency_check` | `system[0]` 끝, 기본 5분 | 한 J5 안의 분할·병렬 호출, J5·J6 동시 실행(같은 Sonnet 모델) |
| 고정 블록 A_light | 입력 필터·요약 공통 규칙 | `input_filter`, `episode_summary`, `state_extraction` | `system[0]` 끝, 기본 5분 | 연속 생성 요청의 입력 필터 |

- `tools`가 있는 호출(웹 검색)은 도구 정의가 접두에 들어가므로 별도 캐시 공간이다. 웹 검색 호출은 짧아(≤ 1,000 토큰) 캐시하지 않는다.
- 1시간 항목은 5분 항목보다 앞에 있어야 한다(API 규칙). 위 배치는 생성 호출에 1시간만, 심사·경량 호출에 5분만 쓰므로 순서 위반이 없다.
- **TTL 선택 이유(D-123)**: 회차 집필은 비트 생성 → (사람 검토 수 분~수십 분) → 본문 생성 → 재조정처럼 같은 접두를 쓰는 요청 사이 간격이 5분을 자주 넘는다. 1시간 TTL은 쓰기 비용이 기본 입력가의 2배(5분은 1.25배)라 3회 이상 읽어야 이득이므로, 3회 이상 재사용이 흔한 생성 호출에만 쓴다. 검사·경량 호출은 한 작업 안에서 수 초~수십 초 간격으로 재사용되므로 5분이면 충분하다.
- 최소 캐시 길이: 현재 모델(Opus 5.5·Sonnet 5.5·Haiku 5.5)은 512 토큰이다. 이보다 짧은 접두는 오류 없이 캐시되지 않을 뿐이다. 블록 A(생성)는 약 1,500 토큰이 되도록 Step 11이 작성한다.

### 9.2 캐시 블록을 만드는 규칙(무효화 방지)
1. 블록 A·B 문자열은 `src/server/llm/caching.ts`의 함수만 만든다: `buildSystemA(kind: 'generation'|'review'|'light', genreTemplate?)`, `buildDocBundle(versions: ApprovedVersion[])`.
2. 블록 안에 시각, `jobId`, 프로젝트 ID, 사용자 지시문, 회차 번호를 넣지 않는다. 버전 머리표는 `docType@v{versionNo}`만 쓴다.
3. 문서 원문은 저장된 `content` 그대로 넣는다(재정규화 금지). 객체를 직렬화할 때는 키 정렬 고정(`stableStringify`).
4. 블록 B의 문서 순서는 02 3.1 의존 순서(①②③④⑤⑥)로 고정한다.

### 9.3 캐시 무효화 조건

| 블록 | 무효화되는 조건(다음 요청에서 다시 쓰기 발생) |
|---|---|
| 블록 A(생성) | ① 저작권 고정 규칙 상수·작가 역할 문구 변경(= `promptVersion` 증가, 06 AC-413-2) ② `LLM_MODEL_GENERATION` 변경 ③ 마지막 사용 후 1시간 경과 |
| 블록 B(문서) | ① 의존 문서 중 하나라도 새 버전으로 재승인(`approved_version_id` 변경) ② `buildDocBundle` 형식 변경(코드 배포 시 `promptVersion` 증가) ③ 블록 A 무효화(접두가 바뀌므로 함께 무효) ④ 1시간 경과 |
| 블록 B(회차) | ① ⑥ 또는 ① 승인본 변경 ② 발췌 규칙(FR-221 항목 3·4) 코드 변경 ③ 블록 A 무효화 ④ 1시간 경과 |
| 블록 A_review | ① 심사 공통 규칙 변경 ② 장르 템플릿 관용 요소 목록 버전 변경(`genreTemplateVersion`) ③ 프로젝트마다 장르가 다르면 장르별로 별도 캐시 ④ `LLM_MODEL_REVIEW` 변경 ⑤ 5분 경과 |
| 블록 A_light | ① 규칙 변경 ② `LLM_MODEL_LIGHT` 변경 ③ 5분 경과 |
| 공통 | effort 값이 바뀌면 메시지 캐시가 무효화될 수 있으므로, 같은 블록을 공유하는 호출끼리는 같은 effort를 쓴다(`episode_generation`·`length_adjustment` 모두 `high`). `LLM_EFFORT_OVERRIDES`로 둘 중 하나만 바꾸면 재조정 호출의 캐시 적중이 줄어들 수 있으므로 9.5 측정으로 확인한다 |

- 캐시를 지우는 API 호출은 하지 않는다. 위 조건에서 내용이 달라지면 자연히 새 항목이 쓰인다.

### 9.4 `promptVersion`
- `src/server/llm/prompts/index.ts`가 `PROMPT_VERSION = '<YYYYMMDD>.<n>'` 상수를 갖고, 프롬프트·캐시 블록 문자열·출력 스키마를 바꾸는 커밋은 이 값을 올린다(CI가 `prompts/**` 변경 시 상수 변경 여부 검사). 값은 `jobs.result.promptVersion`, 보고서 `engine.promptVersions`(06 FR-470)에 기록한다.

### 9.5 캐시 적중 측정
- 호출마다 `usage.cache_read_input_tokens`·`cache_creation_input_tokens`(5분·1시간 구분)를 기록한다(11장).
- 같은 작업 안 두 번째 이후 생성 호출(재조정, ⑤ 분할 2회차~)에서 `cacheReadTokens = 0`이면 `warn` 로그 `llm.cache_miss_unexpected`(task, model, promptVersion). 운영 4주 동안 생성 호출의 캐시 읽기 비율(cacheRead / (input + cacheRead + cacheWrite)) 목표 ≥ 30%, 미달 시 Step 13 NFR에서 배치 재검토.

---

## 10. 스트리밍 응답 처리와 구조화 출력

### 10.1 스트리밍
- 모든 LLM 호출은 SDK 스트리밍(`client.messages.stream(...)`)으로 보내고 `finalMessage()`로 완성 응답을 받는다. `max_tokens`가 16,000을 넘는 호출은 스트리밍이 필수이고, 나머지도 진행 보고·무응답 감지를 같은 코드로 하기 위함이다.
- 텍스트 델타마다 `onProgress({ outputTokens, outputChars })`를 부른다(thinking 델타는 글자 수에 넣지 않음). 진행 보고 스로틀은 6.1.
- 부분 결과는 저장하지 않는다. 호출이 중단·실패하면 그때까지 받은 텍스트는 버린다(02 8장 "부분 스트림 폐기").
- `stop_reason` 처리: `end_turn` → 파싱 / `max_tokens` → 출력 검증 실패(잘림) / `refusal` → 8.3 / `pause_turn`(웹 검색 서버 도구) → 같은 요청에 응답 content를 붙여 1회 이어 보내기(최대 2회, 그래도 `pause_turn`이면 검색 실패) / 그 밖의 값 → 출력 검증 실패.

### 10.2 출력 형식 두 가지

| 형식 | 작업 | 방식 | 파싱 |
|---|---|---|---|
| 텍스트 + 마커 | `document_generation`(Markdown), `episode_generation`·`length_adjustment`(`<<<BEAT k>>>` 구간) | 일반 텍스트 응답. 본문 끝에 `<<<NOTES>>>` 줄 뒤로 메모(06 FR-413 규칙 7, 0~5줄, 합계 300자 이하) | `src/server/llm/parse/markers.ts`: 마커로 분리 → 구간 trim·줄바꿈 `\n` 정규화 → 메모 분리. 마커 앞 텍스트(서두)가 있으면 버리고 `warn` 로그 |
| JSON | `beat_generation`, `plan_revision`, `copyright_review`, `consistency_check`, `input_filter`, `episode_summary`, `state_extraction` | 구조화 출력 `output_config.format`(zod 스키마 → JSON Schema 변환, `src/server/llm/output-schemas/*`, Step 11). 각 스키마에 `notes: string[]`(최대 5개) | JSON.parse → zod `safeParse` → 작업별 도메인 검증(1장 표) |

- 텍스트 형식을 쓰는 이유(D-125): 수만 자 Markdown·본문을 JSON 문자열에 넣으면 이스케이프 오류 위험과 스트리밍 글자 수 계산 왜곡이 생기고, D-61이 본문 마커 형식을 이미 정했다.

### 10.3 검증 실패 처리
- 파싱 함수는 `Result<T, OutputViolation[]>`를 돌려준다(D-30: 순수 함수는 Result). `OutputViolation = { code: 'truncated'|'json_invalid'|'schema'|'domain', path?: string, message: string }`.
- `src/server/llm/structured.ts#generateValidated(client, req, parse)`가 5.1 규칙으로 최대 3번 호출한다. 재요청 메시지는 원래 `messages` 뒤에 user 블록 1개 `"직전 응답이 다음 규칙을 어겼습니다. 규칙을 지켜 전체를 다시 출력하세요:\n- {message}"`(최대 5건)를 덧붙인다. 직전 응답 원문은 다시 넣지 않는다.
- 3번 모두 실패하면 `NonRetryableExternalError('llm_output_invalid')` → 작업별 최종 실패 코드(1장 표)로 바꾼다. 마지막 응답의 위반 목록(최대 20건)을 `jobs.error.cause`가 아닌 `jobs.error.details`에, 응답 원문 앞 2,000자를 `debug` 로그에만 남긴다(본문을 `jobs`에 저장하지 않음).
- 부분 구제 규칙: 일관성 지적 31건 이상 → 잘라서 저장(검증 실패 아님), 요약 `newTerms` 21개 이상 → 앞 20개만, `stateDelta`의 ④에 없는 떡밥 ID → J9가 버림(04 FR-252). 그 밖의 위반은 구제하지 않는다.

---

## 11. 토큰·비용 집계

### 11.1 호출 단위 기록
- 모든 LLM 호출 시도가 끝날 때(성공·실패 모두) 구조화 로그 1줄 `llm.call`: `{ jobId, jobType, task, model, effort, attempt, purpose: 'initial'|'retry_transient'|'retry_output', stopReason, durationMs, inputTokens, outputTokens, cacheReadTokens, cacheWrite5mTokens, cacheWrite1hTokens, webSearchRequests, promptVersion, requestIdAnthropic, ttfbMs, errorReason? }`. 프롬프트·응답 원문은 남기지 않는다(01 7.5).
- 로그는 `withRetry`(5.1) 한 곳에서 시도마다 남긴다. 응답 `usage`가 없는 실패 호출도 토큰 0·`stopReason: null`·`errorReason`(`ExternalError.reason` 또는 `http_<status>`)으로 1줄을 남겨 fake 호출 수 = `llm.call` 줄 수(NFR-603)를 지킨다. 실패 호출의 `model`·`effort`는 라우팅 값(8.1)이다. `jobType`은 핸들러가 넘기는 자식 로거 바인딩에서 온다. `requestIdAnthropic`·`ttfbMs`(12-nfr 7.4)는 `LlmResult.requestId`·`ttfbMs`에서 읽고 없으면 `null`이다(D-389, D-390, D-401).
- 웹 검색 사용 횟수는 응답 `usage.server_tool_use.web_search_requests`에서 읽는다.

### 11.2 작업 단위 집계(`jobs.usage`)
작업이 끝날 때(성공·실패·취소·타임아웃 모두) 호출 기록을 합쳐 저장한다. 07 5.24의 형식에 `byModel`·`webSearchRequests`·`cacheWrite5mTokens`·`cacheWrite1hTokens`·`costEstimateUsd`·`pricingVersion`을 더한다(D-126).
```json
{
  "calls": 4, "inputTokens": 98200, "outputTokens": 21400,
  "cacheReadTokens": 41000, "cacheWriteTokens": 12500,
  "cacheWrite5mTokens": 0, "cacheWrite1hTokens": 12500,
  "webSearchRequests": 0,
  "models": ["claude-opus-5-5", "claude-haiku-5-5"],
  "byModel": {
    "claude-opus-5-5": { "calls": 3, "inputTokens": 97000, "outputTokens": 21000, "cacheReadTokens": 41000, "cacheWrite5mTokens": 0, "cacheWrite1hTokens": 12500, "webSearchRequests": 0 },
    "claude-haiku-5-5": { "calls": 1, "inputTokens": 1200, "outputTokens": 400, "cacheReadTokens": 0, "cacheWrite5mTokens": 0, "cacheWrite1hTokens": 0, "webSearchRequests": 0 }
  },
  "costEstimateUsd": 0.94, "pricingVersion": "2026-12-29"
}
```
- `inputTokens`는 캐시되지 않은 입력만(API `input_tokens`), `cacheWriteTokens` = 5분 + 1시간 합.
- 비용 추정식(모델별 합): `input × 입력가 + output × 출력가 + cacheRead × 캐시 읽기가 + cacheWrite5m × 입력가 × 1.25 + cacheWrite1h × 입력가 × 2 + webSearchRequests × 검색 단가`.
- 가격표는 `src/server/llm/pricing.ts` 상수(`PRICING_VERSION` 포함). 값(USD/1M 토큰, 2026-12-29 공식 가격표 대조, D-394): Opus 5.5 입력 4.00·출력 20.00·캐시 읽기 0.20 / Sonnet 5.5 입력 2.00·출력 10.00·캐시 읽기 0.10 / Haiku 5.5 입력 0.10·출력 0.50·캐시 읽기 0.01(요청 입력 합 100K 토큰 초과 시 입력 0.50·출력 2.50·캐시 읽기 0.05, 캐시 쓰기는 그 입력가의 1.25배·2배). 웹 검색 10.00 USD/1,000회. 가격이 바뀌면 갱신하고 `PRICING_VERSION`을 올린다. 가격표에 없는 모델은 `costEstimateUsd = null` + `llm.pricing_unknown_model` `warn` 로그(12-nfr 7.2).
- Haiku 장문 단가: 100K 판정은 호출 단위이고 비캐시 입력 + 캐시 읽기·쓰기 토큰 합으로 한다. `UsageAccumulator.record`가 호출마다 판정해 장문 호출분을 `byModel.<model>.longContext`(`calls`·토큰 5종, 모델 합에 포함된 부분집합)에 따로 누적한다. 비용은 (모델 합 − 장문분) × 기본 단가 + 장문분 × 장문 단가이고 1e-6 USD로 반올림한다. 장문 호출이 없으면 `longContext`는 생략한다(D-399).
- `models`·`byModel` 순서는 호출 수 내림차순, 같으면 모델 ID 오름차순이다.
- 작업 1건의 `costEstimateUsd`가 `COST_ALERT_JOB_USD`를 넘으면 `cost.job_exceeded` 로그와 알림을 남긴다(5.9, 12-nfr 3.4).
- 저장된 `costEstimateUsd`는 기록 시점 추정값이며 청구서가 아니다. 집계 조회(프로젝트별·작업 종류별·월별 합)는 `jobs.usage` JSONB 합산으로 하고 화면·목표치는 Step 13(LM-6 검사 비용 포함)이 정한다.

### 11.3 회차당 비용 예시(검산용)
40화 본문 생성 1회: 입력 95,000 토큰(블록 A·B 13,000 캐시 읽기, 82,000 비캐시), 출력 12,000 토큰(thinking 포함) → 82,000 × 4/1M + 13,000 × 0.2/1M + 12,000 × 20/1M = $0.328 + $0.003 + $0.240 ≈ $0.57. 재조정 1회 추가 시 입력 약 45,000(13,000 캐시)·출력 12,000 → 약 $0.37.

---

## 12. 어댑터 인터페이스

01 6.2 초기 정의를 아래로 확정한다. 차이: `LlmContentBlock.cache`가 boolean → TTL 값, 요청에 `effort`·`outputSchema`·`meta` 추가, 결과에 TTL별 캐시 쓰기·웹 검색 횟수·거절 범주 추가, `countTokens` 추가(D-132).

### 12.1 LLM 클라이언트
```ts
// src/server/llm/client.ts
export type LlmTask =
  | 'document_generation' | 'beat_generation' | 'episode_generation' | 'length_adjustment'
  | 'plan_revision' | 'copyright_review' | 'consistency_check'
  | 'input_filter' | 'episode_summary' | 'state_extraction';               // 01 6.2와 같음
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface LlmContentBlock { text: string; cache?: false | '5m' | '1h' }   // 블록 끝에 cache_control
export interface LlmMessage { role: 'user' | 'assistant'; content: LlmContentBlock[] | unknown[] }

export interface LlmRequest<T = unknown> {
  task: LlmTask;                        // models.ts → model, 기본 effort·maxTokens
  system: LlmContentBlock[];            // [블록 A, 블록 B?]
  messages: LlmMessage[];
  maxTokens?: number;                   // 없으면 models.ts 값
  effort?: Effort;                      // 없으면 models.ts 값(LLM_EFFORT_OVERRIDES 반영)
  outputSchema?: { name: string; schema: z.ZodType<T> };   // 있으면 output_config.format(JSON)
  tools?: LlmToolSpec[];                // 예: { type: 'web_search_20260209', name: 'web_search', max_uses: 1 }
  signal: AbortSignal;                  // 호출 타임아웃·마감·취소 합성 신호(5.3)
  onProgress?: (p: { outputTokens: number; outputChars: number }) => void;
  meta: { jobId: string; attempt: number; purpose: 'initial' | 'retry_transient' | 'retry_output'; promptVersion: string };
}

export interface LlmUsage {
  inputTokens: number; outputTokens: number; cacheReadTokens: number;
  cacheWrite5mTokens: number; cacheWrite1hTokens: number; webSearchRequests: number;
}
export interface LlmResult<T = unknown> {
  text: string;                         // 텍스트 블록 결합(thinking 제외)
  parsed?: T;                           // outputSchema가 있을 때 JSON.parse 결과(검증 전)
  content: unknown[];                   // 원본 content 블록(웹 검색 결과 추출용)
  model: string;                        // 실제 응답 모델(대체 모델이면 그 ID)
  stopReason: 'end_turn' | 'max_tokens' | 'refusal' | 'pause_turn' | 'tool_use' | string;
  refusalCategory?: string | null;
  usage: LlmUsage;
  durationMs: number;
  requestId?: string | null;            // 응답 request-id(12-nfr 7.4 requestIdAnthropic, D-390)
  ttfbMs?: number | null;               // 첫 스트림 이벤트까지 걸린 시간(12-nfr 7.4, D-390)
}

export interface LlmClient {
  generate<T>(req: LlmRequest<T>): Promise<LlmResult<T>>;    // 1회 호출. 재시도는 retry.ts가 감싼다
  countTokens(req: Pick<LlmRequest, 'task' | 'system' | 'messages' | 'tools'>, signal: AbortSignal): Promise<number>;
}
// 오류: RetryableExternalError | NonRetryableExternalError(01 6.1-4), cause에 원본 status·type 보존
```
- 인터페이스와 타입은 `client.ts`에 두고 구현은 파일을 나눈다. `AnthropicLlmClient`(`anthropic-client.ts`, SDK `maxRetries: 0`, `timeout`은 신호로 제어, Opus·Sonnet은 8.3 대체 모델 옵션, 60초 무응답 감시는 `Clock`), `FakeLlmClient`(`fake-client.ts`, `tests/fixtures/llm/{set}/{task}/*.json` 고정 응답, 호출 기록 보관, 06 AC-413-1 검증용, 14 3.1). 생성은 `index.ts`의 `createLlmClient({ env })`가 `LLM_PROVIDER`로 고르고, 생성 시 `llm.routing_table` 1회 `info`를 남긴다(8.2, D-405).
- 감싸는 함수: `withRetry(client, { clock, logger, deadlineAt? })`(5.1, `retry.ts`), `generateValidated(client, req, parse)`(10.3, `structured.ts`), `UsageAccumulator`(11장, `usage.ts`, 가격표는 `pricing.ts`). 핸들러는 이 세 개를 거친 함수만 쓴다. 블록 A·B 구성은 `caching.ts`(9.2)이고 블록 원문 출처는 `system-block-sources.ts`(T-202가 실제 원문으로 채움, D-386)다.

### 12.2 웹 검색 어댑터
```ts
// src/server/adapters/web-search/types.ts
export interface WebSearchHit { title: string; url: string; snippet: string; pageAge?: string | null }
export interface WebSearchResult { hits: WebSearchHit[]; provider: string; model: string | null; searchedAt: string; usage: LlmUsage | null }
export interface WebSearchProvider {
  readonly name: 'claude' | 'fake';
  search(query: string, opts: { maxResults: number; signal: AbortSignal; jobId: string }): Promise<WebSearchResult>;
}
```
- `claude` 구현(`claude-web-search.ts`): `LlmClient.generate({ task: 'copyright_review', effort: 'low', tools: [{ type: WEB_SEARCH_TOOL_VERSION /* 'web_search_20260209' */, name: 'web_search', max_uses: 1 }], messages: ['다음 질의로 web_search를 정확히 1번 실행하고, 결과를 요약하지 말고 끝내라: {query}'], maxTokens: 4000 })`.
- 결과 추출: 응답 `content`의 `web_search_tool_result` 블록 → `content`가 배열이면 `web_search_result` 항목마다 `{ title, url, pageAge: page_age }`. `snippet`은 같은 URL을 가리키는 텍스트 블록 `citations[].cited_text`(최대 300자, 여러 개면 첫 번째), 없으면 빈 문자열. 상위 `maxResults`(기본 5)개만.
- 오류: 결과 블록 `content`가 객체(`error_code`)이면 `too_many_requests`·`unavailable` → `RetryableExternalError`, `invalid_input`·`max_uses_exceeded`·`query_too_long` → `NonRetryableExternalError`. 모두 06 FR-402의 `search_failed` 원인.
- 원문 최소 전송: 질의 문자열(후보 이름 + 06 FR-421 질의 형식)만 보낸다(01 6.1-7).
- 사용량: 검색 호출의 토큰·`webSearchRequests`를 J5 `usage`에 합산한다.

### 12.3 임베딩 어댑터
01 6.2 정의를 그대로 쓴다(`embed(texts, kind)`, 384차원). 추가 규칙: 배치 32개, 배치당 30초, e5 계열은 입력 앞에 `query: `/`passage: ` 접두를 구현 내부에서 붙인다. 시작 시 `dimensions !== 384`면 종료(01 9장 `EMBEDDING_MODEL`).

### 12.4 `CopyrightTarget` 확정(06 FR-402 인계)
```ts
// src/server/domain/copyright/types.ts
export interface CopyrightTarget {
  ownerId: string; projectId: string;
  targetType: 'document' | 'episode' | 'project_input';
  targetId: string;                    // documentId | episodeId | projectId
  versionId: string;                   // document_versions.id | episode_versions.id | project_settings_revisions.id
  versionNo: number;                   // 보고서 version_no(프로젝트 입력은 rev)(D-720)
  subjectKind: 'project_brief' | 'worldbuilding' | 'characters' | 'arc_structure' | 'episode_outline' | 'style_guide' | 'episode' | 'project_input';
  text: string;                        // 06 FR-403 대상 텍스트(문서 Markdown 전문, 회차 body). project_input은 ''
  fields?: { name: 'title' | 'keywords' | 'forbiddenElements' | 'ideaMemo'; text: string }[];  // project_input만
  segments?: string[];                 // 회차만(구간 좌표 계산)
  episodeNumber: number | null;        // 회차만(보고서 비정규화 컬럼)(D-720)
  contentHash: string;
  authorship: CopyrightAuthorship | null;        // 보고서 authorship(프로젝트 입력은 null)(D-720)
  versionSource: string | null;        // input_filter 적용 여부(06 FR-401 ※1)
  inputFilterResult: InputFilterResult | null;   // 복사 대상, revert면 원본 값
  properNounSeeds: ProperNounCandidate[] | null; // ①②③ 결정적 파싱 결과(06 FR-420), 그 밖은 null → LLM 추출
  genreTemplate: GenreTemplate; genreTemplateVersion: string;
  excludeSourceVersionIds: string[];   // 텍스트·임베딩 코퍼스에서 뺄 자기 자신 버전(06 FR-440)
  settingsSnapshot: CopyrightSettingsSnapshot;   // payload 고정값
}
```
호출자(문서·회차 서비스)가 J5 핸들러의 `preparing` 단계에서 이 객체를 만들어 `copyright.runCheck(target, deps)`에 넘긴다(01 3.3 규칙 3: copyright는 document·episode를 모름).

---

## 13. 환경 변수 추가(01 9장에 더함)

아래 9개는 01 9장 표에 반영했다(T-010). 01 9장이 원본이며 이 표는 추가 이력으로 남긴다.

| 이름 | 필수 | 사용 프로세스 | 용도 | 기본값 |
|---|---|---|---|---|
| `EPISODE_CONTEXT_MAX_INPUT_TOKENS` | 선택 | 워커 | 비트·본문 생성 입력 토큰 상한(D-64) | `160000` |
| `DOCUMENT_CONTEXT_MAX_INPUT_TOKENS` | 선택 | 워커 | 문서 생성·조정안 입력 토큰 상한(D-128) | `400000` |
| `LLM_EFFORT_OVERRIDES` | 선택 | 워커 | 작업별 effort 덮어쓰기 JSON | `{}` |
| `LLM_REFUSAL_FALLBACK` | 선택 | 워커 | `default`(서버 측 대체 사용) \| `off` | `default` |
| `LLM_GENERATION_CACHE_TTL` | 선택 | 워커 | 생성 호출 블록 A·B TTL `5m` \| `1h` | `1h` |
| `COPYRIGHT_PROPER_NOUN_MAX_SEARCH` | 선택 | 워커 | 검사당 신규 웹 검색 상한(06 FR-420) | `60` |
| `COPYRIGHT_SEARCH_CACHE_DAYS` | 선택 | 워커 | 검색 결과 캐시 일수(06 FR-421) | `30` |
| `EXPORT_DIR` | 선택 | 웹·워커 | 검토 기록 내보내기 파일 디렉터리(07 5.25 인계). 웹(다운로드)과 워커가 같은 경로를 마운트 | `./data/exports` |
| `WORKER_RECONCILE_INTERVAL_MS` | 선택 | 워커 | reconciler 주기 | `60000` |

---

## 14. 워커 핸들러 공통 골격

```ts
// src/server/jobs/run-job.ts
export function runJob<P>(type: JobType, handler: (ctx: JobContext<P>) => Promise<JobOutcome>) {
  return async (bullJob: Job<{ jobId: string }>) => {
    const row = await startJob(bullJob.data.jobId);            // 5.4-2. null이면 return
    if (!row) return;
    const ac = new AbortController();
    const deadline = AbortSignal.timeout(timeoutOf(type, row.payload) * 1000);
    const reporter = new ProgressReporter(row, ac);            // 6.1 + 5.5-2 취소 확인(2초)
    const usage = new UsageAccumulator();
    try {
      const payload = parsePayload(type, row.payload);         // 실패 → INTERNAL
      await events.publish(row.projectId, 'job.started', { … });
      const outcome = await handler({ row, payload, signal: AbortSignal.any([ac.signal, deadline]), reporter, usage });
      await finalizeSuccess(row, outcome, usage);               // 5.4-3 트랜잭션 + 커밋 후 dispatch + SSE
    } catch (err) {
      await finalizeFailure(row, classify(err, ac, deadline), usage);   // 5.7 복구 + SSE
    } finally {
      reporter.stop();
    }
  };
}
```
- `classify`: 취소 신호 → `JOB_CANCELED` / 마감 신호 → `JOB_TIMEOUT` / `ContextTooLargeError` → `CONTEXT_TOO_LARGE` / `NonRetryableExternalError(llm_output_invalid)` → 작업별 코드 / 그 밖의 외부 오류 → `LLM_UNAVAILABLE`(J5·J6은 `CHECK_INCOMPLETE`) / 나머지 → `INTERNAL`.
- 핸들러는 BullMQ 쪽으로 예외를 다시 던지지 않는다(최종 처리는 DB 기준으로 끝냄). 단 J9·J10·J11은 작업 재시도(5.2)를 위해 마지막 시도 전까지는 `finalizeFailure` 대신 예외를 던져 BullMQ 재시도를 받는다.

---

## 15. 추적 표

### 15.1 spec-plan Step 10 "포함할 내용" → 위치

| 포함할 내용 | 위치 |
|---|---|
| 작업 종류 카탈로그 | 1장(요약 1.1, 종류별 1.2~1.12) |
| 큐 구성(이름·동시성·우선순위) | 2장 |
| 작업 체인, 프로젝트 단위 직렬화 | 3장, 4장 |
| 재시도·타임아웃·취소·멱등성, 실패 시 상태 복구 | 5장 |
| 진행 상황 보고 → SSE | 6장 |
| 맥락 조립기(추출 방법, 직전 2~3화 + 요약, 토큰 예산, 축약 우선순위) | 7장(7.1-3, 7.4) |
| 모델 라우팅 표와 설정, 프롬프트 캐싱 적용 지점 | 8장, 9장 |
| 스트리밍, 구조화 출력 파싱·검증 실패 | 10장 |
| 토큰·비용 집계 | 11장 |
| LLM 클라이언트·웹 검색 어댑터 인터페이스 | 12장 |

### 15.2 02 8장 실패 복구 → 이 문서

| 02 8장 행 | 작업 | 이 문서 |
|---|---|---|
| 기획 문서 생성·AI 수정 | J1 | 1.2, 5.7(TD-04) |
| 문서 저작권 검사 | J5 | 1.6, 5.7(TD-10) |
| 비트 생성 | J2 | 1.3, 5.7(TE-03) |
| 본문 생성·재생성(재조정 포함, 재조정만 실패는 성공) | J3 | 1.4, 5.7(TE-10) |
| 회차 자동 검사 | J5·J6 | 1.6·1.7, 3.3, 5.7(TE-13) |
| 회차 조정안 | J4 | 1.5, 5.7(TP-02) |
| 회차 요약·상태 기록 | J8·J9 | 1.9·1.10, 5.7 |
| 비정상 종료 `running` | 전부 | 5.2 stall, 5.3 reconciler |

### 15.3 선행 문서 인계 → 이 문서

| 인계 | 위치 |
|---|---|
| 01 2.4 큐 구성 확정, 6.1-3 타임아웃 확정, 6.3 캐시 블록 배치 순서 | 2장, 5.3, 9.1 |
| 04 13장 Step 10: 맥락·축소·토큰 상한, 마커 분리, 재조정 루프, 병렬 합류, 요약 → 상태 기록 순서 | 7.4, 10.2, 1.4, 3.3, 3.2 |
| 06 17장 Step 10: J5 단계·병렬·분할, 생성 첫 단계 입력 필터, J10·J12, `CopyrightTarget`, 재시도·타임아웃 | 1.6, 1.2~1.5, 1.11·1.12, 12.4, 5장 |
| 07 5.25 내보내기 저장 디렉터리 | 1.12, 13장 `EXPORT_DIR` |
| 07 D-106 `STORY_STATE_TOO_LARGE` 코드 확정 | 1.10, 5.8 |
| 03 FR-115 ⑤ 분할 생성 규칙 | 7.2.3 |
| 08 9.2 Step 10: 단계 코드(추가 없음), 작업 오류 코드 재시도 여부, 취소 확인 지점, 이벤트 발행 빈도 | 6.2, 5.8, 5.5, 6.1 |

---

## 16. 후속 문서 인계

| 대상 | 인계 내용 |
|---|---|
| `01-architecture` | 6.2 인터페이스를 12.1로 교체, 9장 환경 변수에 13장 추가 |
| `07-data-model` | `jobs.usage` 확장 필드(11.2), `story_states (project_id, as_of_episode)` 유일 제약 확인(C7) |
| `08-api` | 6.3 작업 오류 코드에 `INTERNAL` 추가(D-133), `JobSucceeded.result`에 `skipped`(J10·J11) 추가 |
| Step 11 (프롬프트) | 블록 A(생성)·A_review·A_light 문구(블록 A 생성 약 1,500 토큰), 작업별 지시·출력 스키마(`notes` 포함), `<<<NOTES>>>` 메모 형식, 재요청 문구(10.3), 웹 검색 지시 문구(12.2), `promptVersion` 규칙(9.4) |
| Step 12 (UI) | 6.2 진행률 표시, 5.8 사용자 문구, `basis_outdated`(비트) 경고 표시 |
| Step 13 (NFR) | 작업 타임아웃(1.1)과 AI 처리 p90 ≤ 5분(KPI-2)의 관계, 캐시 읽기 비율 목표 ≥ 30%(9.5), 비용 집계 화면·한도(11.2), reconciler 주기 |
| Step 14·15 | 4.2 금지 조합 C1~C12 각 1개 이상 통합 테스트, 3.3 합류 경합(두 작업 동시 완료) 테스트, 5.4 stall 재실행 시 결과 1회 저장 테스트, 7.4 축소 단계 단위 테스트(AC-221-5), 9.3 무효화 조건별 fake 클라이언트 테스트 |

---

## 17. 자기 검증 결과

| 검증 기준(spec-plan Step 10) | 결과 | 근거 위치 |
|---|---|---|
| 모든 작업 종류에 입력, 출력, 사용 모델, 재시도 정책, 실패 시 상태가 정의되어 있다 | 충족. `job_type` 12종 전부(J1~J12)와 작업 안 호출 `length_adjustment`·저작권 항목별 단계에 payload·출력·모델·호출/작업 재시도·실패 상태가 있다 | 1.1~1.12, 5.1·5.2·5.7 |
| 본문 생성 맥락의 토큰 예산과 축약 우선순위가 수치로 명시되어 있다 | 충족. 항목 12개 글자 한도·토큰 예산(합계 160,000), 출력 64,000, 6단계 축소 순서와 보존 항목, 초과 시 `CONTEXT_TOO_LARGE` | 7.4.1, 7.4.2 |
| 프롬프트 캐싱 적용 대상과 캐시 무효화 조건이 명시되어 있다 | 충족. 블록 5종의 내용·호출·중단점·TTL, 블록별 무효화 조건 표 | 9.1, 9.3 |
| 같은 프로젝트에서 동시에 실행되면 안 되는 작업 조합과 방지 방법이 명시되어 있다 | 충족. 금지 조합 C1~C12와 방지 장치(가드·유일 인덱스·프로젝트 행 잠금·advisory lock), 허용 조합과 처리 | 4.1~4.3 |

의존 문서와의 일관성 점검:
- 큐 이름·작업 큐 배정은 07 5.24 CHECK, 01 2.4와 같다. 작업 종류는 07 `job_type` 12종과 1:1이다.
- 실패 복구는 02 8장·TD-04/TD-10/TE-03/TE-10/TE-13/TP-02/5.4와 같고, 재조정만 실패하면 성공으로 보는 예외(02 8장, 04 FR-232)를 유지했다.
- 맥락 항목·글자 한도·축소 순서·160,000 토큰은 04 FR-221(D-63·D-64)을 바꾸지 않고 배치·캐시·예산만 더했다.
- 저작권 단계·병렬 3묶음·40,000자 분할·검색 60개 상한·재요청 2회·실패 시 보고서 없음은 06 FR-402·D-86과 같다.
- 이벤트 이름·단계 코드·발행 순서는 08 5.3·5.4를 그대로 썼고 단계 코드는 추가하지 않았다. 작업 오류 코드는 08 6.3에 `INTERNAL` 1개만 추가했다(인계).
- 모델 기본값은 D-16과 같다. 01 6.2 인터페이스의 `cache?: boolean`을 TTL 값으로 바꾼 것은 확장이며 인계 대상으로 기록했다.
