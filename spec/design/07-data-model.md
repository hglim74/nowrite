# 07. 데이터 모델 설계

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: Step 4~7의 모든 FR을 지원하는 PostgreSQL 스키마를 테이블·컬럼·타입·NULL·기본값·제약·외래키 삭제 정책·인덱스 수준으로 확정한다. Drizzle 스키마(`src/db/schema/*.ts`)와 마이그레이션 SQL은 이 문서를 1:1로 옮긴다.
> **의존 문서**: `spec/01-architecture.md`(Step 2: 스택·모듈·디렉터리·DB 규칙 7.7), `spec/02-state-machines.md`(Step 3: 상태 코드값 9.1·보조 필드 2.2·전이 표), `spec/requirements/03-fr-project-documents.md`(Step 4), `04-fr-episodes.md`(Step 5), `05-fr-plan-revision.md`(Step 6), `06-fr-copyright.md`(Step 7). 결정 기록은 `decisions.md` D-92~D-106.
> **표기**: 테이블·컬럼은 snake_case(D-25), enum 값은 snake_case 소문자 문자열로 02 9.1과 같다. "①~⑥"은 기획 문서 6종(00-overview 7.2). 컬럼 표의 "NULL" 열은 `N` = NOT NULL, `Y` = NULL 허용. "FK" 열의 삭제 정책은 `RESTRICT`(기본) / `CASCADE`만 쓴다.

---

## 1. 설계 원칙

### 1.1 공통 컬럼과 형식
| 항목 | 규칙 | 근거 |
|---|---|---|
| 기본키 | `id uuid PRIMARY KEY`. 값은 앱이 `uuidv7()`로 만든다(DB 기본값 없음). 예외 1개: `text_shingles`는 복합 PK(5.22) | `01-architecture` 1.1·7.1, D-99 |
| 소유자 | 모든 도메인 테이블에 `owner_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT`. 예외: `users` 자신. 모든 조회는 `owner_id = :ownerId`를 포함한다 | `01-architecture` 7.7, D-05 |
| 생성 시각 | `created_at timestamptz NOT NULL DEFAULT now()` | `01-architecture` 7.7 |
| 갱신 시각 | 변경 가능한 테이블만 `updated_at timestamptz NOT NULL DEFAULT now()`. 앱이 UPDATE마다 `now()`로 넣는다(트리거 미사용) | `01-architecture` 7.7 |
| 시각 | 모두 `timestamptz`(UTC 저장). 화면·CSV는 KST 변환 | `01-architecture` 7.1 |
| 해시 | SHA-256 hex 소문자 64자를 `text`에 저장하고 `CHECK (col ~ '^[0-9a-f]{64}$')`. 내용 해시는 정규화한 원문 UTF-8 바이트의 해시 | 03 FR-125, D-105 |
| 글자 수 | `char_count integer NOT NULL CHECK (char_count >= 0)`. 값은 `src/lib/text/char-count.ts`의 `countChars()`(줄바꿈 제외 코드포인트) 결과 | 00-overview 7.3, D-15 |
| 길이 상한 | 문자열 길이 CHECK는 `char_length()`(줄바꿈 포함 코드포인트, 03 1.3-5 정의와 같음)로 쓴다 | 03 1.3-5 |
| JSON | `jsonb`. TS 타입은 `src/db/schema/json-types.ts`에 두고 Drizzle `.$type<T>()`로 붙인다. 런타임 검증(zod)은 쓰는 쪽(도메인 `schemas.ts`, `llm/output-schemas/`)이 한다 | `01-architecture` 7.4 |
| 배열 | 검색·길이 제약이 필요한 짧은 문자열 목록은 `text[]`, 구조가 있는 목록은 `jsonb` | — |

### 1.2 JSONB를 쓰는 기준
아래 3조건을 **모두** 만족할 때만 JSONB로 둔다. 하나라도 아니면 컬럼·테이블로 정규화한다.
1. 항상 행 전체와 함께 읽고 쓴다(부분 갱신 없음).
2. WHERE·JOIN·정렬 조건으로 쓰는 필드가 없거나, 집계용 1~2개 경로뿐이다(그 경로는 문서에 쿼리를 적는다).
3. 형식이 FR 문서에 정의되어 있다(예: `stateDelta` 04 FR-252, `PlanRevisionDiff` 05 FR-350, 보고서 `engine` 06 FR-470).

### 1.3 행 수명 분류
| 분류 | 의미 | 강제 방법 | 테이블 |
|---|---|---|---|
| **append-only** | INSERT만. UPDATE·DELETE 불가 | 리포지토리에 수정·삭제 함수 없음 + DB 트리거 `forbid_update_delete`(9.1) | `document_versions`, `episode_beats_versions`, `episode_versions`, `consistency_check_results`, `episode_summaries`, `story_states`, `approvals`, `copyright_reports`, `copyright_findings`, `copyright_settings_history`, `project_settings_revisions` |
| **제한 갱신** | 정해진 컬럼만 UPDATE, DELETE 불가 | 트리거 `plan_revisions_guard`(9.2) | `plan_revisions` |
| **상태 행** | UPDATE 가능, DELETE 불가(D-51) | 트리거 `forbid_delete` | `projects`, `documents` |
| **상태 행(조건부 삭제)** | UPDATE 가능, `status = pending`일 때만 DELETE(TE-20, 03 FR-107) | 트리거 `episodes_delete_guard` | `episodes` |
| **운영 행** | UPDATE·DELETE 가능 | 없음 | `users`, `sessions`, `jobs`, `review_log_exports` |
| **파생 색인·캐시** | 원본에서 다시 만들 수 있음. 교체 시 DELETE | 없음 | `dictionary_entries`, `document_chunks`, `episode_chunks`, `text_index_sources`, `text_shingles`, `proper_noun_search_cache` |

### 1.4 외래키 삭제 정책
- 프로젝트·문서는 물리 삭제가 없으므로(D-51) **모든 FK는 `ON DELETE RESTRICT`** 가 기본이다. 실수로 증빙 행을 지우려 하면 DB가 거절한다.
- `CASCADE`는 2곳뿐이다: `sessions.user_id → users`(세션은 계정에 종속), `text_shingles.source_version_id → text_index_sources`(파생 색인 교체). `copyright_findings → copyright_reports` 등 증빙 테이블은 부모가 삭제 불가이므로 RESTRICT다.
- `episodes`의 `pending` 행 삭제(TE-20)는 그 행을 참조하는 행이 없을 때만 성공한다. `pending` 회차는 버전·보고서·승인이 없고, `jobs`는 다형 참조(FK 없음, 5.24)라 삭제를 막지 않는다. 다른 상태 회차를 지우려 하면 트리거(9.3)가 먼저 거절한다.
- `projects.input_filter_dismissed_report_id → copyright_reports`(D-156)는 `copyright_reports.project_id → projects`와 서로 참조하지만, 숨기기 컬럼이 NULL 허용이고 두 테이블 모두 물리 삭제가 없으므로(1.3) 다른 FK와 같이 RESTRICT다. 마이그레이션에서는 두 테이블을 만든 뒤 이 FK를 추가한다.
- 아직 없는 테이블로 가는 FK는 대상 테이블을 만드는 작업이 추가한다(D-409). T-102(`0001_init_schema`)는 `projects.input_filter_dismissed_report_id`(→ `copyright_reports`), `documents.stale_source_plan_revision_id`(→ `plan_revisions`), `document_versions.job_id`(→ `jobs`)를 FK 없는 nullable `uuid`로 만들고, T-104 마이그레이션이 세 FK(RESTRICT)를 `ALTER TABLE … ADD CONSTRAINT`로 붙인다. T-103(`0002_episodes_schema`)도 같은 방식으로 `episodes.discarded_by_plan_revision_id`(→ `plan_revisions`), `episode_beats_versions.job_id`·`episode_versions.job_id`·`consistency_check_results.job_id`·`episode_summaries.job_id`(→ `jobs`)를 FK 없는 `uuid`로 만들고(NULL 여부는 5.x 표 그대로라 `consistency_check_results.job_id`·`episode_summaries.job_id`는 NOT NULL), T-104가 다섯 FK(RESTRICT)를 붙인다(D-435). T-104는 8개 중 순환이 없는 6개를 Drizzle `references()`로 두어 generate 마이그레이션 `0003_copyright_jobs_schema.sql`이 붙이고, 파일 순환을 만드는 2개(`projects.input_filter_dismissed_report_id`, `documents.stale_source_plan_revision_id`)는 Drizzle 컬럼을 FK 없는 `uuid`로 둔 채 custom 마이그레이션 `0004_copyright_jobs_extras.sql`이 `ALTER TABLE … ADD CONSTRAINT projects_input_filter_dismissed_report_fk`·`documents_stale_source_plan_revision_fk`(RESTRICT)로 붙인다(12.2·12.3, D-543).
- `ON UPDATE`는 지정하지 않는다(PK는 바뀌지 않는다).

### 1.5 필요한 PostgreSQL 확장
| 확장 | 용도 | 생성 위치 |
|---|---|---|
| `vector`(pgvector 0.8) | `document_chunks`·`episode_chunks`의 `vector(384)`, HNSW 인덱스 | 첫 마이그레이션 `0000_extensions.sql`(custom) |
| `pg_trgm` | 설정 사전 부분 일치 검색(03 FR-161) | 같은 파일 |

---

## 2. 기획안 7장 모델 대응

### 2.1 기획안 7장 9개 모델
00-overview 7.1·7.3이 기획안 7장 이름을 그대로 쓴 엔티티 9종과 이 문서의 테이블 대응이다. **9개 모두 포함**했다.

| 기획안 모델 | 테이블 | 확장 내용 |
|---|---|---|
| `Project` | `projects` (+ `project_settings_revisions`) | 분량 범위·허용 오차·설정 리비전·보관·저작권 기준값 추가. ① 입력 설정 스냅샷을 리비전별로 보존(D-101) |
| `Document` | `documents` | 02 2.2 상태 보조 필드(`current_version_id`·`approved_version_id`·`approved_content_hash`·`basis`·`check_entry`·`stale_reason`·`stale_source`) |
| `DocumentVersion` | `document_versions` | 03 FR-125 필드 전부, 입력 필터 결과 |
| `Episode` | `episodes` (+ `episode_beats_versions`, `episode_versions`) | 기획안의 "비트·본문" 속성을 불변 버전 테이블 2개로 분리(04 FR-210·FR-222, 05 FR-370) |
| `EpisodeSummary` | `episode_summaries` | 04 FR-252 필드(`headline`·`summary`·`state_delta`) |
| `StoryState` | `story_states` | as_of별 불변 스냅샷(D-67, 10장) |
| `CopyrightReport` | `copyright_reports` (+ `copyright_findings`) | 06 FR-470 필드, 해시 체인. 발견 사항은 별도 테이블 |
| `Approval` | `approvals` | 대상별 버전 FK, 승인 게이트 트리거(9.4) |
| `PlanRevision` | `plan_revisions` | 05 FR-350 필드, 결과 버전, 진행 중 1건 부분 유일 인덱스 |

### 2.2 spec-plan Step 8 목록의 나머지 엔티티
| spec-plan 항목 | 테이블 | 비고 |
|---|---|---|
| User | `users`, `sessions` | `01-architecture` 5.4 단일 소유자 인증 |
| CopyrightFinding | `copyright_findings` | 06 FR-470 |
| Job(작업 추적) | `jobs` | `01-architecture` 5.3, 02 1.1 |
| Embedding(pgvector) | `document_chunks`, `episode_chunks` | 맥락 발췌(04 FR-221 항목 5)·자체 생성물 설정 유사 후보(06 FR-430) |
| **GenreTemplate** | **테이블 없음(대체)** | 장르 템플릿 4종은 `src/server/llm/genre-templates/*.ts` 코드 상수다(`01-architecture` 4장). 사용자가 편집하지 않고, 프롬프트·관용 요소 목록과 함께 버전 관리되어야 하므로 코드에 둔다. DB에는 `projects.genre_template` enum만 저장하고, AI 생성 작업의 `jobs.result.genreTemplateVersion`에 사용한 버전을 남긴다(D-92) |
| (FR이 요구한 추가 테이블) | `dictionary_entries`(03 FR-160), `consistency_check_results`(04 FR-234), `copyright_settings_history`(06 FR-442), `text_index_sources`·`text_shingles`(06 FR-440), `proper_noun_search_cache`(06 FR-421), `review_log_exports`(06 FR-481) | — |

---

## 3. ERD

### 3.1 프로젝트·문서·회차·상태 기록
```mermaid
erDiagram
    users ||--o{ sessions : "로그인"
    users ||--o{ projects : "owner_id"
    projects ||--o{ project_settings_revisions : "rev별 스냅샷"
    projects ||--|{ documents : "정확히 6행"
    documents ||--o{ document_versions : "불변 버전"
    documents |o--o| document_versions : "current/approved_version_id"
    document_versions ||--o{ document_chunks : "임베딩(승인본)"
    document_versions ||--o{ dictionary_entries : "설정 사전(②③ 승인본)"
    projects ||--o{ episodes : "1~total, discarded 포함"
    episodes ||--o{ episode_beats_versions : "비트 버전"
    episodes ||--o{ episode_versions : "본문 버전"
    episode_beats_versions ||--o{ episode_versions : "beats_version_id"
    episode_versions ||--o{ episode_chunks : "임베딩(확정본)"
    episode_versions ||--o{ consistency_check_results : "검사 1회 = 1행"
    episodes ||--o| episode_summaries : "확정 후 1행"
    episode_summaries ||--|| story_states : "as_of = n 스냅샷"

    projects {
        uuid id PK
        uuid owner_id FK
        genre_template genre_template
        int total_episodes
        int settings_rev
        uuid input_filter_dismissed_report_id FK
        timestamptz archived_at
    }
    documents {
        uuid id PK
        uuid project_id FK
        document_type type
        document_status status
        uuid current_version_id FK
        uuid approved_version_id FK
        jsonb basis
    }
    document_versions {
        uuid id PK
        uuid document_id FK
        int version_no
        text content_hash
        created_by created_by
        document_version_source source
    }
    episodes {
        uuid id PK
        uuid project_id FK
        int number
        episode_status status
        uuid current_beats_version_id FK
        uuid current_version_id FK
        uuid locked_version_id FK
    }
    episode_versions {
        uuid id PK
        uuid episode_id FK
        uuid beats_version_id FK
        int version_no
        text_array segments
    }
    story_states {
        uuid id PK
        uuid project_id FK
        int as_of_episode
        uuid source_summary_id FK
    }
```

### 3.2 저작권·승인·회차 조정·작업
```mermaid
erDiagram
    projects ||--o{ plan_revisions : "조정 기록"
    plan_revisions |o--o{ plan_revisions : "reverts_revision_id"
    document_versions ||--o{ plan_revisions : "basis/result 버전(④⑤)"
    document_versions ||--o{ copyright_reports : "문서 검사"
    episode_versions ||--o{ copyright_reports : "회차 검사"
    project_settings_revisions ||--o{ copyright_reports : "프로젝트 입력 검사"
    copyright_reports ||--|{ copyright_findings : "발견 사항"
    copyright_reports ||--o{ approvals : "copyright_report_id"
    copyright_reports |o--o{ projects : "input_filter_dismissed_report_id(숨긴 입력 필터 보고서)"
    document_versions ||--o{ approvals : "document 승인·수정 요청"
    episode_beats_versions ||--o{ approvals : "episode_beats 승인"
    episode_versions ||--o{ approvals : "episode 확정"
    plan_revisions ||--o| approvals : "plan_revision 승인·거절"
    projects ||--o{ copyright_settings_history : "기준값 변경"
    projects ||--o{ jobs : "비동기 작업"
    projects ||--o{ review_log_exports : "내보내기"
    text_index_sources ||--o{ text_shingles : "20자 shingle"
    users ||--o{ proper_noun_search_cache : "검색 캐시"

    copyright_reports {
        uuid id PK
        copyright_target_type target_type
        uuid document_version_id FK
        uuid episode_version_id FK
        copyright_verdict verdict
        text report_hash
        text prev_report_hash
    }
    approvals {
        uuid id PK
        approval_target target_type
        approval_decision decision
        uuid copyright_report_id FK
        text reason
    }
    plan_revisions {
        uuid id PK
        plan_revision_status status
        plan_revision_kind kind
        int old_total
        int new_total
        jsonb diff
    }
    jobs {
        uuid id PK
        job_type type
        job_status status
        job_target_type target_type
        uuid target_id
    }
    text_shingles {
        uuid source_version_id PK
        int normalized_offset PK
        bigint hash
    }
```

---

## 4. enum 정의

### 4.1 02 9.1 상태 코드값과의 1:1 대응
02 9.1의 7개 enum을 **값·순서까지 그대로** `pgEnum`으로 만든다. 값을 바꾸려면 02를 먼저 고친다(02 9.1).

| pgEnum 이름 | 값(순서 그대로) | 사용 컬럼 | 02 9.1과 일치 |
|---|---|---|---|
| `document_status` | `draft`, `copyright_check`, `in_review`, `approved`, `blocked`, `stale` | `documents.status`, `documents.check_entry`(CHECK로 `draft`·`stale`만) | 일치(6/6) |
| `stale_reason` | `upstream_changed`, `project_settings_changed`, `plan_revision` | `documents.stale_reason` | 일치(3/3) |
| `episode_status` | `pending`, `beats_draft`, `beats_approved`, `generating`, `checking`, `in_review`, `editing`, `blocked`, `locked`, `discarded` | `episodes.status`, `episodes.pre_job_status`(CHECK로 4개만) | 일치(10/10) |
| `plan_revision_status` | `generating`, `proposed`, `approved`, `rejected`, `failed` | `plan_revisions.status` | 일치(5/5) |
| `copyright_verdict` | `pass`, `warn`, `block` | `copyright_reports.verdict`, `copyright_findings.verdict` | 일치(3/3) |
| `approval_target` | `document`, `episode_beats`, `episode`, `plan_revision` | `approvals.target_type` | 일치(4/4) |
| `approval_decision` | `approve`, `request_changes`, `reject` | `approvals.decision` | 일치(3/3) |

### 4.2 FR 문서에서 정의된 코드값의 enum
| pgEnum 이름 | 값 | 출처 | 사용 컬럼 |
|---|---|---|---|
| `document_type` | `project_brief`, `worldbuilding`, `characters`, `arc_structure`, `episode_outline`, `style_guide` | 00-overview 7.2 | `documents.type`, `document_versions.document_type`, `documents.stale_source_document_type`, `copyright_reports.document_type`, `document_chunks.document_type`, `dictionary_entries.source_document_type`(CHECK로 ②③만) |
| `genre_template` | `romance_fantasy`, `modern_fantasy`, `wuxia`, `fantasy` | D-11, 03 FR-102 | `projects.genre_template`, `project_settings_revisions.genre_template` |
| `created_by` | `ai`, `human` | D-14, 03 FR-125 | 버전 3종 `created_by` |
| `document_version_source` | `ai_generate`, `ai_revise`, `human_edit`, `revert` | 03 FR-125 | `document_versions.source` |
| `beats_version_source` | `ai_generate`, `human_edit` | 04 FR-211·212, 05 FR-370(비트 되돌리기 없음) | `episode_beats_versions.source` |
| `episode_version_source` | `ai_generate`, `ai_regenerate_full`, `ai_regenerate_beat`, `human_edit`, `revert` | 04 FR-222 | `episode_versions.source` |
| `plan_revision_kind` | `extend`, `shrink` | 05 FR-350 | `plan_revisions.kind` |
| `dictionary_entry_kind` | `person`, `place`, `organization`, `ability`, `item`, `event`, `other` | 03 FR-160 | `dictionary_entries.kind` |
| `character_role` | `main`, `supporting` | 03 FR-160 | `dictionary_entries.role` |
| `copyright_target_type` | `document`, `episode`, `project_input` | 06 FR-470 | `copyright_reports.target_type` |
| `copyright_item_code` | `input_filter`, `proper_noun`, `plot_similarity`, `text_similarity`, `quotation`, `trademark_person` | 02 6.1, 06 FR-470(순서 고정) | `copyright_findings.item_code` |
| `consistency_status` | `clean`, `issues_found` | 04 FR-234 | `consistency_check_results.status` |
| `job_type` | `document_generation`, `beat_generation`, `episode_generation`, `plan_revision`, `copyright_check`, `consistency_check`, `input_filter`, `episode_summary`, `state_extraction`, `text_index`, `embedding_index`, `review_log_export` | 02 8장, 04 1.2-4, 05 1.2-3, 06 FR-411·440·481, `embedding_index`는 이 문서(D-100) | `jobs.type` |
| `job_queue` | `generation`, `check`, `maintenance` | `01-architecture` 2.4 | `jobs.queue` |
| `job_status` | `queued`, `running`, `succeeded`, `failed`, `canceled` | 02 1.1·2.3, 03 FR-123 | `jobs.status` |
| `job_target_type` | `project`, `document`, `document_version`, `episode`, `episode_version`, `plan_revision` | 이 문서(D-96) | `jobs.target_type` |
| `text_source_type` | `document`, `episode` | 06 FR-440 | `text_index_sources.source_type` |
| `export_format` | `json`, `csv` | 06 FR-481 | `review_log_exports.format` |
| `export_status` | `pending`, `ready`, `failed` | 이 문서 | `review_log_exports.status` |

- JSONB 안의 코드값(일관성 검사 `code`·`severity`, 떡밥 `status`, 인물 `status` 등)은 pgEnum으로 만들지 않고 각 JSON 타입의 문자열 리터럴 유니온과 zod 스키마로 검증한다(FR 문서가 정의한 값 그대로).

### 4.3 `src/db/schema/enums.ts` (그대로 옮긴다)
```ts
import { pgEnum } from 'drizzle-orm/pg-core';

// 02-state-machines 9.1 (값·순서 변경 금지. 바꾸려면 02를 먼저 고친다)
export const DOCUMENT_STATUSES = ['draft', 'copyright_check', 'in_review', 'approved', 'blocked', 'stale'] as const;
export const STALE_REASONS = ['upstream_changed', 'project_settings_changed', 'plan_revision'] as const;
export const EPISODE_STATUSES = ['pending', 'beats_draft', 'beats_approved', 'generating', 'checking',
  'in_review', 'editing', 'blocked', 'locked', 'discarded'] as const;
export const PLAN_REVISION_STATUSES = ['generating', 'proposed', 'approved', 'rejected', 'failed'] as const;
export const COPYRIGHT_VERDICTS = ['pass', 'warn', 'block'] as const;
export const APPROVAL_TARGETS = ['document', 'episode_beats', 'episode', 'plan_revision'] as const;
export const APPROVAL_DECISIONS = ['approve', 'request_changes', 'reject'] as const;

// FR 문서 정의 코드값
export const DOCUMENT_TYPES = ['project_brief', 'worldbuilding', 'characters', 'arc_structure', 'episode_outline', 'style_guide'] as const;
export const GENRE_TEMPLATES = ['romance_fantasy', 'modern_fantasy', 'wuxia', 'fantasy'] as const;
export const CREATED_BY = ['ai', 'human'] as const;
export const DOCUMENT_VERSION_SOURCES = ['ai_generate', 'ai_revise', 'human_edit', 'revert'] as const;
export const BEATS_VERSION_SOURCES = ['ai_generate', 'human_edit'] as const;
export const EPISODE_VERSION_SOURCES = ['ai_generate', 'ai_regenerate_full', 'ai_regenerate_beat', 'human_edit', 'revert'] as const;
export const PLAN_REVISION_KINDS = ['extend', 'shrink'] as const;
export const DICTIONARY_ENTRY_KINDS = ['person', 'place', 'organization', 'ability', 'item', 'event', 'other'] as const;
export const CHARACTER_ROLES = ['main', 'supporting'] as const;
export const COPYRIGHT_TARGET_TYPES = ['document', 'episode', 'project_input'] as const;
export const COPYRIGHT_ITEM_CODES = ['input_filter', 'proper_noun', 'plot_similarity', 'text_similarity', 'quotation', 'trademark_person'] as const;
export const CONSISTENCY_STATUSES = ['clean', 'issues_found'] as const;
export const JOB_TYPES = ['document_generation', 'beat_generation', 'episode_generation', 'plan_revision',
  'copyright_check', 'consistency_check', 'input_filter', 'episode_summary', 'state_extraction',
  'text_index', 'embedding_index', 'review_log_export'] as const;
export const JOB_QUEUES = ['generation', 'check', 'maintenance'] as const;
export const JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'canceled'] as const;
export const JOB_TARGET_TYPES = ['project', 'document', 'document_version', 'episode', 'episode_version', 'plan_revision'] as const;
export const TEXT_SOURCE_TYPES = ['document', 'episode'] as const;
export const EXPORT_FORMATS = ['json', 'csv'] as const;
export const EXPORT_STATUSES = ['pending', 'ready', 'failed'] as const;

export const documentStatusEnum = pgEnum('document_status', DOCUMENT_STATUSES);
export const staleReasonEnum = pgEnum('stale_reason', STALE_REASONS);
export const episodeStatusEnum = pgEnum('episode_status', EPISODE_STATUSES);
// … 위 배열마다 같은 형식으로 pgEnum 1개씩(이름 = 4.1·4.2 표의 "pgEnum 이름")
```

---

## 5. 테이블 정의

각 테이블은 "컬럼 표 → 키·인덱스 → CHECK → 갱신 규칙" 순서다. 공통 컬럼(`id`, `owner_id`, `created_at`, `updated_at`)은 1.1 규칙대로이며 표에는 생략하지 않고 적는다.

CHECK 목록은 제약 이름 `<table>_<요약>_ck`와 식을 함께 적는다. 5장 본문 CHECK에 1.1 공통 규칙(해시 정규식, `char_count >= 0`, 길이 상한 `char_length()`)과 설명 열에만 적힌 상한을 더한 것이 전부다(D-412). 배열 원소별 길이는 앱 zod가 맡는다.

### 5.1 `users`
단일 소유자 계정(`01-architecture` 5.4, D-05). 운영 행.

| 컬럼 | 타입 | NULL | 기본값 | 설명·제약 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `login_id` | text | N | — | 3~50자, `^[a-z0-9_.-]+$`(소문자로 저장) |
| `password_hash` | text | N | — | argon2id PHC 문자열 |
| `last_login_at` | timestamptz | Y | null | 마지막 로그인 성공 |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | |

- 키·인덱스: `users_pkey(id)`, `users_login_id_uq UNIQUE(login_id)`.
- CHECK: `users_login_id_ck`: `char_length(login_id) BETWEEN 3 AND 50 AND login_id ~ '^[a-z0-9_.-]+$'`.
- MVP는 행이 1개다. CLI(`pnpm owner:create`)가 이미 1행 있으면 거절한다(앱 규칙, DB 제약 아님 — 다중 사용자 전환 대비, D-19).

### 5.2 `sessions`
| 컬럼 | 타입 | NULL | 기본값 | 설명·제약 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `user_id` | uuid | N | — | FK `users(id)` **ON DELETE CASCADE** |
| `token_hash` | text | N | — | 쿠키 토큰(32바이트 난수)의 SHA-256 hex. 해시 CHECK |
| `expires_at` | timestamptz | N | — | 발급 시각 + `SESSION_TTL_HOURS`(기본 168) |
| `ip` | inet | Y | null | 발급 IP |
| `user_agent` | text | Y | null | 최대 500자 |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `sessions_token_hash_uq UNIQUE(token_hash)`, `sessions_expires_at_idx(expires_at)`(만료 행 정리).
- CHECK: `sessions_token_hash_ck`: `token_hash ~ '^[0-9a-f]{64}$'`, `sessions_user_agent_len_ck`: `char_length(user_agent) <= 500`.
- `owner_id` 대신 `user_id`를 쓴다(세션 자체가 소유자 식별 수단). 만료 행은 워커 reconciler가 1시간마다 `DELETE WHERE expires_at < now()`.

### 5.3 `projects`
`Project`. 상태 행(DELETE 금지).

| 컬럼 | 타입 | NULL | 기본값 | 설명·제약(03 FR-102·FR-108, 06 FR-442) |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users(id)` RESTRICT |
| `title` | text | N | — | 1~100자. 생략 시 앱이 `"제목 미정 YYYY-MM-DD"`(KST) |
| `genre_template` | `genre_template` | N | — | |
| `keywords` | text[] | N | — | 1~10개, 항목 1~30자, 쉼표 불가, 순서 유지 |
| `forbidden_elements` | text[] | N | `'{}'` | 0~30개, 항목 1~100자 |
| `idea_memo` | text | N | `''` | 0~2,000자 |
| `total_episodes` | integer | N | 100 | 1~500 |
| `chars_per_episode_min` | integer | N | 5000 | 1,000~20,000 |
| `chars_per_episode_max` | integer | N | 6000 | 1,000~20,000, ≥ min |
| `length_tolerance` | integer | N | 10 | 0~30(%) |
| `copyright_text_warn_chars` | integer | N | — | 20~200. 생성 시 `COPYRIGHT_TEXT_WARN_CHARS`(기본 20) |
| `copyright_text_block_chars` | integer | N | — | 21~1,000, > warn. 생성 시 `COPYRIGHT_TEXT_BLOCK_CHARS`(기본 50) |
| `settings_rev` | integer | N | 1 | ① 입력 설정(장르 템플릿·키워드·금지 요소·기획 메모) 리비전(D-58) |
| `input_filter_dismissed_report_id` | uuid | Y | null | FK `copyright_reports(id)` RESTRICT(T-104 custom 마이그레이션 `0004`가 추가, 1.4·D-409·D-543). 입력 필터 경고 숨기기(P-09, D-156): 사용자가 [이 결과 숨기기]를 누른 `project_input` 보고서 ID(06 FR-412). null = 숨기지 않음 |
| `archived_at` | timestamptz | Y | null | 보관 시각(D-51). null = 진행 중 |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | 프로젝트 행을 잠그는 모든 상태 변경 트랜잭션에서 갱신(03 FR-104) |

- 키·인덱스: `projects_pkey(id)`, `projects_owner_list_idx(owner_id, archived_at, updated_at DESC, id DESC)`(목록 탭·최근 수정순·커서, 03 FR-104).
- CHECK:
  - `projects_title_ck`: `char_length(title) BETWEEN 1 AND 100`, `projects_idea_memo_ck`: `char_length(idea_memo) <= 2000`
  - `projects_keywords_ck`: `cardinality(keywords) BETWEEN 1 AND 10`, `projects_forbidden_elements_ck`: `cardinality(forbidden_elements) <= 30`(항목별 길이는 앱 zod 검증, 배열 원소 CHECK는 함수가 필요해 두지 않음)
  - `projects_total_episodes_ck`: `total_episodes BETWEEN 1 AND 500`
  - `projects_chars_per_episode_ck`: `chars_per_episode_min BETWEEN 1000 AND 20000 AND chars_per_episode_max BETWEEN 1000 AND 20000 AND chars_per_episode_min <= chars_per_episode_max`
  - `projects_length_tolerance_ck`: `length_tolerance BETWEEN 0 AND 30`
  - `projects_copyright_chars_ck`: `copyright_text_warn_chars BETWEEN 20 AND 200 AND copyright_text_block_chars BETWEEN 21 AND 1000 AND copyright_text_warn_chars < copyright_text_block_chars`
  - `projects_settings_rev_ck`: `settings_rev >= 1`
- 파생 값(저장하지 않음): `locked_count`(6.3), `writingGate`(6.2), `inputFilter.dismissed`(= 최신 `project_input` 보고서 ID가 `input_filter_dismissed_report_id`와 같음, 11 2.4·D-156. 입력이 바뀌어 새 보고서가 생기면 자동으로 false). 허용 분량 범위는 `src/server/domain/episode/length.ts`가 D-57 식으로 계산.
- 갱신 규칙: ① 입력 설정 4개 필드가 정규화 후 실제로 바뀌면 같은 트랜잭션에서 `settings_rev += 1`과 `project_settings_revisions` INSERT(03 FR-106). `total_episodes`는 03 FR-107 또는 TP-03에서만 바뀐다. `input_filter_dismissed_report_id`는 P-09에서만 바뀌며, 같은 프로젝트의 `target_type = 'project_input'` 보고서만 가리킬 수 있다(앱 검증, 위반 시 422).

### 5.4 `project_settings_revisions`
① 입력 설정의 리비전별 스냅샷. append-only. ①의 `basis.project_settings_rev`가 가리키는 값과 프로젝트 입력 입력 필터 보고서의 대상 "버전" 역할(D-101).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `rev` | integer | N | — | = 그 시점 `projects.settings_rev` |
| `title` | text | N | — | 입력 필터 대상이므로 함께 기록(리비전을 올리지는 않음) |
| `genre_template` | `genre_template` | N | — | |
| `keywords` | text[] | N | — | |
| `forbidden_elements` | text[] | N | — | |
| `idea_memo` | text | N | — | |
| `input_hash` | text | N | — | `{title, keywords, forbiddenElements, ideaMemo}` 정규 JSON(RFC 8785) SHA-256. 06 FR-470 "입력 직렬화 해시" |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `project_settings_revisions_uq UNIQUE(project_id, rev)`.
- CHECK: `project_settings_revisions_input_hash_ck`: `input_hash ~ '^[0-9a-f]{64}$'`, `project_settings_revisions_rev_ck`: `rev >= 1`.
- 쓰는 시점: 프로젝트 생성(rev 1), 03 FR-106에서 리비전이 오를 때. 제목만 바뀌면 행을 만들지 않는다(입력 필터도 재등록하지 않음, 03 FR-106 표).

### 5.5 `documents`
`Document`. 프로젝트당 6행. 상태 행.

| 컬럼 | 타입 | NULL | 기본값 | 설명(02 2.2) |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `type` | `document_type` | N | — | |
| `status` | `document_status` | N | `'draft'` | |
| `current_version_id` | uuid | Y | null | 현재 버전. 복합 FK `(current_version_id, id) → document_versions(id, document_id)` RESTRICT |
| `approved_version_id` | uuid | Y | null | 마지막 승인 버전. 복합 FK `(approved_version_id, id) → document_versions(id, document_id)` RESTRICT |
| `approved_content_hash` | text | Y | null | 승인 버전 `content_hash`. stale 전파 판단(02 3.2) |
| `basis` | jsonb | Y | null | 근거 버전 맵. ②~⑥: `{ "<document_type>": "<document_version_id>", … }`(직접 의존 문서 전부), ①: `{ "project_settings_rev": 3 }`. 한 번도 생성·제출하지 않았으면 null |
| `check_entry` | `document_status` | Y | null | 검사 진입 전 상태(`draft`/`stale`) |
| `stale_reason` | `stale_reason` | Y | null | TD-13~15에서 기록, TD-11에서 null |
| `stale_source_document_type` | `document_type` | Y | null | `stale_reason = upstream_changed`일 때 원인 문서 type |
| `stale_source_plan_revision_id` | uuid | Y | null | `stale_reason = plan_revision`일 때. FK `plan_revisions(id)` RESTRICT(T-104 custom 마이그레이션 `0004`가 추가, 1.4·D-409·D-543) |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | |

- 02의 `stale_source`(문서 type 또는 PlanRevision ID)는 FK를 보장하려고 컬럼 2개로 나눴다. API는 `staleSource: { kind: "document", documentType } | { kind: "plan_revision", planRevisionId } | null`로 합쳐 내보낸다(D-102).
- 키·인덱스: `documents_project_type_uq UNIQUE(project_id, type)`, `documents_project_status_idx(project_id, status)`(집필 게이트).
- CHECK:
  - `documents_check_entry_ck`: `check_entry IS NULL OR check_entry IN ('draft','stale')`
  - `documents_check_entry_required_ck`: `status <> 'copyright_check' OR check_entry IS NOT NULL`
  - `documents_approved_current_ck`: `status NOT IN ('approved','stale') OR (approved_version_id IS NOT NULL AND current_version_id = approved_version_id)`(02 2.1: `approved`·`stale`의 현재 버전 = 승인 버전)
  - `documents_approved_pair_ck`: `(approved_version_id IS NULL) = (approved_content_hash IS NULL)`
  - `documents_approved_content_hash_ck`: `approved_content_hash ~ '^[0-9a-f]{64}$'`(1.1 해시 규칙)
  - `documents_stale_reason_ck`: `status <> 'stale' OR stale_reason IS NOT NULL`
  - `documents_stale_source_document_ck`: `(stale_reason = 'upstream_changed') = (stale_source_document_type IS NOT NULL)`, `documents_stale_source_plan_revision_ck`: `(stale_reason = 'plan_revision') = (stale_source_plan_revision_id IS NOT NULL)`(NULL 비교는 `COALESCE(stale_reason = …, false)`로 쓴다)
  - `documents_current_version_required_ck`: `status NOT IN ('copyright_check','in_review','approved','blocked','stale') OR current_version_id IS NOT NULL`
- 복합 FK 이름: `documents_current_version_fk`, `documents_approved_version_fk`.
- 갱신 규칙: `stale_reason`·`stale_source_*`는 TD-05(편집)로 `draft`가 되어도 유지되고 TD-11(승인)에서만 null이 된다(02 2.2). 그래서 05 FR-341이 `draft`가 된 ④에서도 조정 ID를 찾을 수 있다.
- 순환 FK: `documents → document_versions → documents`. 삽입 순서는 `documents`(버전 null) → `document_versions` → `documents.current_version_id` UPDATE라 DEFERRABLE이 필요 없다.

### 5.6 `document_versions`
`DocumentVersion`. append-only(03 FR-125, 05 FR-370).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `document_id` | uuid | N | — | FK `documents` RESTRICT |
| `document_type` | `document_type` | N | — | 비정규화(코퍼스·청크 질의용). `documents.type`과 같음 |
| `version_no` | integer | N | — | 문서별 1부터 +1. 프로젝트 행 잠금 안에서 `max+1` |
| `content` | text | N | — | Markdown 전문, 줄바꿈 `\n` 정규화, 0~200,000자 |
| `content_hash` | text | N | — | `content` UTF-8 SHA-256 |
| `char_count` | integer | N | — | `countChars(content)` |
| `created_by` | `created_by` | N | — | 되돌리기는 원본 값 복사(D-54) |
| `source` | `document_version_source` | N | — | |
| `instruction` | text | Y | null | AI 요청 지시문(0~4,000자). 회차 조정 재구성은 `"회차 조정 {id} 재구성"`(05 FR-341) |
| `reverted_from_version_id` | uuid | Y | null | FK `document_versions(id)` RESTRICT. `source = revert`일 때만 |
| `basis_snapshot` | jsonb | Y | null | AI 버전: 작업 payload 근거 맵. 사람·되돌리기: 저장 시점 `documents.basis` 복사(null 가능) |
| `job_id` | uuid | Y | null | FK `jobs(id)` RESTRICT(T-104가 추가, 1.4·D-409). AI 버전만 |
| `model` | text | Y | null | 실제 응답 모델 ID(`LlmResult.model`). AI 버전만. 빈 남은 구간 ⑤처럼 LLM 미호출 AI 버전은 null(05 FR-342) |
| `structure_warnings` | jsonb | N | `'[]'` | 03 FR-110 `[{ code, section, message }]` |
| `input_filter_result` | jsonb | Y | null | 06 FR-411 `{ verdict, status: "completed"\|"l2_failed", findings[], model, checkedAt, origin, promptVersion }`(`promptVersion` = P-IF를 실행한 작업의 `PROMPT_VERSION`, L2 실패여도 기록, 10 10.2·D-145). AI 버전만, 되돌리기는 원본 값 복사 |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `document_versions_doc_no_uq UNIQUE(document_id, version_no)`, `document_versions_id_doc_uq UNIQUE(id, document_id)`(복합 FK 대상), `document_versions_hash_idx(document_id, content_hash)`(변경 없음 판정·차단 해시 비교 보조).
- CHECK:
  - `document_versions_content_len_ck`: `char_length(content) <= 200000`, `document_versions_version_no_ck`: `version_no >= 1`
  - `document_versions_hash_ck`: `content_hash ~ '^[0-9a-f]{64}$'`, `document_versions_char_count_ck`: `char_count >= 0`, `document_versions_instruction_len_ck`: `char_length(instruction) <= 4000`(1.1 공통 규칙·설명 열 상한, D-412)
  - `document_versions_revert_ck`: `(source = 'revert') = (reverted_from_version_id IS NOT NULL)`
  - `document_versions_ai_created_by_ck`: `source NOT IN ('ai_generate','ai_revise') OR created_by = 'ai'`, `document_versions_human_created_by_ck`: `source <> 'human_edit' OR created_by = 'human'`
  - `document_versions_job_id_ck`: `source NOT IN ('ai_generate','ai_revise') OR job_id IS NOT NULL`(FR-342/361 병합 버전도 생성 작업 또는 조정 작업 ID를 넣는다. 되돌리기 병합은 `source = revert`라 해당 없음)
- 트리거: `forbid_update_delete`.

### 5.7 `document_chunks`
설정 문서 승인본의 임베딩 청크(Embedding). 파생 색인.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `document_id` | uuid | N | — | FK `documents` RESTRICT |
| `document_version_id` | uuid | N | — | FK `document_versions` RESTRICT. 항상 그 문서의 승인본 |
| `document_type` | `document_type` | N | — | |
| `chunk_index` | integer | N | — | 버전 안 0부터 |
| `section` | text | N | — | 속한 H2(+H3) 제목 경로. 예 `"규칙 체계 > 마나"` |
| `start_offset`, `end_offset` | integer | N | — | 원문 코드포인트 오프셋 `[start, end)` |
| `content` | text | N | — | 청크 원문(1~600자) |
| `embedding` | vector(384) | N | — | `EmbeddingProvider.embed(…, 'passage')` |
| `embedding_model` | text | N | — | 예 `Xenova/multilingual-e5-small`(`01-architecture` 6.3) |
| `created_at` | timestamptz | N | `now()` | |

- 청크 규칙(초기값, Step 10이 조정 가능): H2/H3 섹션 단위, 섹션이 600자를 넘으면 문단(`\n\n`) 경계에서 600자 이하로 나누고, 문단 하나가 600자를 넘으면 문장 끝(`.`·`?`·`!`·`다.`) 경계에서 자른다. 겹침 없음. 600자는 e5-small 입력 한도 512토큰 안에 한국어 문장이 잘리지 않고 들어가는 크기다(D-100).
- 키·인덱스: `document_chunks_version_idx(document_version_id, chunk_index)`, `document_chunks_project_idx(project_id, document_type)`, `document_chunks_owner_idx(owner_id)`, `document_chunks_embedding_hnsw USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)`.
- CHECK: `document_chunks_content_len_ck`: `char_length(content) BETWEEN 1 AND 600`, `document_chunks_offset_ck`: `start_offset >= 0 AND end_offset > start_offset`.
- 갱신 규칙: 문서 승인(TD-11) 커밋 후 `embedding_index` 작업이 새 승인본 청크를 INSERT하고, 같은 트랜잭션에서 그 문서의 다른 버전 청크를 DELETE한다(코퍼스 = 현재 승인본). 승인 내용 해시가 직전 승인본과 같으면(재확인·같은 내용 되돌리기) 작업을 등록하지 않는다.

### 5.8 `dictionary_entries`
설정 사전 항목(03 FR-160). 파생 색인(②③ 승인 트랜잭션에서 출처별 전체 교체).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK. `stateDelta.characters[].dictionaryEntryId`가 가리킴(04 FR-252) |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `name` | text | N | — | 1~100자 |
| `normalized_name` | text | N | — | NFC·소문자·공백 제거 |
| `kind` | `dictionary_entry_kind` | N | — | |
| `role` | `character_role` | Y | null | ③ 출처 인물만 |
| `aliases` | text[] | N | `'{}'` | 0~20개 |
| `normalized_aliases` | text[] | N | `'{}'` | `aliases`를 같은 규칙으로 정규화 |
| `description` | text | N | `''` | 0~2,000자(초과분은 앱이 잘라 `…`) |
| `attributes` | jsonb | N | `'{}'` | ③ 인물 필드명→값 |
| `source_document_type` | `document_type` | N | — | `worldbuilding` 또는 `characters` |
| `source_version_id` | uuid | N | — | FK `document_versions(id)` RESTRICT. 그 문서의 승인본 |
| `source_section` | text | N | — | 예 `"고유명사 사전"`, `"주연"` |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `dictionary_entries_project_name_idx(project_id, normalized_name)`, `dictionary_entries_aliases_gin USING gin (normalized_aliases)`, `dictionary_entries_name_trgm USING gin (normalized_name gin_trgm_ops)`, `dictionary_entries_desc_trgm USING gin (description gin_trgm_ops)`, `dictionary_entries_source_idx(project_id, source_document_type)`.
- CHECK:
  - `dictionary_entries_source_document_type_ck`: `source_document_type IN ('worldbuilding','characters')`
  - `dictionary_entries_role_ck`: `role IS NULL OR (kind = 'person' AND source_document_type = 'characters')`
  - `dictionary_entries_name_len_ck`: `char_length(name) BETWEEN 1 AND 100`(설명 열 상한, D-412), `dictionary_entries_description_len_ck`: `char_length(description) <= 2000`
  - `dictionary_entries_aliases_ck`: `cardinality(aliases) <= 20`, `dictionary_entries_normalized_aliases_ck`: `cardinality(aliases) = cardinality(normalized_aliases)`
- 갱신 규칙: ②(또는 ③) TD-11 트랜잭션에서 `DELETE WHERE project_id = ? AND source_document_type = ?` → 새 승인본 파싱 결과 INSERT. 같은 `normalized_name`이 ②③에 함께 있어도 둘 다 둔다(유일 제약 없음, 03 FR-160).

### 5.9 `episodes`
`Episode`. 상태 행(`pending`만 DELETE 가능).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `number` | integer | N | — | 1부터. URL의 `episodeNumber` |
| `status` | `episode_status` | N | `'pending'` | |
| `pre_job_status` | `episode_status` | Y | null | 본문 생성 진입 전 상태(TE-07·08), 실패 시 복귀처(TE-10) |
| `current_beats_version_id` | uuid | Y | null | 현재 비트 버전. 복합 FK `(current_beats_version_id, id) → episode_beats_versions(id, episode_id)` RESTRICT |
| `current_version_id` | uuid | Y | null | 현재 본문 버전. 복합 FK `(current_version_id, id) → episode_versions(id, episode_id)` RESTRICT |
| `locked_version_id` | uuid | Y | null | 확정본. 복합 FK `(locked_version_id, id) → episode_versions(id, episode_id)` RESTRICT |
| `locked_at` | timestamptz | Y | null | 확정 시각(TE-17) |
| `reset_reason` | jsonb | Y | null | 04 FR-270 `{ reason: "basis_changed", documents: ["worldbuilding"], at }`. 다음 비트 승인(TE-06)에서 null |
| `discarded_at` | timestamptz | Y | null | TE-19 시각 |
| `discarded_by_plan_revision_id` | uuid | Y | null | FK `plan_revisions(id)` RESTRICT(T-104가 추가, 1.4·D-435). TE-19를 일으킨 조정 |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | |

- 키·인덱스:
  - `episodes_project_number_active_uq UNIQUE(project_id, number) WHERE status <> 'discarded'`(02 TE-19, 05 AC-362-2: 같은 번호의 `discarded` 행과 활성 행 공존 허용)
  - `episodes_one_in_progress_uq UNIQUE(project_id) WHERE status NOT IN ('pending','locked','discarded')`(02 5.1 "진행 중 회차는 프로젝트에 최대 1개"를 DB로 강제)
  - `episodes_project_status_idx(project_id, status)`(`locked_count`, `G-NO-EPISODE-JOB`)
  - `episodes_project_number_idx(project_id, number)`(목록 페이지, 폐기 포함 조회)
- CHECK:
  - `episodes_number_ck`: `number >= 1`
  - `episodes_locked_ck`: `(status = 'locked') = (locked_at IS NOT NULL AND locked_version_id IS NOT NULL)`
  - `episodes_locked_current_ck`: `status <> 'locked' OR locked_version_id = current_version_id`
  - `episodes_generating_ck`: `(status = 'generating') = (pre_job_status IS NOT NULL)`, `episodes_pre_job_status_ck`: `pre_job_status IS NULL OR pre_job_status IN ('beats_approved','in_review','editing','blocked')`
  - `episodes_discarded_ck`: `(status = 'discarded') = (discarded_at IS NOT NULL)`
  - `episodes_pending_versions_ck`: `status <> 'pending' OR (current_beats_version_id IS NULL AND current_version_id IS NULL)`
  - `episodes_beats_required_ck`: `status = 'pending' OR current_beats_version_id IS NOT NULL`
  - `episodes_current_version_required_ck`: `status NOT IN ('checking','in_review','editing','blocked','locked') OR current_version_id IS NOT NULL`
- 트리거: `episodes_delete_guard`(9.3) — `OLD.status <> 'pending'`이면 DELETE 거절.
- 회차 제목은 저장하지 않는다(⑤ 승인본에서 파싱, 04 FR-201).

### 5.10 `episode_beats_versions`
비트 버전(`EpisodeBeatsVersion`, 04 FR-210, D-60). append-only.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `episode_id` | uuid | N | — | FK `episodes` RESTRICT |
| `version_no` | integer | N | — | 회차별 1부터 |
| `beats` | jsonb | N | — | 04 FR-210 비트 배열(`index` 1..k 재부여, trim·NFC) |
| `beat_count` | smallint | N | — | `jsonb_array_length(beats)` |
| `content_hash` | text | N | — | `beats` 정규 JSON(RFC 8785) SHA-256(05 FR-370-3) |
| `created_by` | `created_by` | N | — | |
| `source` | `beats_version_source` | N | — | |
| `instruction` | text | Y | null | 0~4,000자 |
| `warnings` | jsonb | N | `'[]'` | `unknown_character`·`unknown_foreshadowing`·`dead_character`·`target_sum_mismatch`(04 FR-210) |
| `basis_snapshot` | jsonb | Y | null | AI 버전: `{ documents: { <type>: <approved_version_id> ×6 }, storyStateAsOf }`. 사람 버전: 직전 비트 버전 값 복사 |
| `job_id` | uuid | Y | null | FK `jobs` RESTRICT(T-104가 추가, 1.4·D-435) |
| `model` | text | Y | null | |
| `input_filter_result` | jsonb | Y | null | 06 FR-411 |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `episode_beats_versions_ep_no_uq UNIQUE(episode_id, version_no)`, `episode_beats_versions_id_ep_uq UNIQUE(id, episode_id)`.
- CHECK:
  - `episode_beats_versions_beat_count_ck`: `beat_count BETWEEN 1 AND 10`, `episode_beats_versions_beats_ck`: `jsonb_typeof(beats) = 'array' AND jsonb_array_length(beats) = beat_count`
  - `episode_beats_versions_ai_created_by_ck`: `source <> 'ai_generate' OR created_by = 'ai'`, `episode_beats_versions_job_id_ck`: `source <> 'ai_generate' OR job_id IS NOT NULL`, `episode_beats_versions_human_created_by_ck`: `source <> 'human_edit' OR created_by = 'human'`
  - `episode_beats_versions_hash_ck`: `content_hash ~ '^[0-9a-f]{64}$'`, `episode_beats_versions_instruction_len_ck`: `char_length(instruction) <= 4000`, `episode_beats_versions_version_no_ck`: `version_no >= 1`(1.1 공통 규칙·설명 열 상한, D-412·D-436)
  - 3~6개 조건은 저장 제약이 아니다(`G-BEATS`가 승인·생성에서 검사, 04 FR-210).
- 트리거: `forbid_update_delete`.

### 5.11 `episode_versions`
본문 버전(`EpisodeVersion`, 04 FR-222, D-61). append-only.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `episode_id` | uuid | N | — | FK `episodes` RESTRICT |
| `version_no` | integer | N | — | 회차별 1부터 |
| `beats_version_id` | uuid | N | — | 복합 FK `(beats_version_id, episode_id) → episode_beats_versions(id, episode_id)` RESTRICT |
| `segments` | text[] | N | — | 비트 구간 배열, 길이 = 근거 비트 버전 `beat_count` |
| `body` | text | N | — | `segments.join("\n\n")`. 앱의 `joinSegments()` 한 곳에서만 만든다(D-97) |
| `content_hash` | text | N | — | `body` UTF-8 SHA-256 |
| `char_count` | integer | N | — | `countChars(body)` = 구간 `char_count` 합 |
| `segment_char_counts` | integer[] | N | — | 구간별 `char_count` |
| `length_result` | jsonb | N | — | 04 FR-231 결과 객체(저장 시점 계산: AI 버전은 payload 분량 설정, 사람·되돌리기 버전은 그 시점 프로젝트 설정) |
| `created_by` | `created_by` | N | — | 되돌리기는 원본 값 복사 |
| `source` | `episode_version_source` | N | — | |
| `beat_index` | smallint | Y | null | `ai_regenerate_beat`의 k(1부터) |
| `instruction` | text | Y | null | 0~4,000자 |
| `beat_targets` | integer[] | Y | null | 비트별 목표 분량(04 FR-220). AI 버전만 |
| `basis_snapshot` | jsonb | Y | null | `{ documents: {…×6}, storyStateAsOf }`. AI 버전은 payload, 사람·되돌리기는 직전 현재 버전 값 복사 |
| `context_manifest` | jsonb | Y | null | 04 FR-221 `{ items[], reductions[], inputTokens }`. AI 버전만 |
| `length_adjustments` | jsonb | Y | null | 04 FR-232 `{ initialCharCount, attempts[] }`. AI 버전만 |
| `reverted_from_version_id` | uuid | Y | null | FK `episode_versions(id)` RESTRICT |
| `job_id` | uuid | Y | null | FK `jobs` RESTRICT(T-104가 추가, 1.4·D-435) |
| `model` | text | Y | null | |
| `input_filter_result` | jsonb | Y | null | 06 FR-411 |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `episode_versions_ep_no_uq UNIQUE(episode_id, version_no)`, `episode_versions_id_ep_uq UNIQUE(id, episode_id)`, `episode_versions_hash_idx(episode_id, content_hash)`.
- CHECK:
  - `episode_versions_body_len_ck`: `char_length(body) <= 30000`, `episode_versions_version_no_ck`: `version_no >= 1`
  - `episode_versions_segments_ck`: `cardinality(segments) BETWEEN 1 AND 10`, `episode_versions_segment_char_counts_ck`: `cardinality(segments) = cardinality(segment_char_counts)`
  - `episode_versions_beat_index_ck`: `(source = 'ai_regenerate_beat') = (beat_index IS NOT NULL)`, `episode_versions_beat_index_range_ck`: `beat_index IS NULL OR beat_index BETWEEN 1 AND cardinality(segments)`
  - `episode_versions_revert_ck`: `(source = 'revert') = (reverted_from_version_id IS NOT NULL)`
  - `episode_versions_ai_created_by_ck`: `source NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR created_by = 'ai'`, `episode_versions_job_id_ck`: `source NOT IN ('ai_generate','ai_regenerate_full','ai_regenerate_beat') OR job_id IS NOT NULL`, `episode_versions_human_created_by_ck`: `source <> 'human_edit' OR created_by = 'human'`
  - `episode_versions_hash_ck`: `content_hash ~ '^[0-9a-f]{64}$'`, `episode_versions_char_count_ck`: `char_count >= 0`, `episode_versions_instruction_len_ck`: `char_length(instruction) <= 4000`(1.1 공통 규칙·설명 열 상한, D-412·D-436)
- 구간 수 = 비트 수 검증은 `beat_count`가 다른 테이블에 있어 CHECK로 못 하므로 리포지토리 `insertEpisodeVersion()`이 INSERT 전에 검사한다(위반 = 프로그래머 오류 500).
- 트리거: `forbid_update_delete`.

### 5.12 `episode_chunks`
확정 회차 본문의 임베딩 청크. 파생 색인(06 FR-430 자체 생성물 후보).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `episode_id` | uuid | N | — | FK `episodes` RESTRICT |
| `episode_version_id` | uuid | N | — | FK `episode_versions` RESTRICT. 항상 확정본 |
| `episode_number` | integer | N | — | 비정규화(근거 표시용) |
| `chunk_index` | integer | N | — | |
| `segment_index` | smallint | N | — | 0부터 |
| `start_offset`, `end_offset` | integer | N | — | `body` 기준 `[start, end)` |
| `content` | text | N | — | 1~600자 |
| `embedding` | vector(384) | N | — | |
| `embedding_model` | text | N | — | |
| `created_at` | timestamptz | N | `now()` | |

- 청크 규칙: 비트 구간 단위, 600자 초과 시 5.7과 같은 경계 규칙.
- 키·인덱스: `episode_chunks_version_idx(episode_version_id, chunk_index)`, `episode_chunks_owner_idx(owner_id, project_id)`, `episode_chunks_embedding_hnsw USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 64)`.
- CHECK: `episode_chunks_content_len_ck`: `char_length(content) BETWEEN 1 AND 600`, `episode_chunks_offset_ck`: `start_offset >= 0 AND end_offset > start_offset`(5.7과 같음, D-436).
- 갱신 규칙: TE-17 커밋 후 `embedding_index` 작업이 1회 INSERT(확정본은 불변이라 재색인 없음). `discarded` 회차는 확정본이 없으므로 들어오지 않는다.

### 5.13 `consistency_check_results`
`ConsistencyCheckResult`(04 FR-234). 검사 1회 = 1행. append-only.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `episode_id` | uuid | N | — | FK `episodes` RESTRICT |
| `episode_version_id` | uuid | N | — | FK `episode_versions` RESTRICT |
| `job_id` | uuid | N | — | FK `jobs` RESTRICT(T-104가 추가, 1.4·D-435) |
| `status` | `consistency_status` | N | — | |
| `count_high`, `count_medium`, `count_low` | integer | N | 0 | 심각도별 지적 수(저장된 지적 기준) |
| `truncated` | boolean | N | false | 30건 초과로 잘렸는지 |
| `model` | text | N | — | |
| `story_state_as_of` | integer | N | — | 검사에 쓴 상태 기록 시점(0 = 파생값) |
| `findings` | jsonb | N | `'[]'` | `ConsistencyFinding[]`(04 FR-234 필드 그대로), 최대 30개 |
| `checked_at` | timestamptz | N | — | |
| `created_at` | timestamptz | N | `now()` | |

- 지적을 별도 테이블로 두지 않는 이유: 1회 최대 30건이고 항상 결과와 함께 읽으며, 집계는 KPI-6 1개뿐이다(1.2 기준, D-98). KPI-6 쿼리는 6.8.
- 키·인덱스: `consistency_results_version_idx(episode_version_id, created_at DESC)`, `consistency_results_project_idx(project_id, created_at)`.
- CHECK: `consistency_check_results_findings_ck`: `jsonb_typeof(findings) = 'array' AND jsonb_array_length(findings) <= 30`, `consistency_check_results_clean_ck`: `(status = 'clean') = (jsonb_array_length(findings) = 0)`, `consistency_check_results_counts_ck`: `count_high + count_medium + count_low = jsonb_array_length(findings)`, `consistency_check_results_story_state_as_of_ck`: `story_state_as_of >= 0`.
- 트리거: `forbid_update_delete`.

### 5.14 `episode_summaries`
`EpisodeSummary`(04 FR-252). append-only.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `episode_id` | uuid | N | — | FK `episodes` RESTRICT |
| `episode_number` | integer | N | — | 확정 당시 번호 |
| `episode_version_id` | uuid | N | — | FK `episode_versions` RESTRICT. = 회차 `locked_version_id` |
| `headline` | text | N | — | 1~80자 |
| `summary` | text | N | — | 300~600자 |
| `state_delta` | jsonb | N | — | 04 FR-252 형식, 직렬화 20,000자 이하 |
| `model` | text | N | — | |
| `job_id` | uuid | N | — | FK `jobs` RESTRICT(T-104가 추가, 1.4·D-435) |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `episode_summaries_episode_uq UNIQUE(episode_id)`, `episode_summaries_project_no_uq UNIQUE(project_id, episode_number)`(확정 회차 번호는 유일하고 폐기되지 않음).
- CHECK: `episode_summaries_headline_len_ck`: `char_length(headline) BETWEEN 1 AND 80`, `episode_summaries_summary_len_ck`: `char_length(summary) BETWEEN 300 AND 600`, `episode_summaries_state_delta_len_ck`: `char_length(state_delta::text) <= 20000`.
- 트리거: `forbid_update_delete`.

### 5.15 `story_states`
`StoryState`(04 FR-253, D-67). as_of별 불변 스냅샷. append-only. 저장 전략은 10장.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `as_of_episode` | integer | N | — | 반영된 마지막 확정 회차 번호(≥1). as_of 0은 저장하지 않음 |
| `source_summary_id` | uuid | N | — | FK `episode_summaries(id)` RESTRICT. 병합한 요약 |
| `characters` | jsonb | N | `'[]'` | 04 FR-253 인물 배열 |
| `facts` | jsonb | N | `'[]'` | 사실 배열 |
| `foreshadowing` | jsonb | N | `'[]'` | 떡밥 실제 처리 상태만(예정 회차·내용 없음) |
| `timeline` | jsonb | N | `'{}'` | `{ inStoryTime, lastElapsed }` |
| `last_fact_no` | integer | N | 0 | 지금까지 부여한 마지막 `K-` 번호(다음 번호 = +1) |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `story_states_project_asof_uq UNIQUE(project_id, as_of_episode)`(최신·특정 시점 조회 모두 이 인덱스), `story_states_summary_uq UNIQUE(source_summary_id)`.
- CHECK: `story_states_as_of_episode_ck`: `as_of_episode >= 1`, `story_states_last_fact_no_ck`: `last_fact_no >= 0`, `story_states_size_ck`: `char_length(characters::text) + char_length(facts::text) + char_length(foreshadowing::text) <= 1000000`(스냅샷 1행 최대 약 1MB, 10.3).
- 트리거: `forbid_update_delete`.

### 5.16 `plan_revisions`
`PlanRevision`(05 FR-350). 제한 갱신(9.2).

| 컬럼 | 타입 | NULL | 기본값 | 설명 | 변경 가능 |
|---|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK | 불가 |
| `owner_id` | uuid | N | — | FK `users` RESTRICT | 불가 |
| `project_id` | uuid | N | — | FK `projects` RESTRICT | 불가 |
| `status` | `plan_revision_status` | N | — | TP-00 `generating`, TP-05 `proposed` | 가능 |
| `kind` | `plan_revision_kind` | N | — | | 불가 |
| `old_total`, `new_total` | integer | N | — | 1~500, 서로 다름 | 불가 |
| `instruction` | text | Y | null | 조정 방향 메모 0~2,000자(05 FR-303) | 불가 |
| `locked_count_at_request` | integer | N | — | | 불가 |
| `locked_count_at_approval` | integer | Y | null | TP-03 | null → 값 1회 |
| `story_state_as_of` | integer | N | — | 미회수 떡밥 계산 시점(0 = 파생값) | 불가 |
| `basis_arc_version_id` | uuid | N | — | FK `document_versions` RESTRICT. 요청 시 ④ 승인본 | 불가 |
| `basis_outline_version_id` | uuid | N | — | FK `document_versions` RESTRICT. 요청 시 ⑤ 승인본 | 불가 |
| `diff` | jsonb | Y | null | `PlanRevisionDiff`(05 FR-350). TP-01·TP-05에서 기록 | null → 값 1회 |
| `selected_option_id` | text | Y | null | TP-03 | null → 값 1회 |
| `reverts_revision_id` | uuid | Y | null | FK `plan_revisions(id)` RESTRICT. 되돌리기만 | 불가 |
| `result_arc_version_id` | uuid | Y | null | FK `document_versions` RESTRICT. TD-11에서 기록 | null → 값 1회 |
| `result_outline_version_id` | uuid | Y | null | FK `document_versions` RESTRICT | null → 값 1회 |
| `job_id` | uuid | Y | null | FK `jobs` RESTRICT. 되돌리기는 null | 불가(생성 시 기록) |
| `model` | text | Y | null | TP-01 | null → 값 1회 |
| `input_filter_result` | jsonb | Y | null | 06 FR-411 | null → 값 1회 |
| `failure` | jsonb | Y | null | `{ code, message }` TP-02 | null → 값 1회 |
| `approved_at`, `rejected_at`, `failed_at` | timestamptz | Y | null | 전이 시각 | null → 값 1회 |
| `created_at` | timestamptz | N | `now()` | | 불가 |
| `updated_at` | timestamptz | N | `now()` | | 가능 |

- 키·인덱스:
  - `plan_revisions_one_open_uq UNIQUE(project_id) WHERE status IN ('generating','proposed')`(02 7.1 "진행 중 조정 최대 1건")
  - `plan_revisions_project_idx(project_id, created_at DESC)`(이력 목록 05 FR-351)
  - `plan_revisions_latest_approved_idx(project_id, approved_at DESC) WHERE status = 'approved'`(되돌리기 대상 05 FR-360)
- CHECK:
  - `plan_revisions_totals_ck`: `old_total BETWEEN 1 AND 500 AND new_total BETWEEN 1 AND 500 AND old_total <> new_total`
  - `plan_revisions_kind_ck`: `kind = CASE WHEN new_total > old_total THEN 'extend'::plan_revision_kind ELSE 'shrink'::plan_revision_kind END`
  - `plan_revisions_locked_request_ck`: `new_total >= locked_count_at_request`, `plan_revisions_locked_approval_ck`: `locked_count_at_approval IS NULL OR new_total >= locked_count_at_approval`
  - `plan_revisions_approved_ck`: `(status = 'approved') = (approved_at IS NOT NULL)`, `plan_revisions_rejected_ck`: `(status = 'rejected') = (rejected_at IS NOT NULL)`, `plan_revisions_failed_ck`: `(status = 'failed') = (failed_at IS NOT NULL AND failure IS NOT NULL)`
  - `plan_revisions_diff_ck`: `status = 'generating' OR status = 'failed' OR diff IS NOT NULL`
  - `plan_revisions_revert_job_ck`: `reverts_revision_id IS NULL OR job_id IS NULL`
  - `plan_revisions_instruction_len_ck`: `char_length(instruction) <= 2000`(설명 열 상한, D-412·D-546)
- 트리거: `plan_revisions_guard`(9.2).

### 5.17 `approvals`
`Approval`(02 6.4). append-only + 승인 게이트 트리거(9.4).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `target_type` | `approval_target` | N | — | |
| `decision` | `approval_decision` | N | — | |
| `approver_id` | uuid | N | — | FK `users` RESTRICT. MVP = 소유자(D-06) |
| `reason` | text | Y | null | trim 후 저장, 빈 문자열은 null, 최대 2,000자 |
| `copyright_report_id` | uuid | Y | null | FK `copyright_reports` RESTRICT |
| `document_id` | uuid | Y | null | FK `documents` RESTRICT |
| `document_version_id` | uuid | Y | null | FK `document_versions` RESTRICT. 승인·수정 요청 당시 현재 버전 |
| `episode_id` | uuid | Y | null | FK `episodes` RESTRICT |
| `episode_beats_version_id` | uuid | Y | null | FK `episode_beats_versions` RESTRICT |
| `episode_version_id` | uuid | Y | null | FK `episode_versions` RESTRICT. 확정한 버전 |
| `plan_revision_id` | uuid | Y | null | FK `plan_revisions` RESTRICT |
| `created_at` | timestamptz | N | `now()` | |

- 03 인계의 `Approval.version_id`는 대상별 FK 3개(`document_version_id`·`episode_beats_version_id`·`episode_version_id`)로 둔다. API는 `versionId` 하나로 합친다.
- 키·인덱스: `approvals_project_idx(project_id, created_at DESC)`(검토 기록 승인 이력), `approvals_document_idx(document_id, created_at DESC)`(03 FR-132), `approvals_report_idx(copyright_report_id)`(보고서 → 승인 결합), `approvals_episode_lock_uq UNIQUE(episode_id) WHERE target_type = 'episode'`(확정은 1회), `approvals_plan_revision_uq UNIQUE(plan_revision_id) WHERE target_type = 'plan_revision'`(조정과 1:1, 05 FR-350).
- CHECK(02 6.4 표를 그대로 옮김):
  - `approvals_document_ck`: `target_type <> 'document' OR (decision IN ('approve','request_changes') AND document_id IS NOT NULL AND document_version_id IS NOT NULL AND episode_id IS NULL AND plan_revision_id IS NULL)`
  - `approvals_document_report_ck`: `target_type <> 'document' OR decision <> 'approve' OR copyright_report_id IS NOT NULL`
  - `approvals_episode_beats_ck`: `target_type <> 'episode_beats' OR (decision = 'approve' AND episode_id IS NOT NULL AND episode_beats_version_id IS NOT NULL AND copyright_report_id IS NULL)`
  - `approvals_episode_ck`: `target_type <> 'episode' OR (decision = 'approve' AND episode_id IS NOT NULL AND episode_version_id IS NOT NULL AND copyright_report_id IS NOT NULL)`
  - `approvals_plan_revision_ck`: `target_type <> 'plan_revision' OR (decision IN ('approve','reject') AND plan_revision_id IS NOT NULL AND copyright_report_id IS NULL)`
  - `approvals_reason_len_ck`: `reason IS NULL OR char_length(reason) BETWEEN 1 AND 2000`
- 트리거: `forbid_update_delete`, `approvals_gate_check`(BEFORE INSERT, 9.4).

### 5.18 `copyright_reports`
`CopyrightReport`(06 FR-470). append-only + 해시 체인.

| 컬럼 | 타입 | NULL | 기본값 | 설명(06 FR-470 필드) |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `target_type` | `copyright_target_type` | N | — | |
| `document_id` | uuid | Y | null | FK `documents` RESTRICT |
| `document_type` | `document_type` | Y | null | 비정규화(`subjectKind`, 필터) |
| `document_version_id` | uuid | Y | null | FK `document_versions` RESTRICT |
| `episode_id` | uuid | Y | null | FK `episodes` RESTRICT |
| `episode_number` | integer | Y | null | 비정규화(필터 `episodeFrom~To`) |
| `episode_version_id` | uuid | Y | null | FK `episode_versions` RESTRICT |
| `project_settings_revision_id` | uuid | Y | null | FK `project_settings_revisions` RESTRICT. `project_input`만 |
| `version_no` | integer | N | — | 검사 버전 번호(프로젝트 입력은 `rev`) |
| `content_hash` | text | N | — | 검사 버전 내용 해시(프로젝트 입력은 `input_hash`). 차단 해시 판정 원천(6.5) |
| `authorship` | jsonb | Y | null | `{ createdBy, source, revertedFrom }`(프로젝트 입력은 null) |
| `verdict` | `copyright_verdict` | N | — | 최종 판정 |
| `items` | jsonb | N | — | 항목 결과 6개, `itemCode` 순서 고정(06 FR-470) |
| `finding_count_block`, `finding_count_warn`, `finding_count_note` | integer | N | 0 | |
| `check_started_at`, `check_completed_at` | timestamptz | N | — | 검사 시각 |
| `engine` | jsonb | N | — | 모델 버전 등 |
| `settings_snapshot` | jsonb | N | — | 판정 기준(검사 등록 시 고정) |
| `corpus_snapshot` | jsonb | N | — | 텍스트 유사도 비교 규모 |
| `external_plagiarism` | jsonb | N | `'{"status":"not_checked","provider":"none"}'` | 06 FR-492 |
| `job_id` | uuid | N | — | FK `jobs` RESTRICT |
| `duration_ms` | integer | N | — | ≥ 0 |
| `disclaimer_version` | text | N | — | 예 `"2026-12-28"` |
| `report_hash` | text | N | — | 9.5 |
| `prev_report_hash` | text | Y | null | 같은 프로젝트 직전 보고서 해시(첫 보고서 null) |
| `created_at` | timestamptz | N | `now()` | |

- API의 `targetId`·`versionId`·`subjectKind`는 위 컬럼에서 파생한다(`targetId` = `document_id ?? episode_id ?? project_id`)(D-103).
- 키·인덱스:
  - `copyright_reports_doc_version_idx(document_version_id, created_at DESC, id DESC)`(`G-REPORT` 최신 보고서, 6.4)
  - `copyright_reports_ep_version_idx(episode_version_id, created_at DESC, id DESC)`
  - `copyright_reports_doc_block_idx(document_id, content_hash) WHERE verdict = 'block'`, `copyright_reports_ep_block_idx(episode_id, content_hash) WHERE verdict = 'block'`(`G-NOT-BLOCKED-HASH`, 6.5)
  - `copyright_reports_project_idx(project_id, created_at DESC, id DESC)`(검토 기록 목록·커서)
  - `copyright_reports_filter_idx(project_id, target_type, verdict, created_at DESC)`, `copyright_reports_doc_type_idx(project_id, document_type) WHERE document_type IS NOT NULL`, `copyright_reports_ep_no_idx(project_id, episode_number) WHERE episode_number IS NOT NULL`
  - `copyright_reports_input_idx(project_settings_revision_id, created_at DESC) WHERE target_type = 'project_input'`
  - 해시 체인: `copyright_reports_report_hash_uq UNIQUE(report_hash)`, `copyright_reports_chain_head_uq UNIQUE(project_id) WHERE prev_report_hash IS NULL`(프로젝트당 첫 보고서 1개), `copyright_reports_chain_prev_uq UNIQUE(prev_report_hash) WHERE prev_report_hash IS NOT NULL`(체인 분기 금지)
- CHECK:
  - `copyright_reports_document_ck`: `target_type <> 'document' OR (document_id IS NOT NULL AND document_type IS NOT NULL AND document_version_id IS NOT NULL AND episode_id IS NULL AND project_settings_revision_id IS NULL)`
  - `copyright_reports_episode_ck`: `target_type <> 'episode' OR (episode_id IS NOT NULL AND episode_number IS NOT NULL AND episode_version_id IS NOT NULL AND document_id IS NULL AND project_settings_revision_id IS NULL)`
  - `copyright_reports_project_input_ck`: `target_type <> 'project_input' OR (project_settings_revision_id IS NOT NULL AND document_id IS NULL AND episode_id IS NULL)`
  - `copyright_reports_items_ck`: `jsonb_typeof(items) = 'array' AND jsonb_array_length(items) = 6`
  - `copyright_reports_check_time_ck`: `check_completed_at >= check_started_at`, `copyright_reports_duration_ck`: `duration_ms >= 0`
  - `copyright_reports_block_count_ck`: `verdict <> 'block' OR finding_count_block >= 1`
  - `copyright_reports_content_hash_ck`: `content_hash ~ '^[0-9a-f]{64}$'`, `copyright_reports_report_hash_ck`: `report_hash ~ '^[0-9a-f]{64}$'`, `copyright_reports_prev_report_hash_ck`: `prev_report_hash ~ '^[0-9a-f]{64}$'`(NULL이면 통과)(1.1 해시 규칙, D-412·D-546)
- 트리거: `forbid_update_delete`.

### 5.19 `copyright_findings`
`CopyrightFinding`(06 FR-470). append-only. 보고서와 같은 트랜잭션에서 INSERT.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `report_id` | uuid | N | — | FK `copyright_reports` RESTRICT |
| `item_code` | `copyright_item_code` | N | — | |
| `ordinal` | integer | N | — | 보고서 안 순서(0부터). 해시 직렬화 순서 |
| `verdict` | `copyright_verdict` | N | — | `pass` = note |
| `span_start`, `span_end` | integer | Y | null | 대상 텍스트 코드포인트 `[start, end)`. 위치 못 찾으면 null |
| `segment_index`, `segment_start`, `segment_end` | integer | Y | null | 회차만(06 FR-403) |
| `section` | text | Y | null | 문서만, 속한 H2 제목 |
| `field` | text | Y | null | 프로젝트 입력만(`title`·`keywords`·`forbiddenElements`·`ideaMemo`) |
| `excerpt` | text | Y | null | ≤ 200자 |
| `unlocated` | boolean | N | false | |
| `occurrences` | integer | N | 1 | |
| `evidence` | text | N | — | ≤ 1,000자, 규칙 ID 포함 |
| `comparison` | jsonb | Y | null | 비교 대상 `{ sourceType, title, creator?, medium?, year?, url?, snippet?, sourceRef? }` |
| `details` | jsonb | N | `'{}'` | 항목별 구조화 필드 |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `copyright_findings_report_uq UNIQUE(report_id, ordinal)`, `copyright_findings_project_item_idx(project_id, item_code, verdict)`.
- CHECK: `copyright_findings_span_pair_ck`: `(span_start IS NULL) = (span_end IS NULL)`, `copyright_findings_span_order_ck`: `span_start IS NULL OR span_end > span_start`, `copyright_findings_unlocated_ck`: `unlocated = (span_start IS NULL)`, `copyright_findings_excerpt_len_ck`: `char_length(excerpt) <= 200`, `copyright_findings_evidence_len_ck`: `char_length(evidence) BETWEEN 1 AND 1000`, `copyright_findings_occurrences_ck`: `occurrences >= 1`.
- 트리거: `forbid_update_delete`.

### 5.20 `copyright_settings_history`
텍스트 유사도 기준값 변경 이력(06 FR-442, D-85). append-only.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `warn_before`, `block_before` | integer | N | — | 변경 전 값 |
| `warn_after`, `block_after` | integer | N | — | 변경 후 값 |
| `changed_by` | uuid | N | — | FK `users` RESTRICT |
| `changed_at` | timestamptz | N | `now()` | |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `copyright_settings_history_project_idx(project_id, changed_at DESC)`.
- CHECK: `copyright_settings_history_after_range_ck`: `warn_after BETWEEN 20 AND 200 AND block_after BETWEEN 21 AND 1000 AND warn_after < block_after`, `copyright_settings_history_changed_ck`: `(warn_before, block_before) <> (warn_after, block_after)`(PG는 `warn_before <> warn_after OR block_before <> block_after`로 펼쳐 저장한다. 네 컬럼이 NOT NULL이라 의미가 같다, D-562).
- 트리거: `forbid_update_delete`.

### 5.21 `text_index_sources`
shingle 색인에 들어간 출처 버전 목록(06 FR-440). 파생 색인. 코퍼스 범위·`corpusSnapshot` 계산·재색인 삭제의 기준.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `source_version_id` | uuid | N | — | PK. `document_versions.id` 또는 `episode_versions.id` |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `source_type` | `text_source_type` | N | — | |
| `document_id` | uuid | Y | null | FK `documents` RESTRICT. 문서만 |
| `episode_id` | uuid | Y | null | FK `episodes` RESTRICT. 회차만 |
| `shingle_count` | integer | N | — | |
| `normalizer_version` | text | N | — | `normalize.ts`의 버전 상수. 바뀌면 전체 재색인 |
| `indexed_at` | timestamptz | N | `now()` | |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: PK `(source_version_id)`, `text_index_sources_owner_idx(owner_id, project_id, source_type)`, `text_index_sources_document_idx(document_id)`.
- CHECK: `text_index_sources_document_ck`: `(source_type = 'document') = (document_id IS NOT NULL)`, `text_index_sources_episode_ck`: `(source_type = 'episode') = (episode_id IS NOT NULL)`.
- 갱신 규칙: `text_index` 작업이 새 승인본(또는 확정본)을 INSERT하고, 문서면 같은 트랜잭션에서 `DELETE FROM text_index_sources WHERE document_id = ? AND source_version_id <> ?`(→ shingle CASCADE).

### 5.22 `text_shingles`
20자 shingle 해시 색인(06 FR-440, ADR-08, D-29). 파생 색인. 행 수가 많아 uuid PK 대신 복합 PK를 쓴다(D-99).

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `source_version_id` | uuid | N | — | PK(1). FK `text_index_sources(source_version_id)` **ON DELETE CASCADE** |
| `normalized_offset` | integer | N | — | PK(2). 정규화 텍스트 안 shingle 시작 위치 |
| `owner_id` | uuid | N | — | 코퍼스 범위 필터(같은 소유자). FK `users` RESTRICT |
| `project_id` | uuid | N | — | 같은/다른 프로젝트 구분 |
| `source_type` | `text_source_type` | N | — | |
| `hash` | bigint | N | — | xxHash64 값을 signed 64비트로 재해석해 저장(D-99) |

- `created_at`이 없는 이유: 파생 행이고 `text_index_sources.indexed_at`이 같은 정보를 가진다(1.1 공통 컬럼 예외, D-99).
- 키·인덱스: PK `(source_version_id, normalized_offset)`, `text_shingles_lookup_idx(owner_id, hash) INCLUDE (project_id, source_type, source_version_id, normalized_offset)`(06 FR-441 2단계 조회를 인덱스만으로 처리). drizzle-orm index 빌더에 `INCLUDE`가 없어 이 인덱스는 Drizzle 스키마에 두지 않고 custom 마이그레이션 `0004_copyright_jobs_extras.sql`이 만든다(12.3, D-544).
- FK: `source_version_id → text_index_sources` CASCADE(1.4), `owner_id → users` RESTRICT. `project_id`는 FK를 두지 않는다(파생 대량 행이고 부모 `text_index_sources.project_id`가 FK를 가진다, D-547).
- 행 수 기준: 출처 1개당 정규화 길이 − 19행. 용량은 11장.

### 5.23 `proper_noun_search_cache`
고유명사 웹 검색 결과 캐시(06 FR-421). 파생 캐시.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT. 캐시도 소유자별(다중 사용자 시 검색 이력 노출 방지) |
| `provider` | text | N | — | `WebSearchProvider.name`(예 `claude`) |
| `normalized_name` | text | N | — | |
| `query` | text | N | — | 실제 질의 문자열 |
| `results` | jsonb | N | — | `WebSearchHit[]`(title·url·snippet) |
| `fetched_at` | timestamptz | N | — | |
| `expires_at` | timestamptz | N | — | `fetched_at + COPYRIGHT_SEARCH_CACHE_DAYS`(기본 30일) |
| `created_at` | timestamptz | N | `now()` | |

- 키·인덱스: `proper_noun_cache_uq UNIQUE(owner_id, provider, normalized_name, query)`, `proper_noun_cache_expires_idx(expires_at)`.
- 갱신 규칙: 만료 후 재검색하면 `INSERT … ON CONFLICT (owner_id, provider, normalized_name, query) DO UPDATE SET results, fetched_at, expires_at`. 만료 행은 reconciler가 하루 1회 삭제. `COPYRIGHT_SEARCH_CACHE_DAYS = 0`이면 읽지도 쓰지도 않는다.

### 5.24 `jobs`
작업 추적(`01-architecture` 5.3, 02 1.1). 운영 행. `id` = BullMQ `jobId`.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `type` | `job_type` | N | — | |
| `queue` | `job_queue` | N | — | type에서 결정(CHECK) |
| `status` | `job_status` | N | `'queued'` | |
| `target_type` | `job_target_type` | N | — | 다형 대상(FK 없음, D-96) |
| `target_id` | uuid | N | — | |
| `parent_job_id` | uuid | Y | null | FK `jobs(id)` RESTRICT. 예 `state_extraction` → `episode_summary` |
| `payload` | jsonb | N | — | `src/server/jobs/payloads.ts` 스키마. 근거 버전 맵·`settingsSnapshot`·`avoidReportId`·`planRevisionId` 등 등록 시 고정값 |
| `attempts_made` | integer | N | 0 | BullMQ 시도 횟수 미러 |
| `progress` | jsonb | Y | null | 마지막 진행 `{ stage, done?, total?, percent, outputChars?, item? }`(`percent`는 계산할 수 없는 단계면 null, `item`은 저작권 검사 항목 코드, 08 5.4·09 6.1, D-379) |
| `result` | jsonb | Y | null | 성공 결과 `{ versionId?, reportId?, warning?, genreTemplateVersion?, promptVersion?, notes: string[] }`. `notes`는 LLM 출력 AI 메모(최대 5개, 호출 순 병합, 없으면 `[]`, 10 1.4.3·D-137) |
| `error` | jsonb | Y | null | `{ code, message, item?, cause? }`(예 `CONTEXT_TOO_LARGE`, `CHECK_INCOMPLETE`, 06 FR-402 `item`·`cause`) |
| `usage` | jsonb | Y | null | 작업 단위 LLM 사용량(09 11.2, D-126). 아래 형식. 성공·실패·취소·타임아웃 모두 저장 |
| `cancel_requested_at` | timestamptz | Y | null | 취소 요청 시각(워커가 확인 후 `canceled`) |
| `started_at` | timestamptz | Y | null | |
| `finished_at` | timestamptz | Y | null | |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | |

- **대상 규칙**(D-96): `document_generation`→`document`, `copyright_check`→`document`|`episode`, `beat_generation`·`episode_generation`·`consistency_check`·`episode_summary`·`state_extraction`→`episode`, `plan_revision`→`plan_revision`, `input_filter`·`review_log_export`→`project`, `text_index`·`embedding_index`→`document_version`|`episode_version`. 색인 작업은 버전을 대상으로 하므로 문서·회차의 `G-NOJOB`(02 1.4 "대상에 활성 작업이 없다")에 걸리지 않는다.
- 키·인덱스:
  - `jobs_active_target_uq UNIQUE(target_type, target_id) WHERE status IN ('queued','running') AND type IN ('document_generation','beat_generation','episode_generation','copyright_check','plan_revision')`(02 1.1 "대상 1개에 활성 작업 최대 1개"를 DB로 강제. 회차 `consistency_check`는 같은 트랜잭션의 `copyright_check`와 짝으로만 생기므로 제외한다)
  - `jobs_target_active_idx(target_type, target_id) WHERE status IN ('queued','running')`(`G-NOJOB` 조회)
  - `jobs_project_active_idx(project_id) WHERE status IN ('queued','running')`(보관 가드 03 FR-108, 보드·목록 표시)
  - `jobs_reconcile_idx(created_at) WHERE status = 'queued'`(60초 reconciler, `01-architecture` 2.3)
  - `jobs_running_idx(started_at) WHERE status = 'running'`(타임아웃 처리, 02 8장)
  - `jobs_project_created_idx(project_id, created_at DESC)`
- CHECK:
  - `jobs_queue_ck`: `queue = CASE WHEN type IN ('document_generation','beat_generation','episode_generation','plan_revision') THEN 'generation'::job_queue WHEN type IN ('copyright_check','consistency_check','input_filter') THEN 'check'::job_queue ELSE 'maintenance'::job_queue END`
  - `jobs_target_ck`: 대상 규칙을 같은 CASE 형식으로 1개 CHECK(`CASE WHEN type = 'document_generation' THEN target_type = 'document' WHEN … ELSE false END`, D-555)
  - `jobs_finished_ck`: `(status IN ('succeeded','failed','canceled')) = (finished_at IS NOT NULL)`, `jobs_started_ck`: `status = 'queued' OR started_at IS NOT NULL OR status = 'canceled'`
  - `jobs_error_ck`: `status <> 'failed' OR error IS NOT NULL`
- `usage` 형식(09 11.2가 원본):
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
  - `inputTokens`는 캐시되지 않은 입력만, `cacheWriteTokens` = `cacheWrite5mTokens` + `cacheWrite1hTokens`. `costEstimateUsd`는 `src/server/llm/pricing.ts`(`PRICING_VERSION`)로 계산한 기록 시점 추정값이며, 가격표에 없는 모델이면 null + `llm.pricing_unknown_model` warn(09 11.2).
  - `byModel.<model>.longContext`(선택): 장문 단가를 적용한 호출분(Haiku 요청 입력 합 100K 토큰 초과)의 `{ calls, inputTokens, outputTokens, cacheReadTokens, cacheWrite5mTokens, cacheWrite1hTokens }`. 모델 합에 포함된 부분집합이고 장문 호출이 없으면 생략한다(09 11.2, D-399). TS 타입은 `JobUsageLongContext`다.
  - TS 타입 `JobUsage`·`JobResult`는 `json-types.ts`(12.1)에 둔다. 두 필드 모두 jsonb 키 추가라 마이그레이션이 필요 없다.
- 보존: 작업 행은 지우지 않는다(버전·보고서가 `job_id`로 참조). 용량은 11장.

### 5.25 `review_log_exports`
검토 기록 내보내기 파일(06 FR-481, D-88). 운영 행.

| 컬럼 | 타입 | NULL | 기본값 | 설명 |
|---|---|---|---|---|
| `id` | uuid | N | (앱) | PK. `exportId` |
| `owner_id` | uuid | N | — | FK `users` RESTRICT |
| `project_id` | uuid | N | — | FK `projects` RESTRICT |
| `job_id` | uuid | N | — | FK `jobs` RESTRICT |
| `format` | `export_format` | N | — | |
| `filters` | jsonb | N | `'{}'` | 06 FR-480 필터 |
| `include_content` | boolean | N | false | |
| `status` | `export_status` | N | `'pending'` | |
| `file_name` | text | Y | null | `nowrite-review-log-{projectId}-{YYYYMMDDHHmmss}.json\|zip` |
| `file_path` | text | Y | null | 서버 파일 경로(저장 디렉터리는 Step 10) |
| `sha256` | text | Y | null | 파일 해시 |
| `bytes` | bigint | Y | null | ≤ 200MB |
| `counts` | jsonb | Y | null | 매니페스트 `counts` |
| `completed_at` | timestamptz | Y | null | |
| `expires_at` | timestamptz | Y | null | `completed_at + 24시간` |
| `file_deleted_at` | timestamptz | Y | null | 정리 작업이 파일을 지운 시각 |
| `created_at` | timestamptz | N | `now()` | |
| `updated_at` | timestamptz | N | `now()` | |

- 키·인덱스: `review_log_exports_project_idx(project_id, created_at DESC)`, `review_log_exports_expiry_idx(expires_at) WHERE file_deleted_at IS NULL`.
- CHECK: `review_log_exports_ready_ck`: `(status = 'ready') = (file_path IS NOT NULL AND sha256 IS NOT NULL AND completed_at IS NOT NULL AND expires_at IS NOT NULL)`, `review_log_exports_bytes_ck`: `bytes IS NULL OR bytes <= 209715200`, `review_log_exports_sha256_ck`: `sha256 ~ '^[0-9a-f]{64}$'`(1.1 해시 규칙, D-412·D-546).
- 다운로드 판정: `status = 'ready' AND now() < expires_at AND file_deleted_at IS NULL` → 200, 만료 → 410 `EXPORT_EXPIRED`.

---

## 6. 상태 판정·가드에 쓰는 조회

모든 쿼리는 트랜잭션 시작 시 `SELECT … FROM projects WHERE id = :pid AND owner_id = :owner FOR UPDATE`(02 1.2-2) 뒤에 실행한다.

### 6.1 활성 작업(`G-NOJOB`, 02 1.4)
```sql
SELECT EXISTS (SELECT 1 FROM jobs
  WHERE target_type = :targetType AND target_id = :targetId AND status IN ('queued','running'));
```
문서 대상은 `target_type = 'document'`, 회차 대상은 `'episode'`. 인덱스 `jobs_target_active_idx`.

### 6.2 집필 게이트(02 4.1, 03 FR-151)
```sql
SELECT count(*) FILTER (WHERE status = 'approved') = 6 AS open,
       array_agg(type || ':' || status) FILTER (WHERE status <> 'approved') AS blocking
FROM documents WHERE project_id = :pid;
```

### 6.3 확정 회차 수·`G-ORDER`·`G-NO-EPISODE-JOB`
```sql
-- locked_count
SELECT count(*) FROM episodes WHERE project_id = :pid AND status = 'locked';
-- G-ORDER (n > 1)
SELECT status = 'locked' FROM episodes WHERE project_id = :pid AND number = :n - 1 AND status <> 'discarded';
-- G-NO-EPISODE-JOB
SELECT EXISTS (SELECT 1 FROM episodes WHERE project_id = :pid AND status IN ('generating','checking'));
```

### 6.4 최신 보고서(`G-REPORT`, 02 6.2 파생 판정)
```sql
SELECT id, verdict FROM copyright_reports
WHERE document_version_id = :currentVersionId        -- 회차는 episode_version_id
ORDER BY created_at DESC, id DESC LIMIT 1;
```
파생 판정 `checking`은 `jobs`에 `type = 'copyright_check' AND target_id = :docId AND status IN ('queued','running') AND payload->>'versionId' = :currentVersionId`인 행이 있을 때다.

### 6.5 차단 해시(`G-NOT-BLOCKED-HASH`, D-36)
별도 "차단 해시 목록" 테이블을 두지 않는다. 02의 "차단 해시 등록"(TD-09·TE-12)은 `verdict = 'block'` 보고서 INSERT 자체이며, 보고서가 `content_hash`를 가진다.
```sql
SELECT EXISTS (SELECT 1 FROM copyright_reports
  WHERE document_id = :docId AND verdict = 'block' AND content_hash = :hash);   -- 회차는 episode_id
```
인덱스 `copyright_reports_doc_block_idx`.

### 6.6 `G-STATE-READY`(D-41)
```sql
SELECT EXISTS (SELECT 1 FROM episode_summaries WHERE project_id = :pid AND episode_number = :n - 1)
   AND COALESCE((SELECT max(as_of_episode) FROM story_states WHERE project_id = :pid), 0) >= :n - 1;
```

### 6.7 `G-BASIS`(02 1.4)
앱이 `documents.basis`(JSONB)를 읽어 직접 의존 문서(7.1 상수)의 `approved_version_id`와 키마다 비교한다. ①은 `basis->>'project_settings_rev' = projects.settings_rev::text`.

### 6.8 KPI-5·KPI-6 측정
```sql
-- KPI-5 게이트 무결성(0이어야 함, 06 AC-461-4)
SELECT count(*) FROM approvals a JOIN copyright_reports r ON r.id = a.copyright_report_id
WHERE a.decision = 'approve' AND a.target_type IN ('document','episode')
  AND (r.verdict = 'block' OR (r.verdict = 'warn' AND (a.reason IS NULL OR char_length(btrim(a.reason)) < 10)));

-- KPI-6(05 11장 MVP 정의): 이후 회차 일관성 지적(high/medium, evidence가 그 회차)을 받은 확정 회차 비율
-- evidence.ref 형식 "episode:{n}@v{k}"(04 FR-234)에서 회차 번호 n을 뽑아 같은 회차는 1회만 센다
SELECT count(DISTINCT substring(f->'evidence'->>'ref' FROM '^episode:([0-9]+)'))::numeric
       / NULLIF((SELECT count(*) FROM episodes WHERE project_id = :pid AND status = 'locked'), 0) AS kpi6
FROM consistency_check_results c
CROSS JOIN LATERAL jsonb_array_elements(c.findings) AS f
WHERE c.project_id = :pid
  AND f->'evidence'->>'source' = 'episode'
  AND f->>'severity' IN ('high','medium');
```

---

## 7. 문서 의존 관계 저장 방식

### 7.1 결정: 코드 상수 + `documents.basis` JSONB (조인 테이블·`depends_on` 배열 컬럼 없음)
| 방식 | 장점 | 단점 | 판단 |
|---|---|---|---|
| A. `documents.depends_on document_type[]` 배열 컬럼 | 조회 1번에 의존 목록 | 6행 모두 같은 고정 그래프를 반복 저장. 행마다 값이 달라질 수 있어 그래프 불일치 위험. 사용자 변경 기능이 없어 저장할 이유가 없음 | 채택 안 함 |
| B. 조인 테이블 `document_dependencies(document_id, depends_on_document_id)` | FK로 무결성, 사용자 정의 그래프 가능 | 프로젝트마다 7행 복제. 그래프는 02 3.1로 고정이라 유연성이 쓸모없음. 전이적 하위 계산에 재귀 CTE 필요 | 채택 안 함 |
| **C. 코드 상수 `src/server/domain/document/dependencies.ts` + 근거 버전은 `documents.basis`** | 그래프의 단일 원천이 02 3.1과 1:1인 코드 1곳. 전이적 하위는 상수에서 계산(02 3.1 지시). 승인 가드에 필요한 "무엇을 근거로 했나"는 버전 ID까지 `basis`에 남음 | 그래프를 바꾸려면 배포 필요 | **채택**(D-93) |

```ts
// src/server/domain/document/dependencies.ts — 02-state-machines 3.1 표와 1:1
export const DIRECT_DEPENDENCIES: Record<DocumentType, readonly DocumentType[]> = {
  project_brief: [],                       // + 프로젝트 설정(basis.project_settings_rev)
  worldbuilding: ['project_brief'],
  characters: ['project_brief', 'worldbuilding'],
  arc_structure: ['project_brief', 'worldbuilding', 'characters'],
  episode_outline: ['arc_structure'],
  style_guide: ['project_brief', 'characters'],
};
export const DOCUMENT_TOPOLOGICAL_ORDER: readonly DocumentType[]; // Kahn, 동률은 DOCUMENT_TYPES 순서(D-616)
export function transitiveDependents(type: DocumentType): DocumentType[] { /* 상수에서 역방향 BFS, 결과는 위상 순서 */ }
```

### 7.2 근거 기록 위치
| 무엇 | 어디 | 형식 |
|---|---|---|
| 현재 버전의 근거(승인 가드용) | `documents.basis` | `{ "worldbuilding": "<uuid>", "project_brief": "<uuid>" }` / ① `{ "project_settings_rev": 3 }` |
| 각 버전을 만들 때의 근거(이력) | `document_versions.basis_snapshot` | 같은 형식 |
| 회차 비트·본문의 근거 | `episode_beats_versions.basis_snapshot`, `episode_versions.basis_snapshot` | `{ "documents": { <6종>: <uuid> }, "storyStateAsOf": 11 }` |
| 회차 조정의 근거 | `plan_revisions.basis_arc_version_id`, `basis_outline_version_id` | FK 컬럼(정규화: 비교 화면·배지 질의에 씀) |
| stale 원인 | `documents.stale_reason` + `stale_source_*` | 5.5 |

- `basis`의 값은 JSONB라 FK가 없다. 대신 가리키는 버전은 append-only라 사라지지 않고(05 FR-370-6), `G-BASIS` 비교는 "같은 ID인가"만 보므로 무결성 문제가 생기지 않는다.

---

## 8. 버전 관리 전략

### 8.1 원칙
1. **불변 버전 행**: 내용이 바뀔 때마다 새 행을 INSERT한다(문서·비트·본문 3종). UPDATE·DELETE는 트리거가 막는다(9.1).
2. **현재 포인터**: 부모 행이 `current_*_version_id`로 현재 버전을 가리킨다. 승인본·확정본은 별도 포인터(`documents.approved_version_id`, `episodes.locked_version_id`). 포인터는 복합 FK로 "같은 부모의 버전"만 가리키게 강제한다.
3. **버전 번호**: `(부모 id, version_no)` 유일. 프로젝트 행 잠금 안에서 `SELECT coalesce(max(version_no), 0) + 1`로 부여한다(번호 재사용 없음).
4. **작성 주체**: `created_by`(`ai`|`human`) NOT NULL + `source`. 되돌리기는 원본 `created_by` 복사, `source = revert`, `reverted_from_version_id`(D-54).
5. **변경 없음**: 정규화 후 `content_hash`가 현재 버전과 같으면 INSERT하지 않는다(D-53).
6. **증빙 참조**: `approvals`·`copyright_reports`·`consistency_check_results`·`episode_summaries`·`plan_revisions`는 버전 ID를 FK로 가리킨다(05 FR-370-6).

### 8.2 저장 흐름 예(문서 AI 생성 성공, TD-02)
```text
BEGIN
  SELECT … FROM projects WHERE id = :pid FOR UPDATE
  SELECT … FROM documents WHERE id = :docId FOR UPDATE           -- 상태·basis 확인
  INSERT document_versions(version_no = max+1, created_by = 'ai', source = 'ai_generate', job_id, model, basis_snapshot = payload.basis, …)
  UPDATE documents SET current_version_id = :newId, basis = payload.basis, status = 'copyright_check', check_entry = 'draft', updated_at = now()
  UPDATE jobs SET status = 'succeeded', finished_at = now(), result = { versionId } WHERE id = :jobId   -- 반드시 후속 작업 INSERT보다 먼저
  INSERT jobs(type = 'copyright_check', target_type = 'document', target_id = :docId, payload = { versionId, settingsSnapshot })
  UPDATE projects SET updated_at = now()
COMMIT → queue('check').add(…)
```
- **작업 교대 순서 규칙**: 같은 대상에서 작업이 이어질 때(TD-02 생성 → 검사, TE-09 본문 생성 → 검사)는 끝난 작업을 종료 상태로 UPDATE한 **다음** 후속 작업을 INSERT한다. 순서가 바뀌면 `jobs_active_target_uq`(5.24)가 같은 문장에서 위반을 낸다(PostgreSQL 유일 인덱스는 문장마다 검사).

### 8.3 회차 쪽 특이점
- 본문 버전은 `beats_version_id`로 근거 비트 버전을 가리킨다. 비트를 다시 열어(TE-16) 새 비트 버전이 생겨도 기존 본문 버전은 옛 비트 버전을 계속 가리킨다.
- 본문 되돌리기는 대상 버전의 `segments` 길이가 현재 비트 버전 `beat_count`와 다르면 거절한다(422 `EPISODE_VERSION_INCOMPATIBLE`, D-70). 되돌린 새 버전의 `beats_version_id`는 **현재** 비트 버전이다.
- 폐기(TE-19)·보관 후에도 모든 버전은 남는다.

---

## 9. 불변성·무결성 보장(DB 트리거)

트리거·함수는 drizzle-kit이 만들지 않으므로 custom 마이그레이션(12.2)에 SQL로 둔다.

### 9.1 append-only 트리거
```sql
CREATE FUNCTION forbid_update_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'append_only_table', DETAIL = TG_TABLE_NAME || ':' || TG_OP;
END $$;

-- 06 FR-471 필수 4개 + 버전·검사 결과·요약·스냅샷(D-94)
CREATE TRIGGER copyright_reports_append_only BEFORE UPDATE OR DELETE ON copyright_reports
  FOR EACH ROW EXECUTE FUNCTION forbid_update_delete();
-- 같은 형식으로: copyright_findings, approvals, copyright_settings_history,
--   document_versions, episode_beats_versions, episode_versions,
--   consistency_check_results, episode_summaries, story_states, project_settings_revisions

CREATE FUNCTION forbid_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = TG_TABLE_NAME;
END $$;
CREATE TRIGGER projects_no_delete BEFORE DELETE ON projects FOR EACH ROW EXECUTE FUNCTION forbid_delete();
CREATE TRIGGER documents_no_delete BEFORE DELETE ON documents FOR EACH ROW EXECUTE FUNCTION forbid_delete();
```
- 앱 에러 처리: `P0001` + `append_only_table`/`delete_forbidden`은 프로그래머 오류로 보고 500(`INTERNAL_ERROR`)과 `error` 로그를 남긴다.
- 테스트 DB 초기화는 `TRUNCATE … RESTART IDENTITY CASCADE`로 한다(행 트리거가 발동하지 않는다).

### 9.2 `plan_revisions_guard`(제한 갱신)
```sql
CREATE FUNCTION plan_revisions_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = 'plan_revisions';
  END IF;
  -- 불변 컬럼
  IF (NEW.id, NEW.owner_id, NEW.project_id, NEW.kind, NEW.old_total, NEW.new_total, NEW.instruction,
      NEW.locked_count_at_request, NEW.story_state_as_of, NEW.basis_arc_version_id, NEW.basis_outline_version_id,
      NEW.reverts_revision_id, NEW.job_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.owner_id, OLD.project_id, OLD.kind, OLD.old_total, OLD.new_total, OLD.instruction,
      OLD.locked_count_at_request, OLD.story_state_as_of, OLD.basis_arc_version_id, OLD.basis_outline_version_id,
      OLD.reverts_revision_id, OLD.job_id, OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'immutable_column', DETAIL = 'plan_revisions';
  END IF;
  -- 1회만 쓰는 컬럼: 이미 값이 있으면 변경 불가
  IF (OLD.diff IS NOT NULL AND NEW.diff IS DISTINCT FROM OLD.diff)
     OR (OLD.selected_option_id IS NOT NULL AND NEW.selected_option_id IS DISTINCT FROM OLD.selected_option_id)
     OR (OLD.locked_count_at_approval IS NOT NULL AND NEW.locked_count_at_approval IS DISTINCT FROM OLD.locked_count_at_approval)
     OR (OLD.result_arc_version_id IS NOT NULL AND NEW.result_arc_version_id IS DISTINCT FROM OLD.result_arc_version_id)
     OR (OLD.result_outline_version_id IS NOT NULL AND NEW.result_outline_version_id IS DISTINCT FROM OLD.result_outline_version_id)
     OR (OLD.model IS NOT NULL AND NEW.model IS DISTINCT FROM OLD.model)
     OR (OLD.input_filter_result IS NOT NULL AND NEW.input_filter_result IS DISTINCT FROM OLD.input_filter_result)
     OR (OLD.failure IS NOT NULL AND NEW.failure IS DISTINCT FROM OLD.failure)
     OR (OLD.approved_at IS NOT NULL AND NEW.approved_at IS DISTINCT FROM OLD.approved_at)
     OR (OLD.rejected_at IS NOT NULL AND NEW.rejected_at IS DISTINCT FROM OLD.rejected_at)
     OR (OLD.failed_at IS NOT NULL AND NEW.failed_at IS DISTINCT FROM OLD.failed_at) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'write_once_column', DETAIL = 'plan_revisions';
  END IF;
  -- 종료 상태에서 나가는 전이 금지(02 7.1)
  IF OLD.status IN ('approved','rejected','failed') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'terminal_status', DETAIL = 'plan_revisions';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER plan_revisions_guard BEFORE UPDATE OR DELETE ON plan_revisions
  FOR EACH ROW EXECUTE FUNCTION plan_revisions_guard();
```
- 01-architecture 7.7은 `plan_revisions`를 append-only 목록에 넣었지만, 상태 전이(02 7.2)와 05 FR-350의 갱신 허용 컬럼 때문에 "제한 갱신"으로 구체화한다(D-94).
- 갱신 허용 컬럼 = 05 AC-350-1 목록(`status`·`approved_at`·`rejected_at`·`locked_count_at_approval`·`selected_option_id`·`diff`·`failure`·`result_*_version_id`) + 다음 3개: `model`(05 FR-350 표가 "TP-01 기록"으로 정의), `input_filter_result`(06 FR-411 — 조정 작업 첫 단계 결과), `failed_at`(이 문서 — `failed` 전이 시각) + `updated_at`. AC-350-1 목록 보완은 14.2에서 05에 인계한다.

### 9.3 `episodes_delete_guard`
```sql
CREATE FUNCTION episodes_delete_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status <> 'pending' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'delete_forbidden', DETAIL = 'episodes:' || OLD.status;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER episodes_delete_guard BEFORE DELETE ON episodes FOR EACH ROW EXECUTE FUNCTION episodes_delete_guard();
```
`locked` 회차는 앱이 UPDATE도 하지 않는다(종료 상태). DB에서는 `locked` 행의 `status`·`locked_*`·`current_*` 변경을 같은 방식의 트리거 `episodes_locked_guard`(BEFORE UPDATE, `OLD.status IN ('locked','discarded') AND (NEW.status, NEW.current_version_id, NEW.current_beats_version_id, NEW.locked_version_id) IS DISTINCT FROM (OLD.…)`이면 예외 `terminal_status`)로 막는다(02 5.1 종료 상태).

### 9.4 `approvals_gate_check`(승인 게이트, KPI-5 = 0건의 DB 보장)
02 6.4는 `Approval`을 전이와 같은 트랜잭션에서 만들어 무결성을 보장한다. 앱 버그가 있어도 깨지지 않도록 INSERT 시점에 다시 검사한다(D-95).
```sql
CREATE FUNCTION approvals_gate_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r copyright_reports%ROWTYPE; latest uuid;
BEGIN
  IF NEW.decision = 'approve' AND NEW.target_type IN ('document','episode') THEN
    SELECT * INTO r FROM copyright_reports WHERE id = NEW.copyright_report_id;
    -- 보고서가 승인 대상 버전을 검사한 것이어야 한다
    IF (NEW.target_type = 'document' AND r.document_version_id IS DISTINCT FROM NEW.document_version_id)
       OR (NEW.target_type = 'episode' AND r.episode_version_id IS DISTINCT FROM NEW.episode_version_id) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_report_version_mismatch';
    END IF;
    -- 그 버전의 최신 보고서여야 한다(G-REPORT)
    SELECT id INTO latest FROM copyright_reports
      WHERE (NEW.target_type = 'document' AND document_version_id = NEW.document_version_id)
         OR (NEW.target_type = 'episode' AND episode_version_id = NEW.episode_version_id)
      ORDER BY created_at DESC, id DESC LIMIT 1;
    IF latest IS DISTINCT FROM r.id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_report_not_latest';
    END IF;
    IF r.verdict = 'block' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_blocked_report';
    END IF;
    IF r.verdict = 'warn' AND (NEW.reason IS NULL OR char_length(btrim(NEW.reason)) < 10) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'approval_warn_reason_required';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approvals_gate_check BEFORE INSERT ON approvals FOR EACH ROW EXECUTE FUNCTION approvals_gate_check();
```
- 정상 흐름에서는 앱 가드(`G-REPORT`·`G-REASON`)가 먼저 422를 돌려주므로 트리거 예외는 발생하지 않는다. 발생하면 500 + `error` 로그(앱 가드 누락 버그).

### 9.5 보고서 무결성 해시 체인(06 FR-471, D-87)
- `report_hash` = SHA-256( RFC 8785 정규 JSON( 보고서 행의 `report_hash`·`prev_report_hash`·`created_at`을 **제외한** 모든 컬럼(camelCase 키) + `findings`: `ordinal` 순 finding 객체 배열(`created_at` 제외) ) ).
- `prev_report_hash` = 같은 `project_id`에서 `created_at DESC, id DESC` 첫 보고서의 `report_hash`(없으면 null). 프로젝트 행 잠금 트랜잭션 안에서 읽고 쓰므로 순서가 꼬이지 않는다.
- 부분 유일 인덱스 2개(5.18)가 "프로젝트당 체인 시작 1개, 분기 없음"을 DB로 강제한다.
- 검증(06 FR-471-4): `src/server/domain/copyright/integrity.ts`가 프로젝트 보고서를 `created_at` 순으로 읽어 해시를 재계산하고 체인을 확인한다.

### 9.6 트리거 목록 요약
| 트리거 | 테이블 | 시점 | 막는 것 |
|---|---|---|---|
| `*_append_only`(`forbid_update_delete`) | 1.3 append-only 11개 | BEFORE UPDATE OR DELETE | 모든 수정·삭제 |
| `plan_revisions_guard` | `plan_revisions` | BEFORE UPDATE OR DELETE | 삭제, 불변 컬럼 변경, 1회 컬럼 재기록, 종료 상태 이탈 |
| `projects_no_delete`, `documents_no_delete` | `projects`, `documents` | BEFORE DELETE | 물리 삭제(D-51) |
| `episodes_delete_guard` | `episodes` | BEFORE DELETE | `pending` 외 삭제 |
| `episodes_locked_guard` | `episodes` | BEFORE UPDATE | `locked`·`discarded` 행의 상태·버전 포인터 변경 |
| `approvals_gate_check` | `approvals` | BEFORE INSERT | `block` 보고서 승인, `warn` 사유 누락, 최신·대상 버전 불일치 |

---

## 10. StoryState 스냅샷 vs 델타 저장 전략

### 10.1 결정: as_of별 전체 스냅샷 1행(D-67 확정) + 델타는 `episode_summaries.state_delta`에 별도 보존
| 방식 | 읽기(회차 n 시점 상태) | 쓰기 | 용량 | 판단 |
|---|---|---|---|---|
| A. 델타만 저장(`state_delta` 누적) | as_of 0 파생값에 1..n 델타를 순서대로 병합(n번 JSON 병합). 생성 맥락·검사·뷰어가 매번 수행 | 가장 작음 | 가장 작음 | 읽기가 쓰기보다 훨씬 잦고(맥락 조립·일관성 검사·뷰어 시점 이동), 병합 규칙이 바뀌면 과거 시점 결과가 달라져 증빙 재현성이 깨짐 |
| **B. 스냅샷(as_of마다 1행) + 델타 별도 보존** | `WHERE project_id = ? AND as_of_episode = n` 1행 | 확정 1회당 1행(`applyStateDelta(prev, delta)`) | 회차 수 × 스냅샷 크기 | **채택**. 읽기 O(1), 행 불변이라 과거 시점이 그대로 재현됨, 델타는 변화 강조·인물 이력(04 FR-260)에 씀 |
| C. 주기 스냅샷(예: 10화마다) + 델타 | 최근 스냅샷 + 최대 9개 델타 병합 | 중간 | 중간 | 단일 사용자·최대 500화 규모에서 B의 용량이 허용 범위(10.3)라 복잡도만 늘어남 |

### 10.2 회차 기준 조회
| 용도 | 조회 |
|---|---|
| 최신 상태(n+1화 생성 맥락, 04 FR-221 항목 11) | `SELECT * FROM story_states WHERE project_id = :pid ORDER BY as_of_episode DESC LIMIT 1` → 행이 없으면 as_of 0 파생값 |
| 특정 시점(뷰어 `?asOf=n`, 04 FR-260) | `WHERE project_id = :pid AND as_of_episode = :n`. n = 0이면 파생값, 행이 없고 n > 0이면 404 `STORY_STATE_NOT_FOUND` |
| 직전 대비 변화 강조(04 FR-260) | as_of n과 n−1 두 행(n−1 = 0이면 파생값)을 앱에서 비교, 또는 `episode_summaries.state_delta`(episode_number = n) |
| 인물 이력(04 FR-260 상세) | `SELECT episode_number, state_delta->'characters' FROM episode_summaries WHERE project_id = :pid ORDER BY episode_number` 후 앱에서 이름 필터 |
| 다음 사실 번호(04 FR-253) | 직전 스냅샷 `last_fact_no + 1` |
| 떡밥 예정 회차·내용 | 저장하지 않음. 현재 ④ 승인본(`documents.approved_version_id` → `document_versions.content`)을 파싱(D-67) |

- **as_of 0 파생값**: `src/server/domain/story-state/initial-state.ts`의 순수 함수 `deriveInitialState(characters승인본, arc승인본)`. 저장하지 않으므로 ③④가 재승인되면 값이 바뀐다(1화 확정 전에만 의미가 있음).
- `state_extraction`은 직전 스냅샷의 `as_of_episode`가 n−1인지 확인하고(아니면 비재시도 실패, 04 FR-253), 유일 인덱스 `(project_id, as_of_episode)`가 중복 생성을 막는다.

### 10.3 크기 기준
- 스냅샷 1행 상한 1MB(5.15 CHECK). 추정: 인물 200명 × 1.5KB + 사실 999개 × 0.5KB + 떡밥 100개 × 0.3KB ≈ 0.83MB(최악), 일반적인 경우(인물 50·사실 200·떡밥 30) ≈ 0.2MB.
- 500화 프로젝트 최악 500 × 0.83MB ≈ 415MB, 일반 500 × 0.2MB ≈ 100MB(TOAST 압축 전). 단일 사용자 MVP에서 허용한다. 1MB를 넘으면 `state_extraction`이 비재시도 실패(`STORY_STATE_TOO_LARGE`, Step 10이 에러 코드 확정)로 알린다.

---

## 11. 인덱스·용량 요약

### 11.1 pgvector 인덱스
| 인덱스 | 대상 | 종류·파라미터 | 쿼리 |
|---|---|---|---|
| `document_chunks_embedding_hnsw` | `document_chunks.embedding` | HNSW, `vector_cosine_ops`, `m = 16`, `ef_construction = 64` | ① 같은 프로젝트 맥락 발췌(04 FR-221 항목 5): `WHERE document_version_id = :pinnedWorldbuildingVersionId ORDER BY embedding <=> :q LIMIT 5`. 대상 행이 수백 개라 플래너가 B-tree(`document_chunks_version_idx`) + 정렬을 고른다. ② 다른 프로젝트 후보(06 FR-430): `WHERE owner_id = :o AND project_id <> :pid ORDER BY embedding <=> :q LIMIT 5` 후 코사인 유사도 ≥ `COPYRIGHT_SELF_SIMILARITY_MIN`(0.85) 필터 |
| `episode_chunks_embedding_hnsw` | `episode_chunks.embedding` | 같음 | 06 FR-430 ② |

- 필터가 있는 HNSW 검색은 pgvector 0.8의 반복 스캔을 켠다: 세션에서 `SET LOCAL hnsw.iterative_scan = relaxed_order; SET LOCAL hnsw.ef_search = 100;`(Step 10 리포지토리에서 설정).
- 맥락 발췌는 payload에 고정한 승인 버전의 청크만 쓴다. `embedding_index`가 아직 안 끝나 청크가 없으면 그 항목을 비운다(04 FR-221 축소 4단계와 같은 결과).

### 11.2 용량 추정(500화 프로젝트 1개, 한국어 UTF-8 3바이트/자)
| 테이블 | 행 수 | 행 크기 | 합계(인덱스 제외) |
|---|---|---|---|
| `episode_versions` | 500화 × 평균 4버전 = 2,000 | body+segments ≈ 36KB | ≈ 72MB(TOAST 압축 전) |
| `text_shingles` | 확정 500화 × 약 5,800 + 문서 6종 승인본 ≈ 3.1M | ≈ 60B | ≈ 190MB + `text_shingles_lookup_idx` ≈ 220MB |
| `episode_chunks` | 500 × 약 10 = 5,000 | 384×4B + 원문 ≈ 3.4KB | ≈ 17MB + HNSW ≈ 10MB |
| `story_states` | 500 | 0.2~0.83MB | 100~415MB(10.3) |
| `copyright_reports`+`findings` | 보고서 약 1,500, finding 약 15,000 | 5KB / 1KB | ≈ 23MB |
| `jobs` | 약 10,000 | 2KB | ≈ 20MB |

- 프로젝트 1개 최악 약 1GB, 일반 약 400MB. 단일 사용자 MVP 기준 PostgreSQL 단일 인스턴스로 충분하다. NFR 상한은 Step 13이 정한다.

---

## 12. Drizzle 스키마 스켈레톤과 마이그레이션 규칙

### 12.1 파일 위치(01-architecture 4장 트리 확장)
| 파일 | 테이블 |
|---|---|
| `src/db/schema/enums.ts` | 4.3 모든 pgEnum |
| `src/db/schema/json-types.ts` | JSONB 컬럼 TS 타입(타입만, 런타임 코드 없음) |
| `src/db/schema/columns.ts` | 테이블 없음. 공통 컬럼 헬퍼 `ts`·`createdAt`·`updatedAt`·`sha256Check`·빈 배열/JSON 기본값(테이블을 import하지 않는 순수 헬퍼라 `index.ts`에서 re-export하지 않음, D-411·D-419) |
| `src/db/schema/auth.ts` | `users`, `sessions`. `users`를 참조하는 `ownerId()` 헬퍼도 여기 둔다(`columns.ts`와의 순환 import 방지, D-419) |
| `src/db/schema/projects.ts` | `projects`, `project_settings_revisions` |
| `src/db/schema/documents.ts` | `documents`, `document_versions`, `document_chunks` |
| `src/db/schema/episodes.ts` | `episodes`, `episode_beats_versions`, `episode_versions`, `episode_chunks`, `consistency_check_results` |
| `src/db/schema/story-state.ts` | `episode_summaries`, `story_states`, `dictionary_entries` |
| `src/db/schema/copyright.ts` | `copyright_reports`, `copyright_findings`, `copyright_settings_history`, `text_index_sources`, `text_shingles`, `proper_noun_search_cache`, `review_log_exports` |
| `src/db/schema/approvals.ts` | `approvals` |
| `src/db/schema/plan-revisions.ts` | `plan_revisions` |
| `src/db/schema/jobs.ts` | `jobs` |
| `src/db/schema/index.ts` | `json-types.ts`·`columns.ts`를 뺀 전부 re-export(`json-types.ts`는 타입만 있어 `import type`으로 직접 참조, D-371) |

스키마 ↔ DB 대조 테스트: `tests/helpers/db-catalog.ts`(카탈로그 조회·정규화)와 `tests/integration/db/*.test.ts`(5장 컬럼 표·CHECK·인덱스·FK 대조, D-413).

모듈 소유(`01-architecture` 3.2)에 더해: `dictionary_entries`는 `story-state`(설정 사전 조회 `searchTerms`), `consistency_check_results`·`episode_chunks`는 `episode`, `project_settings_revisions`는 `project`, `text_index_sources`·`proper_noun_search_cache`·`review_log_exports`·`copyright_settings_history`는 `copyright` 모듈이 소유한다. `document_chunks`·`episode_chunks`의 INSERT·DELETE는 `embedding_index` 핸들러가 각 모듈 공개 API로 한다.

### 12.2 스켈레톤(형식 기준. 나머지 테이블도 같은 형식으로 5장을 옮긴다)
```ts
// src/db/schema/documents.ts
import { sql } from 'drizzle-orm';
import { pgTable, uuid, text, integer, jsonb, timestamp, index, unique, uniqueIndex, foreignKey, check, vector,
  type AnyPgColumn } from 'drizzle-orm/pg-core';
import { users } from './auth';
import { projects } from './projects';
import { jobs } from './jobs';
import { planRevisions } from './plan-revisions';
import { documentTypeEnum, documentStatusEnum, staleReasonEnum, createdByEnum, documentVersionSourceEnum } from './enums';
import type { DocumentBasis, StructureWarning, InputFilterResult } from './json-types';

const ts = (name?: string) => timestamp(name, { withTimezone: true });
const sha256 = (name: string) => text(name);   // CHECK는 테이블 config에서

export const documents = pgTable('documents', {
  id: uuid().primaryKey(),
  ownerId: uuid().notNull().references(() => users.id, { onDelete: 'restrict' }),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: 'restrict' }),
  type: documentTypeEnum().notNull(),
  status: documentStatusEnum().notNull().default('draft'),
  currentVersionId: uuid(),
  approvedVersionId: uuid(),
  approvedContentHash: sha256('approved_content_hash'),
  basis: jsonb().$type<DocumentBasis>(),
  checkEntry: documentStatusEnum(),
  staleReason: staleReasonEnum(),
  staleSourceDocumentType: documentTypeEnum(),
  // FK plan_revisions(id) RESTRICT는 custom 마이그레이션 0004가 붙인다(파일 순환 회피, 1.4·D-543)
  staleSourcePlanRevisionId: uuid(),
  createdAt: ts().notNull().defaultNow(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('documents_project_type_uq').on(t.projectId, t.type),
  index('documents_project_status_idx').on(t.projectId, t.status),
  foreignKey({ columns: [t.currentVersionId, t.id], foreignColumns: [documentVersions.id, documentVersions.documentId] })
    .onDelete('restrict'),
  foreignKey({ columns: [t.approvedVersionId, t.id], foreignColumns: [documentVersions.id, documentVersions.documentId] })
    .onDelete('restrict'),
  check('documents_check_entry_ck', sql`${t.checkEntry} IS NULL OR ${t.checkEntry} IN ('draft','stale')`),
  check('documents_approved_current_ck',
    sql`${t.status} NOT IN ('approved','stale') OR (${t.approvedVersionId} IS NOT NULL AND ${t.currentVersionId} = ${t.approvedVersionId})`),
  // … 5.5의 나머지 CHECK
]);

export const documentVersions = pgTable('document_versions', {
  id: uuid().primaryKey(),
  ownerId: uuid().notNull().references(() => users.id, { onDelete: 'restrict' }),
  projectId: uuid().notNull().references(() => projects.id, { onDelete: 'restrict' }),
  documentId: uuid().notNull().references((): AnyPgColumn => documents.id, { onDelete: 'restrict' }),
  documentType: documentTypeEnum().notNull(),
  versionNo: integer().notNull(),
  content: text().notNull(),
  contentHash: sha256('content_hash').notNull(),
  charCount: integer().notNull(),
  createdBy: createdByEnum().notNull(),
  source: documentVersionSourceEnum().notNull(),
  instruction: text(),
  revertedFromVersionId: uuid().references((): AnyPgColumn => documentVersions.id, { onDelete: 'restrict' }),
  basisSnapshot: jsonb().$type<DocumentBasis>(),
  jobId: uuid().references(() => jobs.id, { onDelete: 'restrict' }),
  model: text(),
  structureWarnings: jsonb().$type<StructureWarning[]>().notNull().default(sql`'[]'::jsonb`),
  inputFilterResult: jsonb().$type<InputFilterResult>(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  uniqueIndex('document_versions_doc_no_uq').on(t.documentId, t.versionNo),
  unique('document_versions_id_doc_uq').on(t.id, t.documentId), // FK보다 먼저 생기도록 제약으로 둔다(D-420)
  index('document_versions_hash_idx').on(t.documentId, t.contentHash),
  check('document_versions_content_len_ck', sql`char_length(${t.content}) <= 200000`),
  check('document_versions_hash_ck', sql`${t.contentHash} ~ '^[0-9a-f]{64}$'`),
  check('document_versions_revert_ck', sql`(${t.source} = 'revert') = (${t.revertedFromVersionId} IS NOT NULL)`),
]);

export const documentChunks = pgTable('document_chunks', {
  id: uuid().primaryKey(),
  // … 5.7 컬럼
  embedding: vector({ dimensions: 384 }).notNull(),
  embeddingModel: text().notNull(),
  createdAt: ts().notNull().defaultNow(),
}, (t) => [
  index('document_chunks_embedding_hnsw').using('hnsw', t.embedding.op('vector_cosine_ops')).with({ m: 16, ef_construction: 64 }),
]);

// src/db/schema/episodes.ts (부분 유일 인덱스 예)
export const episodes = pgTable('episodes', { /* 5.9 컬럼 */ }, (t) => [
  uniqueIndex('episodes_project_number_active_uq').on(t.projectId, t.number).where(sql`${t.status} <> 'discarded'`),
  uniqueIndex('episodes_one_in_progress_uq').on(t.projectId)
    .where(sql`${t.status} NOT IN ('pending','locked','discarded')`),
]);
```
- `drizzle.config.ts`: `{ schema: './src/db/schema/index.ts', out: './src/db/migrations', dialect: 'postgresql', casing: 'snake_case', strict: true, verbose: true }`.
- 같은 파일 안 순환 참조(`documents` ↔ `document_versions`, 자기 참조)는 `AnyPgColumn` 반환 타입 지정과 테이블 config의 `foreignKey()`로 푼다. 스키마 파일 간 순환 import는 `01-architecture` 6장 규칙 3 `no-circular`(`lint:deps` error)가 막으므로 만들지 않는다(D-419). 그래서 파일 순환을 만드는 FK 2개(`documents.stale_source_plan_revision_id → plan_revisions`, `projects.input_filter_dismissed_report_id → copyright_reports`)는 Drizzle 컬럼을 FK 없는 `uuid()`로 두고 custom 마이그레이션(12.3-2 `0004`)의 `ALTER TABLE … ADD CONSTRAINT`로 붙인다(1.4, D-543).

### 12.3 마이그레이션 규칙
1. **생성**: 스키마 수정 → `pnpm db:generate` → `src/db/migrations/NNNN_<snake_요약>.sql` 검토 → 커밋(`01-architecture` 7.7). 파일 이름 요약은 영어 snake_case(예 `0003_add_review_log_exports`).
2. **custom 마이그레이션**: drizzle-kit이 만들지 못하는 SQL(확장, 트리거·함수, 그 밖의 DDL)은 `pnpm drizzle-kit generate --custom --name=<요약>`으로 빈 파일을 만들어 작성한다. 초기 순서:
   - `0000_extensions.sql`(custom): `CREATE EXTENSION IF NOT EXISTS vector; CREATE EXTENSION IF NOT EXISTS pg_trgm;`
   - `0001_init_schema.sql`(generate, T-102): enum 전부와 5.1~5.8 테이블(인덱스·CHECK·FK 포함, 1.4 유예 FK 제외)
   - `0002_episodes_schema.sql`(generate, T-103): 5.9~5.15 테이블(인덱스·CHECK·FK 포함, 1.4 유예 FK 5개 제외)
   - `0003_copyright_jobs_schema.sql`(generate, T-104): 5.16~5.25 테이블(인덱스·CHECK·FK 포함)과 1.4 유예 FK 중 순환이 없는 6개
   - `0004_copyright_jobs_extras.sql`(custom, T-104): 파일 순환을 만드는 유예 FK 2개(`projects_input_filter_dismissed_report_fk`·`documents_stale_source_plan_revision_fk`, 12.2)와 `text_shingles_lookup_idx`(`INCLUDE`, 5.22). drizzle-kit은 snapshot끼리 비교하므로 이후 generate가 이 DDL을 지우지 않는다(D-544·D-545)
   - `0005_integrity_triggers.sql`(custom, T-105): 9.1 append-only·삭제 금지와 9.3 `episodes_delete_guard`·`episodes_locked_guard`. T-105 시점의 다음 번호다(D-410·D-689)
   - `0006_approval_plan_guards.sql`(custom, T-105): 9.2 `plan_revisions_guard`·9.4 `approvals_gate_check`(D-690)
3. **전진 전용**: down 마이그레이션을 만들지 않는다. 되돌리려면 새 마이그레이션을 추가한다. 이미 커밋·적용된 마이그레이션 파일은 고치지 않는다.
4. **enum 변경**: 값 추가는 `ALTER TYPE … ADD VALUE '<값>'`를 별도 마이그레이션 파일 1개로(같은 트랜잭션에서 새 값을 쓰지 않는다). 상태 enum(4.1)은 02를 먼저 고친다. 값 삭제·이름 변경은 "새 enum 생성 → 컬럼 전환 → 옛 enum 삭제" 2단계(`01-architecture` 7.7 파괴적 변경 규칙).
5. **append-only 테이블의 컬럼 추가**: NULL 허용 또는 기본값이 있는 컬럼만 추가한다(기존 행을 UPDATE할 수 없으므로 backfill 불가). 기존 행에도 값이 있어야 하는 컬럼은 append-only 테이블에 추가하지 않고 새 테이블(버전 ID FK)로 분리한다.
6. **임베딩 차원 변경**(공급자 교체, `01-architecture` 6.3): 새 컬럼 `embedding_v2 vector(N)` 추가 → 전체 재색인 작업 → 조회 전환 → 옛 컬럼·인덱스 삭제.
7. **적용**: 웹·워커는 시작 시 마이그레이션을 실행하지 않는다. 배포 절차에서 `pnpm db:migrate`를 먼저 실행한다(`01-architecture` 8.3). 통합 테스트는 `TEST_DATABASE_URL`에 전체 마이그레이션을 적용한 뒤 테스트마다 `TRUNCATE`한다.
8. **검증 테스트**: 9장 트리거마다 통합 테스트 1개 이상(예: `copyright_reports` UPDATE → `append_only_table`, `pending` 아닌 회차 DELETE → `delete_forbidden`, `block` 보고서로 승인 INSERT → `approval_blocked_report`). 5장 부분 유일 인덱스마다 위반 테스트 1개(예: 같은 프로젝트에 `generating` 조정 2건 → 유일 위반).

---

## 13. FR → 테이블 추적 표

"읽기"·"쓰기"는 그 FR을 구현할 때 조회·변경하는 테이블이다. "—"는 해당 없음. 모든 쓰기 트랜잭션은 `projects` 행을 잠그고 `projects.updated_at`을 갱신하므로(03 FR-104) 표에서 이 쓰기는 생략한다.

### 13.1 Step 4 — 프로젝트·기획 문서(FR-1xx)
| FR | 읽기 | 쓰기 |
|---|---|---|
| FR-101 마법사 | — (입력값은 브라우저 `sessionStorage`, 장르 카드는 코드 상수 D-92) | — (FR-103이 저장) |
| FR-102 입력 검증 | `projects`(중복 판정 시 기존 값) | `projects` 컬럼 CHECK(5.3)가 최종 방어 |
| FR-103 생성 처리 | — | `projects`, `project_settings_revisions`(rev 1), `documents` 6행, `episodes` 1~N행, `jobs`(`input_filter`) |
| FR-104 목록 | `projects`, `documents`(승인 수), `episodes`(`locked_count`·진행 중), `jobs`(활성 수) | — |
| FR-105 조회 | `projects`, `documents`, `document_versions`(번호), `copyright_reports`(파생 판정·최신 `project_input`), `jobs`, `episodes` | — |
| FR-106 설정 변경 | `projects`, `documents`(①) | `projects`(`settings_rev`), `project_settings_revisions`, `documents`(① TD-14), `jobs`(`input_filter`) |
| FR-107 총 회차 사전 변경 | `documents`(④⑤ `current_version_id`), `jobs` | `projects.total_episodes`, `episodes`(INSERT / `pending` DELETE) |
| FR-108 보관 | `jobs`(프로젝트 활성), `plan_revisions`(`generating`) | `projects.archived_at` |
| FR-110 구조 검사 | `projects.total_episodes`, `documents`/`document_versions`(④ 승인본 떡밥 ID) | `document_versions.structure_warnings` |
| FR-111~116 필수 섹션 6종 | FR-110과 같음 | `document_versions.structure_warnings` |
| FR-120 생성 순서 | `documents`(의존 문서 상태, 7.1 상수) | — |
| FR-121 AI 생성 | `projects`, `documents`, `document_versions`(의존 승인본), `copyright_reports`(차단 해시) | `jobs`(`document_generation`, `copyright_check`), `document_versions`(`ai_generate`, `input_filter_result`), `documents` |
| FR-122 AI 수정 요청 | FR-121 + 현재 버전 `document_versions` | FR-121과 같음(`source = ai_revise`, `instruction`) |
| FR-123 진행·취소 | `jobs` | `jobs`(`cancel_requested_at`, `status`), `documents`(TD-10 복귀) |
| FR-124 직접 편집 | `documents`, `document_versions`(현재 해시) | `document_versions`(`human_edit`), `documents` |
| FR-125 버전 저장 규칙 | — | `document_versions`(5.6 전 필드, append-only 트리거) |
| FR-126 버전 목록·되돌리기 | `document_versions`, `copyright_reports`(버전별 판정), `documents` | `document_versions`(`revert`), `documents` |
| FR-127 제출 | `documents`, `document_versions`, `copyright_reports`(차단 해시) | `documents`(`basis`, `check_entry`, `status`), `jobs`(`copyright_check`) |
| FR-128 검사 결과 반영 | `documents`, `jobs` | `copyright_reports`, `copyright_findings`, `documents`, `jobs`, `text_index_sources`·`text_shingles`는 승인 후(FR-440) |
| FR-130 승인 | `documents`, `copyright_reports`, `jobs`, `episodes` | `approvals`, `documents`(승인·stale 전파), `episodes`(TE-18 `reset_reason`), `dictionary_entries`(②③), `plan_revisions`(`result_*_version_id`), `jobs`(`text_index`, `embedding_index`) |
| FR-131 수정 요청 | `documents`, `copyright_reports` | `approvals`(`request_changes`), `documents` |
| FR-132 승인 이력 | `approvals`, `copyright_reports`, `document_versions` | — |
| FR-140 stale 전파 | `documents` | `documents`(TD-13), `episodes`(TE-18) |
| FR-141 stale 표시 | `documents`(`stale_*`, `basis`), `document_versions`, `plan_revisions` | — |
| FR-142 stale 해소 | `documents` | `documents`(TD-07), `jobs`, (재생성·편집 경로는 FR-121·124) |
| FR-143 조정 stale | `documents`, `plan_revisions` | `documents`(TD-15, FR-331 트랜잭션) |
| FR-150 문서 보드 | `documents`, `document_versions`, `copyright_reports`, `jobs`, `plan_revisions`(진행 중 배너) | — |
| FR-151 집필 게이트 | `documents`(6.2) | — |
| FR-152 문서 에디터 | `documents`, `document_versions`, `copyright_reports`, `copyright_findings`, `approvals`, `jobs` | (각 행위 FR의 쓰기) |
| FR-160 설정 사전 추출 | `document_versions`(②③ 승인본) | `dictionary_entries`(출처별 DELETE + INSERT) |
| FR-161 설정 사전 검색 | `dictionary_entries`(trgm·GIN), `documents`(출처 stale 배지) | — |

### 13.2 Step 5 — 회차 생성 루프(FR-2xx)
| FR | 읽기 | 쓰기 |
|---|---|---|
| FR-201 회차 목록 | `episodes`, `episode_beats_versions`(`beat_count`), `episode_versions`(`char_count`, `length_result`), `consistency_check_results`, `copyright_reports`, `jobs`, `documents`/`document_versions`(⑤ 제목), `episode_summaries`·`story_states`(상태 기록 배너), `plan_revisions` | — |
| FR-202 회차 조회 | FR-201 + 현재 버전 전체, `approvals` | — |
| FR-203 순차 진행 | `episodes`(6.3), `episode_summaries`, `story_states`(6.6) | — (`episodes_one_in_progress_uq`가 DB 방어) |
| FR-204 회차 에디터 | FR-202 + `episode_versions.context_manifest` | (각 행위 FR의 쓰기) |
| FR-210 비트 형식 | `dictionary_entries`, `story_states`, `document_versions`(④ 떡밥) | `episode_beats_versions`(`beats`, `warnings`) |
| FR-211 비트 생성 | `documents`·`document_versions`(승인본), `story_states`, `episode_versions`(n−1 확정본), `episode_summaries` | `jobs`(`beat_generation`), `episode_beats_versions`(`ai_generate`, `basis_snapshot`, `input_filter_result`), `episodes` |
| FR-212 비트 편집 | `episodes`, `episode_beats_versions`(현재 해시) | `episode_beats_versions`(`human_edit`), `episodes` |
| FR-213 비트 승인 | `episodes`, `episode_beats_versions` | `approvals`(`episode_beats`), `episodes`(`status`, `reset_reason = null`) |
| FR-220 본문 생성 시작 | `episodes`, `episode_beats_versions`, `documents`, `projects`(분량 설정) | `episodes`(`generating`, `pre_job_status`), `jobs`(`episode_generation`) |
| FR-221 맥락 구성 | `document_versions`(payload 고정 승인본), `dictionary_entries`, `document_chunks`, `episode_versions`(확정본), `episode_summaries`, `story_states`, `episode_beats_versions` | `episode_versions.context_manifest` |
| FR-222 본문 버전 | — | `episode_versions`(5.11 전 필드) |
| FR-223 진행·취소 | `jobs` | `jobs`, `episodes`(TE-10 복귀) |
| FR-230 자동 검사 | `episodes`, `jobs` | `jobs`(`consistency_check`+`copyright_check`), `consistency_check_results`, `copyright_reports`, `copyright_findings`, `episodes`(TE-11~13) |
| FR-231 분량 검사 | `projects`(분량 설정) | `episode_versions.length_result`, `segment_char_counts` |
| FR-232 분량 재조정 | `projects` | `episode_versions.length_adjustments` |
| FR-233 일관성 항목 | `story_states`, `dictionary_entries`, `document_versions`(②③④⑤⑥), `episode_summaries`, `projects.forbidden_elements`, `episode_beats_versions` | `consistency_check_results` |
| FR-234 일관성 결과 형식 | `consistency_check_results` | `consistency_check_results.findings`(append-only) |
| FR-235 회차 저작권 반영 | `copyright_reports`, `copyright_findings` | `episodes` |
| FR-240 본문 직접 편집 | `episodes`, `episode_versions` | `episode_versions`(`human_edit`), `episodes`(`editing`) |
| FR-241 비트 단위 재생성 | `episode_versions`(구간 k±1), `copyright_reports`(`avoidReportId`) | `episodes`, `jobs`(payload `beatIndex`·`avoidReportId`), `episode_versions`(`ai_regenerate_beat`, `beat_index`) |
| FR-242 전체 재생성 | FR-241과 같음 | `episode_versions`(`ai_regenerate_full`) |
| FR-243 비트 다시 열기 | `episodes` | `episodes`(`beats_draft`) |
| FR-244 재검사 제출 | `episodes`, `episode_versions`, `copyright_reports`(차단 해시) | `episodes`(`checking`), `jobs` |
| FR-245 본문 버전·되돌리기 | `episode_versions`, `episode_beats_versions`(`beat_count`) | `episode_versions`(`revert`), `episodes` |
| FR-250 회차 확정 | `episodes`, `copyright_reports`, `documents`(게이트) | `episodes`(`locked`, `locked_at`, `locked_version_id`), `approvals`(`episode`), `jobs`(`episode_summary`; 커밋 후 `text_index`·`embedding_index`) |
| FR-251 확정 취소 정책 | `episodes` | — (`episodes_locked_guard`가 DB 방어) |
| FR-252 회차 요약 | `episode_versions`(확정본), `episode_beats_versions`, `story_states`, `dictionary_entries`, `document_versions`(④⑤) | `episode_summaries`, `jobs`(`state_extraction`) |
| FR-253 상태 기록 갱신 | `episode_summaries`, `story_states`(직전), `document_versions`(③④, as_of 0) | `story_states` |
| FR-254 실패·재실행 | `episode_summaries`, `story_states`, `jobs` | `jobs` |
| FR-260 인물 상태 | `story_states`, `episode_summaries.state_delta`, `dictionary_entries`, `document_versions`(③, as_of 0) | — |
| FR-261 떡밥 현황 | `story_states`, `documents`/`document_versions`(④ 승인본) | — |
| FR-262 공개 정보 | `story_states`, `episode_summaries`(`newTerms`), `dictionary_entries` | — |
| FR-270 회차 리셋 표시 | `episodes.reset_reason`, `episode_beats_versions.basis_snapshot`, `documents` | `episodes.reset_reason`(TE-18·TE-06) |
| FR-271 폐기·삭제 표시 | `episodes`(폐기 포함), 폐기 회차의 버전·보고서·승인 | `episodes`(`discarded_at`, `discarded_by_plan_revision_id`, `pending` DELETE) |

### 13.3 Step 6 — 총 회차 조정·버전 관리(FR-3xx)
| FR | 읽기 | 쓰기 |
|---|---|---|
| FR-301 경로 구분 | `documents`(④⑤ 버전·상태), `jobs` | — |
| FR-302 남은 구간 경계 | `episodes`(`locked_count`) | `plan_revisions.locked_count_at_request`/`_at_approval` |
| FR-303 요청 입력 | `projects`, `documents`, `episodes`, `plan_revisions`(진행 중) | `plan_revisions`(`generating`, `basis_*`, `instruction`), `jobs`(`plan_revision`) |
| FR-304 미리보기 | `episodes`, `story_states`, `document_versions`(④) | — |
| FR-310 늘리기 흐름 | `plan_revisions`, `episodes` | `plan_revisions`, `projects.total_episodes`, `episodes`(INSERT) |
| FR-311 늘리기 조정안 | `document_versions`(④ basis) | `plan_revisions.diff`(`options` 1개), `model`, `input_filter_result` |
| FR-320 줄이기 흐름 | `plan_revisions`, `episodes` | `plan_revisions`, `projects`, `episodes`(TE-19 UPDATE, TE-20 DELETE) |
| FR-321 미회수 떡밥 | `story_states`, `document_versions`(④) | `plan_revisions.diff.unresolvedForeshadowing`, `story_state_as_of` |
| FR-322 압축안 | `document_versions`(④⑤) | `plan_revisions.diff.options` |
| FR-330 생성 진행·실패 | `jobs` | `jobs`, `plan_revisions`(`failed`, `failure`, `failed_at`) |
| FR-331 승인 | `plan_revisions`, `jobs`, `episodes`, `documents` | `approvals`(`plan_revision`), `plan_revisions`(`approved`, `approved_at`, `selected_option_id`), `projects`, `episodes`, `documents`(TD-15) |
| FR-332 거절 | `plan_revisions` | `approvals`(`reject`), `plan_revisions`(`rejected_at`) |
| FR-340 집필 중지 | `documents`(6.2) | — |
| FR-341 ④ 재구성 | `plan_revisions`, `document_versions`(④ basis·확정 구간) | `jobs`(payload `planRevisionId`·`remainingRange`), `document_versions`, `documents`, (승인 시) `plan_revisions.result_arc_version_id` |
| FR-342 ⑤ 재구성 | `plan_revisions`, `document_versions`(⑤ 1~L화) | `document_versions`, `documents`, (승인 시) `plan_revisions.result_outline_version_id` |
| FR-343 진행 중 회차 처리 | `episodes`, `jobs` | `episodes`(TE-18·TE-19) |
| FR-350 PlanRevision 기록 | — | `plan_revisions`(5.16, `plan_revisions_guard`) |
| FR-351 이력 목록 | `plan_revisions`, `approvals` | — |
| FR-352 전후 비교 | `plan_revisions`, `document_versions`(basis·result), `episodes` | — |
| FR-360 되돌리기 요청 | `plan_revisions`(최신 승인), `documents`, `episodes`, `story_states` | `plan_revisions`(`proposed`, `reverts_revision_id`, `diff.source = revert`) |
| FR-361 ④⑤ 복원 | `plan_revisions`(`diff.revertBasis`), `document_versions` | `document_versions`(`revert`·병합), `documents` |
| FR-362 롤백 불가 | `plan_revisions`, `episodes` | — |
| FR-370 버전 공통 | 버전 3종 | 버전 3종(append-only 트리거) |
| FR-371 diff 계산 | `document_versions`, `episode_versions`, `episode_beats_versions`(대상·소유자 일치 확인) | — |
| FR-372 diff 표시 | FR-371과 같음(계산은 브라우저) | — |
| FR-373 diff 진입점 | `documents.basis`, `document_versions`, `episode_beats_versions.basis_snapshot`, `plan_revisions` | — |

### 13.4 Step 7 — 저작권 검토 게이트(FR-4xx)
| FR | 읽기 | 쓰기 |
|---|---|---|
| FR-401 파이프라인·매트릭스 | 버전 3종(`source`, `input_filter_result`) | `copyright_reports.items`(`applicable`) |
| FR-402 작업 실행·실패 | `projects`(기준값), `jobs` | `jobs`(payload `settingsSnapshot`, `error`, `progress`) |
| FR-403 구간 좌표 | `document_versions.content`, `episode_versions.segments`/`body` | `copyright_findings`(`span_*`, `segment_*`, `section`, `unlocated`, `occurrences`) |
| FR-410 입력 필터 규칙 | (사전 `lexicon.ko.json`은 코드 파일) | `copyright_findings.details` |
| FR-411 입력 필터 실행·저장 | `project_settings_revisions`, `copyright_reports`(같은 rev 결과 재사용) | `copyright_reports`(`project_input`), 버전 3종·`plan_revisions`의 `input_filter_result`, `jobs`(`input_filter`) |
| FR-412 입력 필터 UX | `copyright_reports`(최신 `project_input`), `projects.input_filter_dismissed_report_id` | `projects.input_filter_dismissed_report_id`(P-09 숨기기, D-156) |
| FR-413 고정 규칙 | — (코드 상수) | — |
| FR-420 고유명사 후보 | `dictionary_entries`, `document_versions` | — |
| FR-421 웹 검색·판정 | `proper_noun_search_cache` | `proper_noun_search_cache`, `copyright_findings`(`proper_noun`) |
| FR-430 설정·플롯 유사도 | `document_chunks`, `episode_chunks`(다른 프로젝트), `projects.genre_template` | `copyright_findings`(`plot_similarity`) |
| FR-440 정규화·색인 | `document_versions`, `episode_versions` | `text_index_sources`, `text_shingles`, `jobs`(`text_index`) |
| FR-441 일치 계산·판정 | `text_shingles`, `text_index_sources`, 버전 원문 | `copyright_findings`(`text_similarity`), `copyright_reports.corpus_snapshot` |
| FR-442 기준값 설정 | `projects` | `projects.copyright_text_*`, `copyright_settings_history` |
| FR-450 인용 검사 | 대상 버전 | `copyright_findings`(`quotation`) |
| FR-451 상표·실존 인물 | 대상 버전 | `copyright_findings`(`trademark_person`) |
| FR-460 최종 판정 집계 | — | `copyright_reports.verdict`, `items`, `finding_count_*` |
| FR-461 경고 승인 | `copyright_reports` | `approvals`(`approvals_gate_check` 트리거) |
| FR-462 차단 해소 | `copyright_reports`(최신 `block`), `copyright_findings`(회피 지시 20건) | `jobs`(payload `avoidReportId`) |
| FR-470 보고서 필드 | — | `copyright_reports`, `copyright_findings` |
| FR-471 불변·무결성 | `copyright_reports`(직전 해시) | `report_hash`·`prev_report_hash`, 9장 트리거 |
| FR-472 저작권 패널 | `copyright_reports`, `copyright_findings`, `approvals` | — |
| FR-480 검토 기록 화면 | `copyright_reports`, `copyright_findings`, `approvals`, `copyright_settings_history`, `plan_revisions` | — |
| FR-481 내보내기 | FR-480 + 버전 3종 메타데이터·원문 | `review_log_exports`, `jobs`(`review_log_export`) |
| FR-490 AI 생성물 표기 | 버전 3종(`created_by`, `source`) | `copyright_reports.authorship` |
| FR-491 무보장 고지 | — | `copyright_reports.disclaimer_version` |
| FR-492 외부 표절 어댑터 | — | `copyright_reports.external_plagiarism` |

### 13.5 상태 전이 → 쓰는 테이블(02 전이 표 대응)
| 전이 | 쓰는 테이블 |
|---|---|
| TD-00 / TE-00 | `documents` / `episodes` INSERT |
| TD-01, TE-01, TE-07, TE-08, TP-00 | `jobs` INSERT (+ TE-07·08은 `episodes`, TP-00은 `plan_revisions`) |
| TD-02·03, TE-02, TE-09 | 버전 테이블 INSERT, 부모 포인터 UPDATE, `jobs` UPDATE (+ 검사 `jobs` INSERT) |
| TD-04, TE-03, TE-10, TP-02 | `jobs` UPDATE (+ TE-10 `episodes`, TP-02 `plan_revisions`) |
| TD-05, TE-05, TE-14 | 버전 INSERT, 부모 UPDATE |
| TD-06, TD-07, TE-15 | `documents`/`episodes` UPDATE, `jobs` INSERT |
| TD-08·09, TE-11·12 | `copyright_reports`·`copyright_findings` INSERT (+ TE-11·12 `consistency_check_results`), 부모 UPDATE |
| TD-10, TE-13 | `jobs` UPDATE, 부모 UPDATE |
| TD-11, TE-06, TE-17, TP-03, TP-04, TD-12 | `approvals` INSERT, 부모 UPDATE (+ TD-11 전파·`dictionary_entries`·`plan_revisions.result_*`, TP-03 `projects`·`episodes`·`documents`) |
| TD-13·14·15, TE-18, TE-19 | `documents` / `episodes` UPDATE |
| TE-20 | `episodes` DELETE(`pending`만) |
| TP-01 | `plan_revisions` UPDATE(`diff`) |
| TP-05 | `plan_revisions` INSERT |

---

## 14. 이 문서의 결정과 후속 인계

### 14.1 이 문서에서 정한 사항(decisions.md D-92~D-106)
| ID | 요지 |
|---|---|
| D-92 | GenreTemplate 테이블 없음 — 코드 상수 + `projects.genre_template` enum |
| D-93 | 문서 의존 관계는 코드 상수 + `documents.basis` JSONB |
| D-94 | append-only 트리거 범위 확대(11개), `plan_revisions`는 제한 갱신 트리거, `projects`·`documents` 삭제 금지, `episodes`는 `pending`만 삭제·종료 상태 갱신 금지 |
| D-95 | `approvals` BEFORE INSERT 승인 게이트 트리거 |
| D-96 | `jobs` 다형 대상(FK 없음), 색인 작업은 버전 대상, 활성 작업 부분 유일 인덱스(`consistency_check` 제외) |
| D-97 | `episode_versions.body` 저장(앱 결합) |
| D-98 | 일관성 지적은 `consistency_check_results.findings` JSONB |
| D-99 | `text_shingles` 복합 PK·`created_at` 없음, xxHash64 signed bigint, `text_index_sources` 추가 |
| D-100 | 임베딩 청크 2테이블(`document_chunks`·`episode_chunks`), 600자, HNSW cosine, 작업 `embedding_index` 추가 |
| D-101 | `project_settings_revisions` 추가 |
| D-102 | `stale_source`를 컬럼 2개로 분리 |
| D-103 | 보고서 대상·버전을 개별 FK 컬럼 + CHECK로 저장 |
| D-104 | 차단 해시 별도 테이블 없음(`block` 보고서의 `content_hash`) |
| D-105 | 해시는 `text` + 형식 CHECK |
| D-106 | `story_states` 1행 1MB 상한, `last_fact_no` 컬럼 |

### 14.2 후속 문서 인계
| 대상 | 인계 내용 |
|---|---|
| Step 9 (API) | `staleSource`·`versionId`·`targetId`·`subjectKind` 파생 규칙(5.5·5.17·5.18), 커서 페이지네이션 인덱스(`(…, created_at DESC, id DESC)`), `EXPORT_EXPIRED` 판정(5.25) |
| Step 10 (파이프라인) | `job_type` 12종·`job_target_type` 규칙(5.24), `embedding_index` 작업(청크 600자 규칙 5.7), `text_index`의 출처 교체 절차(5.21), 내보내기 파일 저장 디렉터리, HNSW 반복 스캔 설정(11.1), `STORY_STATE_TOO_LARGE` 에러 코드, 트리거 예외(`P0001`) → 500 매핑 |
| Step 11 (프롬프트) | `jobs.result.promptVersion`·`genreTemplateVersion` 기록 값 |
| Step 13 (NFR) | 11.2 용량 추정, `text_shingles`·`story_states` 증가율 |
| Step 15 (테스트) | 9장 트리거·5장 부분 유일 인덱스·CHECK 위반 테스트(12.3-8), KPI-5·KPI-6 쿼리(6.8) |
| `05-fr-plan-revision` 개정 | AC-350-1 갱신 허용 컬럼에 `model`·`input_filter_result`·`failed_at` 추가(9.2) |
| `01-architecture` 개정 | 4장 `src/db/schema/` 파일 목록에 `json-types.ts` 추가와 12.1 테이블 배치, 7.7 append-only 목록을 1.3 분류로 교체(`plan_revisions`는 제한 갱신), 2.4 `maintenance` 큐 작업에 `embedding_index`·`text_index` 명시 |

---

## 15. 자기 검증 결과

| 검증 기준(spec-plan Step 8) | 결과 | 근거 |
|---|---|---|
| 기획안 7장의 9개 모델이 모두 포함되거나 대체 이유가 적혀 있다 | 충족 | 2.1 표: `Project`·`Document`·`DocumentVersion`·`Episode`·`EpisodeSummary`·`StoryState`·`CopyrightReport`·`Approval`·`PlanRevision` 9개 모두 테이블로 포함. spec-plan 목록 중 테이블로 두지 않은 `GenreTemplate`은 2.2에 대체 이유(코드 상수, D-92) |
| 모든 enum 값이 Step 3 상태 머신과 1:1로 일치한다 | 충족 | 4.1 표: 02 9.1의 7개 enum(`document_status` 6, `stale_reason` 3, `episode_status` 10, `plan_revision_status` 5, `copyright_verdict` 3, `approval_target` 4, `approval_decision` 3) 값·순서 동일, 4.3 코드에 그대로 옮김. 보조 상태 컬럼(`check_entry`, `pre_job_status`)도 같은 enum + CHECK로 02 2.2·5.2 허용값만 둠 |
| Step 4~7의 모든 FR이 필요한 데이터를 어떤 테이블에서 읽고 쓰는지 추적 표가 있다 | 충족 | 13.1(FR-101~161, 36개), 13.2(FR-201~271, 34개), 13.3(FR-301~373, 26개), 13.4(FR-401~492, 26개) — 각 FR 문서 2장 FR 목록의 ID 전부. 13.5에 02 전이 표 → 테이블 |
| 모든 테이블에 PK, 필요한 FK, 인덱스가 명시되어 있다 | 충족 | 5.1~5.25의 25개 테이블마다 "키·인덱스" 항목에 PK·유일·일반 인덱스, 컬럼 표에 FK 대상과 삭제 정책(1.4). PK 예외(`text_shingles` 복합 PK, `text_index_sources` 자연 키)도 명시 |
| 의존 문서와 모순 없음 | 충족 | 02 2.2 보조 필드 전부(5.5), 02 TE-19 유일성의 `discarded` 제외(5.9), 02 7.1 진행 중 조정 1건(5.16), 02 6.4 Approval 표(5.17 CHECK), 03 FR-125·04 FR-222·04 FR-252·04 FR-253·05 FR-350·06 FR-470 필드 전부 컬럼화, 06 FR-471 트리거 4개 포함(9.1), 01 7.7 공통 컬럼·owner_id 규칙 준수. 01 7.7의 `plan_revisions` append-only 표기와 05 FR-350 갱신 허용의 차이는 9.2에서 05 기준 "제한 갱신"으로 구체화하고 14.2에서 01 개정 인계 |
