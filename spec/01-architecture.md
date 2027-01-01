# 01. 시스템 아키텍처·기술 스택·코드 컨벤션

> **문서 상태**: 확정본 v1 (2026-12-28)
> **역할**: 빈 저장소에서 바로 개발을 시작할 수 있도록 기술 스택, 런타임 구성, 모듈 경계, 디렉터리 구조, 코드 컨벤션, 환경 변수, 로컬 개발 환경을 확정한다.
> **의존 문서**: `spec/00-overview.md`(용어·식별자·범위·제약 C-3~C-5). 용어와 코드값(`Document.type`, `verdict`, `char_count` 등)은 00-overview 7장을 그대로 쓴다.
> **근거 자료**: 기획안 7장(기술 구성), `decisions.md` D-02~D-05, D-08, D-09, D-14~D-16, D-22~D-31.
> **이 문서가 정하지 않는 것**: 테이블·컬럼 확정(Step 8 `design/07-data-model.md`), 엔드포인트·SSE 이벤트 페이로드(Step 9 `design/08-api.md`), 큐별 재시도·타임아웃 수치와 맥락 조립 규칙(Step 10 `design/09-jobs-llm-pipeline.md`), 프롬프트(Step 11), 화면 설계(Step 12), 성능·보안 수치(Step 13). 이 문서에 나오는 테이블명·큐 이름·경로는 **초기값**이며, 해당 Step 문서가 바꿀 때는 이 문서도 함께 고친다.

---

## 1. 기술 스택

### 1.1 기술 스택 표

| 영역 | 채택 기술 | 기준 버전(최소) | 용도·비고 |
|---|---|---|---|
| 런타임 | Node.js | 24 LTS | 웹·워커 공통. `.nvmrc`와 `package.json`의 `engines.node`에 메이저 버전을 고정 |
| 패키지 매니저 | pnpm | 10.x | 단일 패키지 저장소(워크스페이스 미사용, D-27). `packageManager` 필드로 고정 |
| 언어 | TypeScript | 5.9 | `strict: true` 외 추가 옵션은 7.2 |
| 웹 프레임워크 | Next.js (App Router) | 16.x | 서버 컴포넌트(조회), Route Handler(`/api/*` 변경·SSE). Server Actions는 쓰지 않음(D-23) |
| UI | React | 19.x | Next.js 16 동봉 버전 |
| 스타일·컴포넌트 | Tailwind CSS + shadcn/ui(Radix 기반) | Tailwind 4.x | 컴포넌트 소스를 `src/components/ui/`에 복사해 소유 |
| 클라이언트 서버 상태 | TanStack Query | 5.x | `/api` 호출 캐시·무효화. SSE 이벤트 수신 시 쿼리 무효화(상세는 Step 12) |
| DB | PostgreSQL | 17 | Docker 이미지 `pgvector/pgvector:pg17` |
| 벡터 검색 | pgvector | 0.8 | 설정 문서 청크 검색(맥락 발췌), 자체 생성물 간 설정·플롯 유사 후보 탐색(D-22, D-29) |
| ORM·마이그레이션 | Drizzle ORM + drizzle-kit | 착수 시점 최신 안정판 | `casing: 'snake_case'` 사용(D-25). 마이그레이션 SQL을 저장소에 커밋(D-04) |
| 큐 | Redis + BullMQ | Redis 7.4, BullMQ 5.x | 작업 큐, SSE 이벤트 스트림(Redis Streams, D-24), 로그인 실패 횟수 제한 |
| LLM | Anthropic TypeScript SDK(`@anthropic-ai/sdk`) | 착수 시점 최신 안정판 | Claude API 호출, 스트리밍, 프롬프트 캐싱, 서버 도구 `web_search` |
| 임베딩 | `@huggingface/transformers` + `Xenova/multilingual-e5-small`(384차원) | transformers 3.x | 워커 안에서 로컬 실행. 공급자 교체 가능(어댑터, D-22) |
| 입력 검증 | zod | 4.x | API 입력, 작업 페이로드, LLM 출력, 환경 변수 검증 |
| 로깅 | pino (+ 개발용 pino-pretty) | 9.x | JSON 구조화 로그 |
| 비밀번호 해시 | `@node-rs/argon2` | 2.x | argon2id |
| ID 생성 | `uuidv7` | 1.x | 모든 기본키를 앱에서 UUIDv7로 생성(시간순 정렬 가능) |
| diff | `diff`(jsdiff) | 8.x | 두 버전 비교(D-13), 사람 수정 비율 원천 계산(D-14) |
| 워커 실행 | tsx(개발), tsup(빌드) | tsx 4.x, tsup 8.x | `worker/index.ts`를 실행·번들 |
| 단위·통합 테스트 | Vitest | 3.x | `tests/unit`, `tests/integration` |
| E2E 테스트 | Playwright | 1.5x | `tests/e2e`. LLM은 가짜 클라이언트로 대체 |
| 린트 | ESLint(flat config) + typescript-eslint + eslint-config-next | ESLint 9.x | 규칙은 7.8 |
| 모듈 경계 검사 | dependency-cruiser | 16.x | 3.3의 의존 규칙을 CI에서 강제 |
| 포맷 | Prettier | 3.x | 설정은 7.8 |
| 커밋 훅 | husky + lint-staged | husky 9.x | 커밋 전 변경 파일만 lint·format |
| 로컬 인프라 | Docker Compose | v2 | Postgres·Redis 컨테이너(8장) |
| CI | GitHub Actions | — | 7.10 파이프라인 |
| 텍스트 에디터 | CodeMirror 6(`@codemirror/state`·`view`·`commands`·`lang-markdown`·`search`) + `@uiw/react-codemirror` | CodeMirror 6.x, `@uiw/react-codemirror` 4.x | 문서·회차 에디터(11 8.1, D-153) |
| 마크다운 미리보기 | `react-markdown` + `remark-gfm` | react-markdown 10.x, remark-gfm 4.x | raw HTML 렌더링 끔(11 8.1, D-153) |
| 드래그 순서 변경 | `@dnd-kit/core` + `@dnd-kit/sortable` | 착수 시점 최신 안정판 | 비트 카드 순서 변경, 키보드 센서(11 5.6·12.1) |
| 토스트 | `sonner` | 착수 시점 최신 안정판 | shadcn/ui 토스트(11 3.1) |
| 아이콘 | `lucide-react` | 착수 시점 최신 안정판 | shadcn/ui 기본 동봉, 상태 배지 아이콘(11 6장) |

### 1.2 버전 정책
1. **착수 시 고정**: 첫 `pnpm install` 시점에 위 표의 "기준 버전(최소)" 이상인 최신 안정판을 설치하고, `package.json`에는 `^`/`~` 없이 **정확한 버전**으로 적는다(`.npmrc`에 `save-exact=true`). `pnpm-lock.yaml`은 반드시 커밋한다.
2. **업데이트 주기**: 패치·마이너 업데이트는 월 1회 묶어서 한 PR로 올린다(`chore(deps): ...`). CI 전체 통과가 머지 조건이다.
3. **메이저 업데이트**: Next.js·React·Drizzle·BullMQ·zod·Anthropic SDK의 메이저 업데이트는 `decisions.md`에 한 줄 기록한 뒤 별도 PR로 진행한다.
4. **보안 패치**: `pnpm audit --prod`에서 high 이상이 나오면 주기와 무관하게 7일 안에 반영한다.
5. **Docker 이미지 태그**: `latest`를 쓰지 않는다. `pgvector/pgvector:pg17`, `redis:7.4-alpine`처럼 메이저(필요하면 마이너)까지 고정한다.
6. **Claude 모델 ID**: 코드에 문자열로 흩어 쓰지 않고 환경 변수(9장)와 `src/server/llm/models.ts` 한 곳에서만 읽는다. 기본값은 D-16(`claude-opus-5-5` / `claude-sonnet-5-5` / `claude-haiku-5-5`).

### 1.3 기획안 7장 기술 구성 반영 표

| 기획안 7장 항목 | 채택 여부 | 이 문서에서의 반영 | 근거 |
|---|---|---|---|
| Next.js + TypeScript | **채택** | App Router, TypeScript strict, 단일 저장소 | D-02, D-03 |
| PostgreSQL | **채택** | 주 저장소. 문서·버전·회차·보고서·승인 전부 | D-02 |
| pgvector | **채택** | 설정 청크 검색·설정/플롯 유사 후보 탐색. 텍스트 유사도(연속 일치)는 pgvector가 아니라 shingle 해시로 판정 | D-02, D-22, D-29 |
| Redis + BullMQ | **채택** | 작업 큐 + 별도 워커 프로세스, SSE 이벤트 스트림 | D-02, D-03, D-24 |
| SSE(진행 상황 전달) | **채택** | `GET /api/projects/{projectId}/events`, Redis Streams 기반 재연결 재생 | D-24 |
| Claude API 모델 역할 분담(Opus/Sonnet/Haiku) | **채택** | `src/server/llm/models.ts` + 환경 변수 3개 | D-16 |
| 프롬프트 캐싱 | **채택** | LLM 클라이언트가 시스템 프롬프트·승인된 설정 문서 블록에 `cache_control` 지정(6.1) | 00-overview C-5 |
| 인증: 이메일/OAuth 로그인 | **미채택** | 로컬 단일 소유자 계정(비밀번호 + DB 세션)으로 대체(5.9) | D-05, D-19 |
| 프로젝트 단위 권한·다중 사용자 | **미채택(대비만)** | 모든 테이블에 `owner_id`, 모든 조회에 owner 필터 | D-05, D-19 |
| 데이터 모델(Project, Document, DocumentVersion, Episode, EpisodeSummary, StoryState, CopyrightReport, Approval, PlanRevision) | **채택** | 9개 엔티티 전부를 3.2의 모듈에 소유권 배정. 컬럼 확정은 Step 8 | 00-overview 7.3 |

---

## 2. 런타임 구성

### 2.1 프로세스 구성

| 프로세스/구성요소 | 실행 단위 | 역할 | 접근하는 대상 |
|---|---|---|---|
| **웹**(Next.js) | `pnpm start`(포트 3000) | 페이지 렌더링(서버 컴포넌트), REST API(Route Handler), SSE 스트림, 인증 | Postgres, Redis |
| **워커** | `pnpm start:worker`(별도 Node 프로세스) | BullMQ 작업 처리: LLM 생성·검사·요약·임베딩, 결과 DB 저장, 진행 이벤트 발행, 미등록 작업 재등록(reconciler) | Postgres, Redis, Claude API, 웹 검색 어댑터, 임베딩 어댑터 |
| **PostgreSQL + pgvector** | 컨테이너 | 모든 영속 데이터 | — |
| **Redis** | 컨테이너 | BullMQ 큐, 이벤트 스트림, 로그인 시도 카운터 | — |
| **Claude API** | 외부 | 텍스트 생성·심사, 서버 도구 `web_search` | — |
| **웹 검색 어댑터** | 워커 내부 모듈 | 고유명사 충돌 검사용 검색. 기본 구현은 Claude API `web_search` 도구(D-09) | Claude API |
| **임베딩 어댑터** | 워커 내부 모듈 | 텍스트 → 384차원 벡터. 기본은 로컬 모델(D-22) | 로컬 모델 파일(최초 1회 다운로드 후 `MODEL_CACHE_DIR`에 캐시) |
| **외부 표절 검사 어댑터** | 워커 내부 모듈 | MVP는 `none` 구현(항상 "검사 안 함" 반환). 2단계에서 실제 API 연결(D-08) | — |

규칙:
- 웹 프로세스는 **Claude API를 직접 호출하지 않는다**(C-4). 웹은 DB 변경 + 작업 등록 + 202 응답까지만 한다.
- 워커는 HTTP 포트를 열지 않는다. 상태 확인은 로그와 BullMQ 지표로 한다(Step 13).
- 웹과 워커는 같은 소스(`src/server/**`)를 공유하며, 프로세스 간 통신은 **Redis(큐·스트림)와 Postgres로만** 한다.
- 웹·워커는 각각 1개 인스턴스로 운영하는 것을 MVP 기준으로 한다(단일 사용자, A-1). 워커 동시성은 큐별 환경 변수(9장)로 조절한다.

### 2.2 런타임 구성도

```mermaid
flowchart LR
    subgraph Client["브라우저"]
        UI["React UI<br/>(서버 컴포넌트 결과 + 클라이언트 컴포넌트)"]
        ES["EventSource<br/>(SSE 수신)"]
    end

    subgraph Web["웹 프로세스 — Next.js"]
        RSC["서버 컴포넌트<br/>(조회: 도메인 서비스 직접 호출)"]
        RH["Route Handler /api/*<br/>(zod 검증 → 도메인 서비스)"]
        SSE["SSE Route Handler<br/>/api/projects/{id}/events"]
        DOM1["도메인 서비스<br/>src/server/domain/*"]
    end

    subgraph Worker["워커 프로세스 — BullMQ Worker"]
        H["작업 핸들러<br/>src/server/jobs/handlers/*"]
        CTX["맥락 조립<br/>src/server/jobs/context"]
        DOM2["도메인 서비스<br/>src/server/domain/*"]
        LLM["LLM 클라이언트<br/>src/server/llm"]
        AD["어댑터<br/>웹 검색 · 임베딩 · 외부 표절(none)"]
        REC["reconciler<br/>(60초 주기)"]
    end

    PG[("PostgreSQL 17<br/>+ pgvector")]
    RD[("Redis 7.4<br/>BullMQ 큐 · Streams")]
    CL["Claude API<br/>(Opus/Sonnet/Haiku,<br/>web_search 도구)"]

    UI -- "HTTP GET (페이지)" --> RSC
    UI -- "fetch /api (JSON)" --> RH
    ES -- "GET (text/event-stream)" --> SSE
    RSC --> DOM1
    RH --> DOM1
    DOM1 -- "SQL (Drizzle)" --> PG
    DOM1 -- "queue.add" --> RD
    SSE -- "XREAD BLOCK" --> RD

    RD -- "작업 전달" --> H
    H --> CTX --> DOM2
    H --> DOM2
    H --> LLM
    H --> AD
    DOM2 -- "SQL" --> PG
    H -- "XADD 진행 이벤트" --> RD
    LLM -- "HTTPS (Messages API)" --> CL
    AD -- "web_search 도구 호출" --> CL
    REC -- "queued 상태 작업 조회" --> PG
    REC -- "재등록(jobId 중복 방지)" --> RD
```

### 2.3 요청 흐름 시퀀스: 생성 요청 → 큐 등록 → 워커 처리 → DB 저장 → SSE 전달

예시는 "② 세계관 설정 문서 생성"이다. 회차 비트·본문 생성, 저작권 검사, 회차 조정안 생성도 같은 골격을 쓴다(작업 종류 목록은 Step 10).

```mermaid
sequenceDiagram
    autonumber
    actor U as 사용자(브라우저)
    participant W as 웹: Route Handler
    participant D as 도메인 서비스(document)
    participant PG as PostgreSQL
    participant R as Redis
    participant K as 워커: 작업 핸들러
    participant C as Claude API

    U->>W: GET /api/projects/{pid}/events (EventSource 연결, Last-Event-ID 있으면 포함)
    W->>R: XREAD BLOCK 15000 STREAMS nowrite:events:{pid} {lastId 또는 $}
    Note over W,U: 15초마다 ": ping" 주석 전송(연결 유지)

    U->>W: POST /api/projects/{pid}/documents/worldbuilding/generate
    W->>W: 세션 확인 → zod로 params/body 검증
    W->>D: requestGeneration(ownerId, pid, "worldbuilding")
    D->>PG: BEGIN — 상태 가드 확인(Step 3), jobs 행 INSERT(status=queued), 커밋
    D->>R: queue("generation").add(type, payload, { jobId: jobs.id })
    D-->>W: { jobId }
    W-->>U: 202 Accepted { jobId }

    R-->>K: 작업 전달
    K->>K: zod로 payload 검증
    K->>PG: jobs.status=running, started_at 기록
    K->>R: XADD nowrite:events:{pid} job.started
    K->>PG: 맥락 조회(승인된 ①, 장르 템플릿, 금지 요소)
    K->>C: messages.create(stream: true, model=LLM_MODEL_GENERATION, cache_control)
    loop 스트리밍 중 2초 간격(또는 진행률 10%p 변화 시)
        K->>R: XADD job.progress { percent, stage }
    end
    C-->>K: 완료(본문 + usage)
    K->>K: zod로 출력 스키마 검증(실패 시 Result.err → 재시도 정책)
    K->>PG: BEGIN — DocumentVersion INSERT(created_by=ai), Document 상태 전이, jobs.status=succeeded, 커밋
    K->>R: queue("check").add(copyright_check, { target, versionId })
    K->>R: XADD job.succeeded { jobId, documentId, versionId }
    R-->>W: XREAD 결과
    W-->>U: event: job.succeeded / id: {streamId} / data: {...}
    U->>U: TanStack Query 무효화 → GET /api/... 로 최신 상태 재조회
```

흐름 규칙:
1. **DB가 진실 원천이다.** SSE 이벤트는 "무엇이 바뀌었는지 알리는 신호"일 뿐이고, 클라이언트는 이벤트를 받으면 API로 최신 상태를 다시 읽는다. 이벤트 유실이 데이터 불일치로 이어지지 않는다.
2. **작업 등록은 커밋 후에 한다.** DB 커밋 뒤 `queue.add`가 실패하면 `jobs` 행이 `queued`로 남는다. 워커의 reconciler가 60초마다 `status=queued AND created_at < now() - interval '60 seconds'`인 행을 찾아 같은 `jobId`로 다시 `add`한다. BullMQ는 같은 `jobId`를 중복 등록하지 않으므로 안전하다.
3. **이벤트 스트림**: 프로젝트마다 Redis Stream 키 `nowrite:events:{projectId}`를 쓰고 `XADD ... MAXLEN ~ 1000`으로 길이를 제한한다. SSE 응답의 `id:`는 Redis Stream ID다. 브라우저가 재연결하며 보낸 `Last-Event-ID` 이후 이벤트부터 다시 보낸다. 스트림에서 이미 잘려 나간 ID면 `event: resync`를 보내 클라이언트가 전체를 다시 조회하게 한다(D-24).
4. **SSE 핸들러 설정**: `export const runtime = 'nodejs'`, `export const dynamic = 'force-dynamic'`. 응답 헤더 `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`. 요청의 `AbortSignal`이 끊기면 Redis 연결을 닫는다. SSE 연결마다 Redis 클라이언트 1개(blocking 전용)를 쓴다.
5. 이벤트 이름 초기값: `job.started`, `job.progress`, `job.succeeded`, `job.failed`, `entity.updated`, `resync`. 페이로드 형식은 Step 9가 확정한다.

### 2.4 큐 구성
프로세스 구성을 정하기 위한 큐 분할만 둔다. 작업 종류별 배정·동시성·우선순위·BullMQ 설정의 원본은 `09-jobs-llm-pipeline` 1.1·2장이다.

| 큐 이름 | 담당 작업 | 동시성 기본값(환경 변수) |
|---|---|---|
| `generation` | J1~J4: `document_generation`, `beat_generation`, `episode_generation`(분량 재조정 포함), `plan_revision` | 2(`WORKER_CONCURRENCY_GENERATION`) |
| `check` | J5~J7: `copyright_check`, `consistency_check`, `input_filter` | 4(`WORKER_CONCURRENCY_CHECK`) |
| `maintenance` | J8~J12: `episode_summary`, `state_extraction`, `text_index`(J10, shingle 색인), `embedding_index`(J11, 임베딩 색인), `review_log_export` | 2(`WORKER_CONCURRENCY_MAINTENANCE`) |

- 작업 번호(J1~J12)는 09 1.1 표와 같다. `maintenance` 큐의 `text_index`·`embedding_index`는 승인 내용 해시가 바뀔 때(TD-11, TE-17) 등록되며 LLM을 쓰지 않는다(09 1.11, 07 14.2 확인, T-010).

---

## 3. 모듈 경계(도메인 레이어)

### 3.1 레이어

| 레이어 | 위치 | 하는 일 | 하지 않는 일 |
|---|---|---|---|
| 표현(Presentation) | `src/app/**`, `src/components/**` | 페이지·컴포넌트 렌더링, Route Handler에서 인증·zod 검증·HTTP 변환 | 비즈니스 규칙, SQL |
| 도메인(Domain) | `src/server/domain/<module>/` | 유스케이스(서비스), 상태 전이 가드, 리포지토리(SQL), 도메인 에러 | HTTP 객체(`Request`/`Response`) 사용, Claude API 호출 |
| 오케스트레이션(Jobs) | `src/server/jobs/` | 작업 등록(`queue.ts`), 작업 핸들러, 생성 맥락 조립, reconciler | 페이지 렌더링 |
| 통합(Integration) | `src/server/llm/`, `src/server/adapters/` | Claude API 호출, 모델 라우팅, 프롬프트 렌더링, 출력 파싱, 외부 공급자 어댑터 | 도메인 테이블 직접 접근 |
| 인프라(Infra) | `src/db/`, `src/server/infra/`, `src/server/config/` | DB·Redis 클라이언트, 로거, 이벤트 발행, 환경 변수 | 비즈니스 규칙 |
| 공용 순수 함수 | `src/lib/` | 글자 수 계산, diff, Result 타입 등 브라우저·서버 공용 순수 코드 | I/O, `server-only` 모듈 import |

### 3.2 도메인 모듈 목록

계획서가 지정한 9개 모듈(project, document, episode, story-state, copyright, plan-revision, llm, jobs, auth)에 승인 기록 전용 모듈 `approval`을 추가한다(D-26). 테이블명은 가칭이며 Step 8이 확정한다.

| 모듈 | 위치 | 책임 | 소유 엔티티(가칭 테이블) | 공개 API 예(초기) |
|---|---|---|---|---|
| `auth` | `src/server/domain/auth/` | 단일 소유자 계정, 로그인/로그아웃, 세션 발급·검증, 로그인 실패 제한 | `users`, `sessions` | `login`, `logout`, `getSessionUser`, `requireOwner` |
| `project` | `src/server/domain/project/` | 프로젝트 생성·조회·설정 변경(장르, 키워드, `total_episodes`, `chars_per_episode`, `length_tolerance`, `forbidden_elements`, 유사도 기준값) | `projects` | `createProject`, `getProject`, `updateProjectSettings` |
| `document` | `src/server/domain/document/` | 기획 문서 6종, 버전 생성·되돌리기·diff, 문서 상태 전이, 의존 관계와 stale 전파, 집필 게이트 판정 | `documents`, `document_versions`, `document_chunks`(임베딩) | `requestGeneration`, `saveHumanEdit`, `approve`, `requestChanges`, `revert`, `isWritingGateOpen` |
| `episode` | `src/server/domain/episode/` | 회차·비트·본문 버전, 회차 상태 전이, 순차 확정 규칙, 확정(잠금), 분량 판정 | `episodes`, `episode_versions` | `requestBeats`, `requestBody`, `saveHumanEdit`, `lock`, `getEpisode` |
| `story-state` | `src/server/domain/story-state/` | 회차 요약, 상태 기록(인물·사실·떡밥), 설정 사전 조회 | `episode_summaries`, `story_states` | `getLatestState`, `applySummary`, `searchTerms`, `listForeshadowing` |
| `copyright` | `src/server/domain/copyright/` | 저작권 검사 요청, 6개 항목 결과 집계·최종 판정, 보고서 보존, 자체 생성물 shingle 색인, 검토 기록 내보내기 | `copyright_reports`, `copyright_findings`, `text_shingles` | `requestCheck`, `getLatestReport`, `recordReport`, `indexText`, `exportReviewLog` |
| `approval` | `src/server/domain/approval/` | 승인 게이트 검사(최신 보고서 `block` 금지, `warn` 사유 필수), `Approval` 기록 | `approvals` | `assertApprovable`, `recordApproval`, `listApprovals` |
| `plan-revision` | `src/server/domain/plan-revision/` | 총 회차 늘리기/줄이기, 하한(확정 회차 수) 검사, 압축안 요청, ④⑤ stale 처리, 조정 전후 비교·되돌리기 | `plan_revisions` | `requestRevision`, `approveRevision`, `revertRevision`, `diffRevision` |
| `llm` | `src/server/llm/` | Claude 클라이언트 래퍼, 모델 라우팅(D-16), 프롬프트 템플릿·장르 템플릿, 출력 zod 스키마, 프롬프트 캐싱, 토큰 사용량 기록 값 반환 | (없음 — 사용량은 핸들러가 `jobs`에 저장) | `createLlmClient`, `modelFor(task)`, `renderPrompt`, `parseOutput` |
| `jobs` | `src/server/jobs/` | 큐 정의·작업 등록, 작업 상태(`jobs` 테이블), 핸들러, 맥락 조립, reconciler, 진행 이벤트 발행 | `jobs` | `enqueue`, `getJob`, `cancelJob`(모두 `queue.ts`에 둔다) |

참고: 상태 머신(전이표·가드)은 각 도메인 모듈의 `state-machine.ts`에 **순수 함수**로 둔다(document, episode, copyright, plan-revision). 규칙의 원천은 Step 3 `spec/02-state-machines.md`이며, 코드와 문서의 상태 코드값은 1:1로 같아야 한다.

### 3.3 의존 규칙
화살표는 "import 할 수 있다"는 뜻이다. 그림에 없는 방향의 import는 금지하고 dependency-cruiser로 CI에서 막는다(`pnpm lint:deps`).

```mermaid
flowchart TD
    APP["src/app, src/components<br/>(표현)"]
    HANDLERS["src/server/jobs/handlers, jobs/context<br/>(오케스트레이션)"]
    QUEUE["src/server/jobs/queue.ts"]
    PLAN["plan-revision"]
    EP["episode"]
    DOC["document"]
    SS["story-state"]
    APR["approval"]
    CR["copyright"]
    PRJ["project"]
    AUTH["auth"]
    LLM["src/server/llm"]
    ADP["src/server/adapters"]
    INFRA["src/db, src/server/infra, src/server/config"]
    LIB["src/lib (순수)"]

    APP --> PLAN & EP & DOC & SS & CR & APR & PRJ & AUTH
    APP --> QUEUE
    HANDLERS --> PLAN & EP & DOC & SS & CR & APR & PRJ
    HANDLERS --> LLM & ADP
    PLAN --> EP & DOC & APR & PRJ
    EP --> DOC & SS & APR & CR & PRJ
    DOC --> APR & CR & PRJ
    SS --> PRJ
    APR --> CR
    CR --> PRJ
    PLAN & EP & DOC & CR & SS --> QUEUE
    LLM --> INFRA
    ADP --> LLM
    ADP --> INFRA
    QUEUE --> INFRA
    PRJ & AUTH & APR & CR & SS & DOC & EP & PLAN --> INFRA
    HANDLERS --> QUEUE & INFRA
```

규칙 목록(dependency-cruiser 규칙 이름과 1:1. 한 규칙을 여러 항목으로 나눌 때는 같은 이름을 반복한다):
1. `no-cross-module-internals`: 다른 도메인 모듈은 그 모듈의 `index.ts`로만 import한다. `@/server/domain/document/repository` 같은 내부 파일 import 금지. 유일한 예외는 `schemas.ts`(Route Handler·클라이언트 폼이 직접 import, 7.4).
2. `domain-no-llm`: `src/server/domain/**`는 `src/server/llm/**`, `src/server/adapters/**`, `src/server/jobs/handlers/**`, `src/server/jobs/context/**`를 import하지 않는다. 도메인이 LLM 작업을 시키려면 `@/server/jobs/queue`의 `enqueue`만 쓴다.
3. `no-circular`: 순환 의존 금지. `copyright`는 `document`/`episode`를 모른다. 검사 대상은 호출자가 `CopyrightTarget { targetType: 'document' | 'episode' | 'project_input', targetId, versionId, text }`로 넘긴다.
4. `app-no-db`: `src/app/**`, `src/components/**`는 `src/db/**`와 리포지토리를 직접 import하지 않는다(도메인 서비스 경유).
5. `client-no-server`: `'use client'` 파일과 `src/components/**`는 `src/server/**`를 import하지 않는다. `src/server/**`의 모든 진입 파일은 첫 줄에 `import 'server-only'`를 둔다(워커 번들에서는 tsup 설정으로 `server-only`를 빈 모듈로 대체). 예외는 `src/server/domain/*/schemas.ts`(7.4), 클라이언트 SSE 구독(`src/hooks/use-project-events.ts`)이 공유하는 `src/server/events/schemas.ts`(08 5.3, D-702), `next.config.ts`가 Next 밖 Node에서 로드하는 `src/server/http/security-headers.ts`이고, 이들은 반대로 `server-only`를 import하지 않는다. `client-no-server`는 `src/hooks/**`에도 적용하고 두 schemas 파일만 허용한다. 누락은 ESLint `nowrite/server-only-first` 규칙과 `tests/unit/config/eslint-server-only.test.ts`가 잡는다. Next 밖 Node 실행(Vitest는 별칭, `tsx` CLI·`drizzle-kit`·Playwright는 `scripts/register-server-only.mjs` 로더 훅)에서도 `server-only`를 빈 모듈로 푼다(D-698).
6. `lib-pure`: `src/lib/**`는 `src/**`의 다른 폴더를 import하지 않는다.
7. `llm-no-domain`: `src/server/llm/**`는 도메인 모듈을 import하지 않는다(프롬프트에 넣을 데이터는 핸들러/맥락 조립기가 인자로 넘긴다).
8. `domain-layer-direction`(보조 규칙): 도메인 모듈 사이 import는 위 그림의 화살표(예: `document` → `approval`·`copyright`·`project`)만 허용한다. 규칙 3의 순환 검사만으로는 `copyright` → `document` 같은 역방향 단일 import를 막지 못해 둔다.

- 규칙 5의 `'use client'` 파일은 dependency-cruiser가 지시문을 읽지 못하므로 `src/server/**` 진입 파일의 `import 'server-only'`가 Next 빌드에서 막는 것으로 갈음한다. `src/components/**`는 dependency-cruiser가 직접 검사한다.
- 규칙 회귀 시험: 위반 예제 `tests/fixtures/depcruise/src/**`를 같은 `.dependency-cruiser.cjs`로 검사해 규칙별 위반 (from → to)을 비교한다(`tests/unit/config/dependency-cruiser.test.ts`). 예제 폴더는 `lint:deps` 대상(`src worker`) 밖이다.

### 3.4 트랜잭션 경계
- 한 유스케이스는 도메인 서비스 함수 1개 = DB 트랜잭션 1개를 기본으로 한다. 서비스는 `db.transaction(async (tx) => ...)` 안에서 같은 `tx`를 다른 모듈 공개 API에 인자로 넘긴다(공개 API는 선택 인자 `tx?: Tx`를 받는다).
- 상태 전이는 대상 행을 `SELECT ... FOR UPDATE`로 잠근 뒤 가드를 검사한다(탭 2개 동시 요청 대비, 00-overview 2.2).
- 트랜잭션 안에서 외부 호출(Claude API, `queue.add`, `XADD`)을 하지 않는다. 커밋 후에 한다(2.3 규칙 2).

---

## 4. 디렉터리 구조

아래 트리를 그대로 만들면 된다. `…`는 같은 패턴의 파일이 더 있다는 뜻이다. API 경로 세부는 08 2장, 화면 라우트 세부는 11 2.1, 스키마 파일 배치는 07 12.1이 원본이다(11 14.2·07 14.2 인계 반영, T-010).

```text
nowrite/
├── .github/
│   └── workflows/
│       └── ci.yml                      # 7.10 CI 파이프라인
├── .husky/
│   └── pre-commit                      # pnpm lint-staged
├── docker/
│   └── postgres/
│       └── init.sql                    # CREATE EXTENSION vector; CREATE DATABASE nowrite_test;
├── eslint-rules/                       # 로컬 ESLint 플러그인 nowrite(7.8, D-473)
│   ├── index.mjs                       # 플러그인 객체 { meta: { name: 'nowrite' }, rules }
│   └── no-unscoped-select.mjs          # 헬퍼 없는 Drizzle 조회 금지(NFR-409, D-479)
├── docs/                               # (선택) 운영 메모. 명세는 spec/에만 둔다
│   └── setup.md                        # 개발 환경 런북(15 2.1, T-011)
├── spec/                               # 명세 문서(이 문서 포함)
├── task/                               # 작업 단위(backlog/open/in-progress/close), 형식은 Step 16
├── scripts/
│   ├── create-owner.ts                 # 소유자 계정 생성 CLI (pnpm owner:create)
│   ├── reset-password.ts               # 비밀번호 재설정 CLI, 그 사용자 세션 전부 삭제 (pnpm owner:reset-password, 12 5.1)
│   ├── check-prompt-version.ts         # CI 6단계 프롬프트 통제 (pnpm check:prompt-version --base <sha>, 10 10.3-1)
│   ├── lib/
│   │   ├── prompt-version.ts           # runCheckPromptVersion·evaluatePromptVersion(git 의존 주입, D-587~D-589·D-603)
│   │   ├── owner-cli.ts                # runCreateOwner·runResetPassword(의존 주입, 종료 코드 반환, D-466)
│   │   ├── read-password.ts            # TTY 숨김 입력 2회·비TTY stdin 첫 줄(D-455)
│   │   └── close-connections.ts        # CLI 종료 시 Redis·Pool 정리
│   └── seed-dev.ts                     # 개발용 샘플 프로젝트 생성 (pnpm db:seed)
├── worker/
│   └── index.ts                        # 워커 진입점: 문서 의존 그래프 검사(D-616), 큐별 Worker 생성, reconciler 시작, SIGTERM 처리
├── src/
│   ├── app/
│   │   ├── layout.tsx                  # 루트 레이아웃(한국어 lang="ko"), `await connection()`으로 모든 페이지 동적 렌더(nonce CSP, D-631)
│   │   ├── page.tsx                    # `/` → /projects 리다이렉트(11 2.1, T-107에서 적용, D-636)
│   │   ├── not-found.tsx               # 없는 프로젝트·회차·보고서·조정(11 4.3)
│   │   ├── globals.css                 # Tailwind 진입, shadcn 테마 토큰·한국어 시스템 글꼴 스택(D-350·D-357)
│   │   ├── (auth)/
│   │   │   └── login/page.tsx          # 로그인(11 5.0), 유효 세션이면 safeNextPath(next)로 리다이렉트(D-638)
│   │   ├── (app)/
│   │   │   ├── layout.tsx              # 세션 확인(requireOwner), 미로그인 시 /login 리다이렉트
│   │   │   ├── usage/page.tsx          # 사용량·운영 화면(D-167, 11 5.10)
│   │   │   └── projects/
│   │   │       ├── page.tsx            # 프로젝트 목록(11 5.1): 현재 탭 첫 페이지를 P-02 서비스로 읽어 initialData로 넘김(T-210, D-731)
│   │   │       ├── new/page.tsx        # 생성 마법사(6장 1): 장르 공개 메타(genre-templates/public-meta.ts)를 props로 넘김(D-92·D-731)
│   │   │       └── [projectId]/
│   │   │           ├── layout.tsx      # 상단 내비·배너·SSE 연결(탭당 1개, D-151)
│   │   │           ├── page.tsx        # 문서 보드(6장 2)
│   │   │           ├── documents/[docType]/page.tsx       # 문서 에디터(6장 3), docType = Document.type 코드값
│   │   │           ├── episodes/page.tsx                  # 회차 목록(6장 4)
│   │   │           ├── episodes/[episodeNumber]/page.tsx  # 회차 에디터(6장 5)
│   │   │           ├── story-state/page.tsx               # 설정 사전·상태 기록 뷰어(6장 6)
│   │   │           ├── reviews/page.tsx                   # 검토 기록(6장 7)
│   │   │           ├── reviews/[reportId]/page.tsx        # 보고서 상세(D-150)
│   │   │           ├── plan-revisions/page.tsx            # 총 회차 조정·조정 이력
│   │   │           └── plan-revisions/[revisionId]/page.tsx # 조정 전후 비교·검토(D-150)
│   │   └── api/
│   │       ├── health/route.ts         # DB·Redis 연결 확인
│   │       ├── auth/login/route.ts
│   │       ├── auth/logout/route.ts    # auth: 'none'(세션 없어도 204, D-450)
│   │       ├── auth/session/route.ts   # A-03 세션 확인
│   │       ├── projects/route.ts       # 목록·생성
│   │       └── projects/[projectId]/
│   │           ├── route.ts            # 조회·설정 변경
│   │           ├── events/route.ts     # SSE
│   │           ├── documents/[docType]/…/route.ts
│   │           ├── episodes/[episodeNumber]/…/route.ts
│   │           ├── copyright-reports/…/route.ts
│   │           ├── plan-revisions/…/route.ts
│   │           └── jobs/[jobId]/route.ts
│   ├── components/
│   │   ├── ui/                         # shadcn/ui 복사본(button.tsx, dialog.tsx, …)
│   │   ├── auth/
│   │   │   ├── login-form.tsx          # 'use client' LoginForm: A-01 호출, 401·429 카운트다운(11 5.0, D-643)
│   │   │   └── logout-button.tsx       # 'use client' A-02 후 nowrite:draft:*·nowrite:wizard 삭제(12-nfr 9.3)
│   │   ├── providers/
│   │   │   └── query-provider.tsx      # 'use client' QueryClientProvider(클라이언트당 QueryClient 1개, D-352)
│   │   ├── common/                     # status-badge.tsx, version-diff.tsx, job-progress.tsx, privacy-notice.tsx(12-nfr 9.2), …
│   │   ├── project/                    # project-list·project-card·gate-label-badge·archive-project-button(11 5.1), wizard/(11 5.2: wizard-state.ts 순수 상태·project-wizard.tsx·chip-input.tsx)
│   │   ├── document/
│   │   ├── episode/
│   │   ├── story-state/
│   │   ├── copyright/
│   │   ├── plan-revision/
│   │   └── usage/                      # 사용량·운영 화면(11 5.10)
│   ├── proxy.ts                        # Next 16 proxy: 요청별 nonce CSP·x-nonce·x-nowrite-path(원래 경로) 헤더, API 포함(12-nfr 5.2, D-632)
│   ├── instrumentation.ts              # Next register(): nodejs 런타임에서 문서 의존 그래프 검사(EC-DOC-04, D-616)
│   ├── hooks/
│   │   ├── use-project-events.ts       # EventSource 구독 → TanStack Query 무효화
│   │   └── use-projects.ts             # P-02 useInfiniteQuery(포커스·30초 재조회, D-114)·P-05/P-06 보관 변경
│   ├── lib/                            # 브라우저·서버 공용 순수 코드
│   │   ├── text/char-count.ts          # D-15 글자 수의 유일한 구현
│   │   ├── text/normalize.ts           # 공백 정규화(D-07 비교용)
│   │   ├── text/offsets.ts             # 본문 구간 좌표 ↔ 에디터 위치 변환(11 8.2)
│   │   ├── diff.ts                     # 두 버전 diff(jsdiff 래퍼, D-79)
│   │   ├── diff.worker.ts              # diff 계산 Web Worker(D-155)
│   │   ├── query/                      # TanStack Query 키·조회 설정(11 10.2)
│   │   │   ├── client.ts               # makeQueryClient(): 쿼리 공통 기본값(D-159·D-352)
│   │   │   └── keys.ts                 # 쿼리 키 팩토리(11 10.2, 화면 작업마다 추가)
│   │   ├── ui/labels.ts                # 상태 코드값 → 한국어 라벨(11 6장)
│   │   ├── ui/project-labels.ts        # 장르·게이트 라벨(11 5.1·6.7)
│   │   ├── ui/relative-time.ts         # 목록 상대 시간(11 1.2, D-163)
│   │   ├── privacy/notice.ts           # 외부 전송 고지 문구·privacyNoticeVersion(12-nfr 9.2, 11 5.2·5.3.1)
│   │   ├── auth/next-path.ts           # safeNextPath(): 같은 출처 경로만 허용, 아니면 /projects(11 5.0, D-638·D-643)
│   │   ├── auth/retry-countdown.ts     # 429 retryAfterSec → 마감 시각·mm:ss 문구(11 5.0, D-643)
│   │   ├── result.ts                   # Result<T, E> 타입과 ok/err 헬퍼
│   │   ├── utils.ts                    # cn()(clsx + tailwind-merge, shadcn/ui 기본 위치)
│   │   └── api-client.ts               # 클라이언트용 fetch 래퍼(에러 JSON → ApiError, fetch 실패·시간 초과 → NetworkError, D-351)
│   ├── db/
│   │   ├── client.ts                   # Drizzle + node-postgres Pool, Db·Tx·DbOrTx 타입
│   │   ├── owner-scope.ts              # 소유자 범위 조회 헬퍼 ownedBy·scoped·findOwned·getOwnedOrThrow(7.7, NFR-409, D-471·D-477)
│   │   ├── schema/                     # 파일별 테이블 배치는 07 12.1이 원본
│   │   │   ├── enums.ts                # pgEnum 정의(02 9.1 상태 코드값과 1:1, 07 4.3)
│   │   │   ├── json-types.ts           # JSONB 컬럼 TS 타입(타입만, 런타임 코드 없음, 07 12.1)
│   │   │   ├── columns.ts              # 공통 컬럼 헬퍼(ts·createdAt·updatedAt·sha256Check·빈 기본값, 테이블 import 없음, D-411·D-419)
│   │   │   ├── auth.ts                 # users, sessions, ownerId() 헬퍼(D-419)
│   │   │   ├── projects.ts             # projects, project_settings_revisions
│   │   │   ├── documents.ts            # documents, document_versions, document_chunks
│   │   │   ├── episodes.ts             # episodes, episode_beats_versions, episode_versions, episode_chunks, consistency_check_results
│   │   │   ├── story-state.ts          # episode_summaries, story_states, dictionary_entries
│   │   │   ├── copyright.ts            # copyright_reports, copyright_findings, copyright_settings_history, text_index_sources, text_shingles, proper_noun_search_cache, review_log_exports
│   │   │   ├── approvals.ts            # approvals
│   │   │   ├── plan-revisions.ts       # plan_revisions
│   │   │   ├── jobs.ts                 # jobs
│   │   │   └── index.ts                # 모든 스키마 re-export
│   │   └── migrations/                 # drizzle-kit generate 결과(SQL, 커밋 대상)
│   └── server/
│       ├── config/
│       │   ├── env.ts                  # zod로 환경 변수 검증, 실패 시 프로세스 종료
│       │   ├── dotenv.ts               # .env의 없는 키만 process.env에 채움(부작용 없는 헬퍼, D-248·D-282)
│       │   └── migration-env.ts        # drizzle.config.ts용 DATABASE_MIGRATION_URL 검증(상대 import만, D-279)
│       ├── infra/
│       │   ├── redis.ts                # ioredis 연결 팩토리(BullMQ용, blocking용 분리)
│       │   ├── logger.ts               # pino 인스턴스, redact 설정
│       │   ├── heartbeat.ts            # 워커 하트비트 키·주기·TTL·기록(12-nfr 8.2)
│       │   └── events.ts               # publishEvent(XADD), readEvents(XREAD)
│       ├── http/
│       │   ├── route.ts                # withRoute(): 세션·Origin 403·본문 1MiB 413·zod·에러→HTTP 매핑·requestId(08 1.4, D-633·D-634)
│       │   ├── security-headers.ts     # 순수 모듈: buildCsp·staticSecurityHeaders·createNonce·ORIGINAL_PATH_HEADER(next.config.ts·proxy 공용, 12-nfr 5.2)
│       │   └── errors.ts               # 도메인 에러 → { status, body } 변환표
│       ├── errors.ts                   # DomainError 기반 클래스 계층(7.3) + ExternalError(Retryable/NonRetryable, 6.1-4)
│       ├── lib/
│       │   └── clock.ts                # Clock(now·sleep) + systemClock(14 2.4, D-387)
│       ├── domain/
│       │   ├── auth/                   # document와 같은 공개 규칙(index.ts·schemas.ts만 외부 import)
│       │   │   ├── index.ts            # 공개 API(login·logout·getSessionUser·resolveSession·createOwner·resetPassword·requireOwner)
│       │   │   ├── service.ts          # createAuthService(deps)·getAuthService() 기본 인스턴스(D-463)
│       │   │   ├── repository.ts       # users·sessions 쿼리, 세션 상한 10개 정리(D-462)
│       │   │   ├── password.ts         # argon2id 해시·검증(파라미터 상수, NFR-402·D-456)
│       │   │   ├── token.ts            # 32바이트 세션 토큰·SHA-256 해시
│       │   │   ├── require-owner.ts    # requireOwner(): 페이지용 세션 확인, 무세션이면 /login?next=<원래 경로> 리다이렉트(11 2.1, D-638·D-642)
│       │   │   ├── cookie.ts           # nowrite_session 쿠키 생성·만료·읽기
│       │   │   ├── client-ip.ts        # 클라이언트 IP 결정(5.4, D-452)
│       │   │   ├── login-limiter.ts    # Redis 로그인 실패 제한기(5.4, D-454)
│       │   │   ├── schemas.ts          # A-01 요청·loginId·새 비밀번호 zod 스키마
│       │   │   └── types.ts
│       │   ├── project/
│       │   ├── document/
│       │   │   ├── index.ts            # 공개 API(이 파일만 외부에서 import)
│       │   │   ├── service.ts          # 유스케이스
│       │   │   ├── repository.ts       # Drizzle 쿼리
│       │   │   ├── state-machine.ts    # 전이표·가드(순수 함수, Step 3)
│       │   │   ├── dependencies.ts     # 6종 의존 그래프·stale 전파(document 전용)
│       │   │   ├── writing-gate.ts     # 집필 게이트 순수 판정 evaluateWritingGate(02 4장, D-611)
│       │   │   ├── schemas.ts          # zod 입력 스키마(Route Handler와 공유)
│       │   │   ├── errors.ts           # 모듈 전용 에러 코드
│       │   │   └── types.ts
│       │   ├── episode/                # document와 같은 파일 구성(+ length.ts: 분량 판정)
│       │   ├── story-state/
│       │   ├── copyright/              # (+ verdict.ts: 최종 판정 집계, registry.ts: 항목 레지스트리, report.ts·report-repository.ts: 보고서 조립·해시 체인 저장, shingle.ts: 연속 일치 계산)
│       │   ├── approval/
│       │   └── plan-revision/
│       ├── jobs/
│       │   ├── queue.ts                # 큐 이름·enqueue()·jobs 행 생성(도메인이 import 가능한 유일한 파일)
│       │   ├── payloads.ts             # 작업 종류별 zod 페이로드 스키마
│       │   ├── queue-config.ts         # 큐 이름·QUEUE_OF·우선순위·시도·타임아웃·취소 불가 종류(09 1.1·2.2·5.2, D-692)
│       │   ├── queue-port.ts           # QueuePort(BullMQ add·remove) 주입 포트(14 2.4)
│       │   ├── job-rows.ts             # jobs 행 생성·시작·종료·취소 요청 헬퍼(09 5.4·5.5)
│       │   ├── service.ts              # J-01~J-03 조회·취소 서비스(getJob·listProjectJobs·cancelJob, queue.ts가 다시 내보냄)
│       │   ├── schemas.ts              # J-01~J-03 요청 zod·커서
│       │   ├── registry.ts             # 작업 종류 → 핸들러 매핑
│       │   ├── runtime.ts              # 큐별 Worker 생성·하트비트·정상 종료(01 5.3)
│       │   ├── reconciler.ts           # queued 행 재등록(60초 주기)
│       │   ├── context/                # 생성 맥락 조립(Step 10)
│       │   │   ├── document-context.ts
│       │   │   └── episode-context.ts
│       │   └── handlers/
│       │       ├── generate-document.ts
│       │       ├── generate-beats.ts
│       │       ├── generate-episode-body.ts
│       │       ├── check-copyright.ts
│       │       ├── check-consistency.ts
│       │       ├── summarize-episode.ts
│       │       ├── generate-plan-revision.ts
│       │       ├── index-embeddings.ts
│       │       └── …
│       ├── llm/
│       │   ├── index.ts                # createLlmClient(LLM_PROVIDER로 구현 선택) + 공개 API re-export
│       │   ├── client.ts               # LlmClient 인터페이스·타입(09 12.1)
│       │   ├── anthropic-client.ts     # Anthropic SDK 구현(스트리밍·대체 모델·무응답 감시)
│       │   ├── fake-client.ts          # 테스트·E2E용 고정 응답 구현(14 3.1)
│       │   ├── models.ts               # 작업 종류 → 모델 ID·effort·maxTokens·캐시 TTL(D-16, 환경 변수로 교체)
│       │   ├── caching.ts              # 블록 A·B 구성, cache_control 변환(09 9장)
│       │   ├── system-block-sources.ts # 블록 A 원문 주입 인터페이스, 기본값은 prompts/shared/* 상수(D-386·D-582)
│       │   ├── retry.ts                # withRetry: 일시 오류 재시도 2·8·30초 + llm.call 로그(09 5.1·11.1)
│       │   ├── structured.ts           # generateValidated: 출력 검증 재요청(09 10.3)
│       │   ├── usage.ts                # UsageAccumulator → jobs.usage(09 11.2)
│       │   ├── pricing.ts              # 가격표·PRICING_VERSION·비용 추정(09 11.2)
│       │   ├── prompts/                # index.ts(PROMPT_VERSION·PROMPT_REGISTRY), render.ts, types.ts, shared/(블록 A·A_review·A_light 원문, project-settings.ts). 작업별 템플릿은 T-206 이후(10 1.1)
│       │   ├── output-schemas/         # 출력 zod 스키마 12종(common·document·episode·check·copyright·summary·plan), index.ts(OUTPUT_SCHEMAS, D-599)
│       │   ├── parse/                  # markers.ts: <<<NOTES>>>·<<<BEAT k>>> 파서(10 4.2, D-600)
│       │   └── genre-templates/        # types.ts, romance-fantasy.ts, modern-fantasy.ts, wuxia.ts, fantasy.ts, guidance.ts, index.ts(arcDefaultsFor) (D-11·D-596)
│       └── adapters/
│           ├── web-search/
│           │   ├── types.ts            # WebSearchProvider 인터페이스
│           │   ├── claude-web-search.ts
│           │   ├── fake.ts
│           │   └── index.ts            # WEB_SEARCH_PROVIDER로 구현 선택
│           ├── embedding/
│           │   ├── types.ts            # EmbeddingProvider 인터페이스
│           │   ├── local-e5.ts
│           │   ├── voyage.ts           # 선택 구현(VOYAGE_API_KEY 필요)
│           │   ├── fake.ts
│           │   └── index.ts
│           └── plagiarism/
│               ├── types.ts            # PlagiarismChecker 인터페이스(D-08)
│               ├── none.ts             # MVP 기본: { status: 'not_checked' } 반환
│               └── index.ts
├── tests/
│   ├── unit/                           # 순수 함수·상태 머신·판정 로직 (*.test.ts)
│   │   ├── config/
│   │   │   ├── dependency-cruiser.test.ts  # 3.3 규칙별 위반 예제 검출 회귀
│   │   │   └── eslint-owner-scope.test.ts  # nowrite/no-unscoped-select 위반·허용 예제 회귀(NFR-409, D-481)
│   │   ├── db/owner-scope.test.ts      # 헬퍼 생성 SQL의 owner_id 조건·타입 거부(가짜 pg 클라이언트, D-478)
│   │   ├── app/api/                    # Route Handler 단위 테스트(서비스 모킹, D-465)
│   │   ├── app/proxy.test.ts           # proxy nonce·전달 헤더·matcher(NFR-406, D-639)
│   │   ├── lib/auth/                   # safeNextPath·429 카운트다운 서식(11 5.0)
│   │   ├── scripts/                    # scripts/lib CLI 단위 테스트(D-466)
│   │   └── server/domain/<module>/     # 도메인 모듈 단위 테스트
│   ├── integration/                    # 실제 Postgres·Redis + 가짜 LLM (*.test.ts)
│   │   ├── api/                        # API 계약 테스트 <module>.contract.test.ts(14 5.1), auth-boundary.contract.test.ts(라우트 목록 무세션 401·Origin 403·본문 413, D-644)
│   │   ├── db/                         # 07 5장 스키마 ↔ DB 카탈로그 대조(컬럼·CHECK·인덱스·FK, D-413), owner-scope.test.ts 사용자 2명 소유자 격리(NFR-409, D-482)
│   │   ├── domain/                     # 도메인 서비스 + 실제 DB(예: auth-sessions.test.ts)
│   │   ├── scripts/                    # CLI 자식 프로세스 실행 테스트(owner:create·reset-password, 임시 git 저장소 check:prompt-version)
│   │   └── llm/                        # 재시도 대기·llm.call 로그 수·캐시 무효화 fake 테스트(NFR-301·603·205, D-406), system-block.test.ts(GWT-413-1, D-591)
│   ├── prompts/                        # 14 3.3 ①~⑦ 프롬프트 계약 테스트(U), __snapshots__/render/(렌더 스냅샷, D-602), fixtures/prompt-vars.ts
│   ├── e2e/                            # Playwright (*.spec.ts)
│   │   ├── global-setup.ts             # 템플릿 DB → nowrite_e2e 복제(14 7.1), E2E 소유자 시드·로그인 실패 키 정리(D-645)
│   │   ├── e2e-env.ts                  # E2E 포트·기준 URL·DB·Redis URL 상수(playwright.config.ts·global-setup 공용)
│   │   ├── auth-boundary.spec.ts       # 페이지 목록 무세션 → /login 리다이렉트(NFR-401, D-635)
│   │   ├── login.spec.ts               # 로그인 화면 401·429 카운트다운·next 처리(11 5.0)
│   │   ├── security-headers.spec.ts    # 실서버 보안 헤더·스크립트 nonce·CSP 위반 0건(NFR-406, D-637)
│   │   └── fixtures.ts                 # test·expect re-export, network-guard localhost-only auto fixture
│   ├── fixtures/                       # LLM 고정 응답 JSON, 샘플 문서·회차 텍스트
│   │   ├── llm/t201/                   # T-201 LLM 계층 테스트 전용 픽스처 세트(default·alt, D-392)
│   │   ├── llm/contract/<promptCode>/  # 출력 스키마별 정상·위반 계약 픽스처(14 3.3 ②, D-601)
│   │   ├── depcruise/src/              # 3.3 의존 규칙 위반·허용 import 예제(lint:deps 대상 밖)
│   │   └── eslint/owner-scope/         # no-unscoped-select 위반·허용 예제(pnpm lint 대상 밖, globalIgnores)
│   └── helpers/                        # 테스트 공통 장치(14 2장), 팩토리 함수
│       ├── assert-fake.ts              # fake가 아닌 공급자면 테스트 전 실패(globalSetup, D-300)
│       ├── auth.ts                     # installTestAuth(): fork DB·접두 Redis·FakeClock auth 서비스 주입(D-467)
│       ├── fake-clock.ts               # FakeClock(advance·sleeps, 14 2.4)
│       ├── fake-llm.ts                 # createFakeLlmStack(FakeLlmClient + withRetry + FakeClock, D-406)
│       ├── contract-fixtures.ts        # 계약 픽스처 로더·검증기(D-601)
│       ├── memory-logger.ts            # 메모리 스트림 pino(로그 줄 검사용)
│       ├── network-guard.ts            # net 연결 차단(deny-all / localhost-only, D-301)
│       ├── no-io.ts                    # unit setupFile: pg·ioredis 생성 금지 + deny-all
│       ├── spec-table.ts               # 명세 마크다운 절·표 파서(명세 표 ↔ 코드 상수 1:1 테스트, D-369)
│       ├── db-catalog.ts               # information_schema·pg_indexes 조회, 07 표·CHECK·indexdef 정규화(D-413·D-421)
│       ├── test-env.ts                 # 테스트 DB·Redis URL 보충(.env), owner/app 접속 URL
│       ├── integration-global.ts       # 템플릿 DB·fork별 복제(14 2.2)
│       ├── integration-setup.ts        # fork별 DATABASE_URL·REDIS_URL, 파일 시작 시 정리
│       ├── redis.ts                    # 키 접두 nowrite:test:<workerId>: 헬퍼(D-304)
│       └── route-list.ts               # src/app의 route.ts·page.tsx 수집 → URL(라우트 그룹 제거·동적 세그먼트 샘플, D-644·D-645)
├── .env.example                        # 9장 환경 변수 전체(비밀값은 빈 값)
├── .gitignore                          # .env*, !.env.example, node_modules, .next, dist, .model-cache
├── .npmrc                              # save-exact=true
├── .nvmrc                              # 24
├── .prettierrc.json
├── .dependency-cruiser.cjs             # 3.3 의존 규칙(pnpm lint:deps)
├── .gitleaks.toml                      # gitleaks 기본 규칙 확장(7.10-5)
├── components.json                     # shadcn/ui CLI 설정(new-york, Tailwind 4 CSS 변수, D-349)
├── docker-compose.yml
├── Dockerfile                          # 대상(target) web / worker 2개
├── drizzle.config.ts
├── eslint.config.mjs
├── next.config.ts
├── package.json
├── playwright.config.ts
├── pnpm-lock.yaml
├── tsconfig.json                       # paths: { "@/*": ["./src/*"] }
├── tsup.config.ts                      # worker/index.ts → dist/worker/index.js
├── vitest.config.ts                    # projects: unit, integration
└── vitest.llm.config.ts                # L 수준(실제 API, CI 제외, 14 2.1)
```

### 4.1 `package.json` 스크립트(초기값)

| 스크립트 | 명령 | 용도 |
|---|---|---|
| `dev` | `next dev` | 웹 개발 서버(포트 3000) |
| `dev:worker` | `tsx watch worker/index.ts` | 워커 개발 실행(파일 변경 시 재시작) |
| `build` | `next build && tsup` | 웹·워커 빌드 |
| `start` | `next start` | 웹 운영 실행 |
| `start:worker` | `node dist/worker/index.js` | 워커 운영 실행 |
| `typecheck` | `tsc --noEmit` | 타입 검사 |
| `lint` | `eslint . --max-warnings 0` | 린트(경고도 실패) |
| `lint:deps` | `depcruise src worker --config .dependency-cruiser.cjs` | 모듈 경계 검사(3.3) |
| `format` / `format:check` | `prettier --write .` / `prettier --check .` | 포맷 |
| `test` | `vitest run --project unit` | 단위 테스트 |
| `test:integration` | `vitest run --project integration` | 통합 테스트(`TEST_DATABASE_URL` 필요) |
| `test:e2e` | `playwright test` | E2E(`LLM_PROVIDER=fake`) |
| `db:generate` | `drizzle-kit generate` | 스키마 변경 → 마이그레이션 SQL 생성 |
| `db:migrate` | `drizzle-kit migrate` | 마이그레이션 적용 |
| `db:studio` | `drizzle-kit studio` | DB 탐색 |
| `db:seed` | `tsx scripts/seed-dev.ts` | 개발용 샘플 데이터 |
| `owner:create` | `tsx scripts/create-owner.ts` | 소유자 계정 생성(로그인 ID 인자, 비밀번호는 프롬프트 입력) |
| `owner:reset-password` | `tsx scripts/reset-password.ts` | 비밀번호 재설정(로그인 ID 인자, 비밀번호는 프롬프트 입력, 그 사용자 세션 전부 삭제, 12 5.1) |
| `check:prompt-version` | `tsx scripts/check-prompt-version.ts` | 프롬프트 버전 통제(`--base <sha>`, 없으면 `git merge-base origin/main HEAD`). CI 6단계(10 10.3-1) |

`src/server/**`를 로드하는 `dev:worker`·`test:e2e`·`db:*`·`owner:*`는 실제 `package.json`에서 `server-only` 로더 훅(`tsx --import ./scripts/register-server-only.mjs` 또는 `NODE_OPTIONS=--import=./scripts/register-server-only.mjs`)을 붙인다(3.3-5, D-698).

---

## 5. 주요 구성 요소 규칙

### 5.1 Route Handler 작성 규칙
- 모든 `/api/*` 핸들러는 `withRoute()`로 감싼다. `withRoute`가 하는 일: ① `requestId`(UUIDv7) 생성·응답 헤더 `X-Request-Id`, ② 세션 확인(`auth: 'required'`가 기본, `/api/auth/login`·`/api/auth/logout`·`/api/health`만 `'none'`, 로그아웃은 세션이 없어도 204라서다(08 A-02, D-450)), ③ 상태 변경 메서드(POST/PUT/PATCH/DELETE)의 `Origin` 헤더가 `APP_BASE_URL`과 다르거나 없으면 403(D-633), ④ 요청 본문 1MiB 초과 413(`Content-Length` 선검사 + 스트림 누적, D-634) 후 params/query/body zod 파싱(순서는 08 1.4), ⑤ 예외를 7.3의 에러 응답으로 변환, ⑥ 요청 로그 1줄.
- 상태 변경은 **Route Handler로만** 한다. Server Actions는 쓰지 않는다(D-23). 이유: Step 9에서 REST 계약과 에러 코드를 문서화하고, 통합 테스트에서 HTTP 단위로 검증하기 위해서다.
- LLM 작업을 시작하는 엔드포인트는 `202 Accepted`와 `{ jobId }`만 돌려준다.

### 5.2 서버 컴포넌트 조회 규칙
- 페이지 데이터는 서버 컴포넌트에서 도메인 서비스 공개 API를 직접 호출해 읽는다(`/api`를 다시 fetch하지 않는다).
- 이후 변경·실시간 갱신은 클라이언트 컴포넌트가 TanStack Query로 `/api`를 호출한다. 서버 컴포넌트에서 읽은 값은 `initialData`로 넘긴다.

### 5.3 작업(job) 규칙
- 작업 1건 = `jobs` 행 1개 = BullMQ job 1개이며 BullMQ `jobId`는 `jobs.id`와 같다.
- 핸들러는 시작 시 payload를 zod로 검증하고, 대상 엔티티의 현재 상태가 작업 시작 시점의 기대 상태와 다르면(예: 사용자가 그 사이 직접 편집) 결과를 저장하지 않고 `jobs.status=canceled`로 끝낸다. 구체 판단 기준은 Step 10.
- 핸들러는 진행 이벤트를 2초에 1회 이하로 발행한다.
- 워커 종료(SIGTERM) 시 `worker.close()`로 진행 중 작업이 끝날 때까지 최대 30초 기다린 뒤 종료한다.

### 5.4 인증 방식(단일 소유자, D-05)
- 계정 생성은 웹 화면이 아니라 CLI(`pnpm owner:create <loginId>`)로만 한다. `users`에 이미 1명이 있으면 CLI는 오류로 끝난다.
- loginId는 소문자로 정규화해 조회·저장한다. A-01 로그인과 `owner:create`·`owner:reset-password`가 같은 `normalizeLoginId`(`schemas.ts`)를 쓴다(07 5.1, D-567·D-570).
- 비밀번호: 최소 12자, argon2id(`@node-rs/argon2` 기본 파라미터) 해시 저장.
- CLI 비밀번호 입력: `owner:create`·`owner:reset-password`는 TTY면 숨김 입력 2회(확인), TTY가 아니면 stdin 첫 줄로 받는다. 인자·환경 변수로는 받지 않는다(셸 기록·프로세스 목록 노출 방지, D-455).
- 세션: 로그인 성공 시 32바이트 난수 토큰을 만들어 쿠키 `nowrite_session`(HttpOnly, `SameSite=Lax`, `Path=/`, 운영 환경 `Secure`)에 넣고, DB `sessions`에는 토큰의 SHA-256 해시와 만료 시각(`SESSION_TTL_HOURS`, 기본 168시간)을 저장한다.
- 로그인 실패 제한: 같은 IP에서 15분 동안 5회 실패하면 15분간 로그인 요청에 429를 돌려준다(Redis 키 `nowrite:login-fail:{ip}`, TTL 900초).
- 실패 제한 창: 고정 창이다. 첫 실패에 `INCR` + `EXPIRE NX 900`, 카운트 ≥ 5면 비밀번호를 검사하지 않고 429이며 `retryAfterSec`·`Retry-After`는 키 PTTL을 초 단위로 올림(1~900)한다. 로그인 성공은 카운터를 지우지 않는다(D-453·D-454).
- 페이지 경계: `(app)/layout.tsx`가 `requireOwner()`를 호출한다. 쿠키가 없거나 형식이 아니면 DB를 조회하지 않고, 세션이 없거나 만료면 `/login?next=<원래 경로>`로 리다이렉트한다. 원래 경로는 proxy가 넘긴 요청 헤더 `x-nowrite-path`(`pathname + search`)에서 읽는다(D-638·D-642).
- 클라이언트 IP: `X-Forwarded-For`의 마지막 값(같은 호스트 리버스 프록시가 붙인 값, 8.3) → `X-Real-IP` → `'unknown'` 순으로 정한다. 앞쪽 XFF 값은 위조할 수 있어 쓰지 않으며, IP 형식이 아니면 `sessions.ip`에 null로 저장한다(D-452).

---

## 6. 외부 의존 어댑터 인터페이스 원칙

### 6.1 공통 원칙
1. **인터페이스 우선**: 외부 서비스마다 `types.ts`에 인터페이스를 두고, 호출자(핸들러·도메인)는 인터페이스 타입만 안다. 구현 선택은 `index.ts`의 팩토리가 환경 변수로 한다.
2. **가짜 구현 필수**: 모든 어댑터는 `fake` 구현을 가진다. 단위·통합·E2E 테스트는 외부 네트워크 없이 돌아야 한다(`LLM_PROVIDER=fake`, `WEB_SEARCH_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`).
3. **타임아웃 명시**: 모든 외부 호출에 `AbortSignal` 타임아웃을 건다. 초기값은 Claude 생성(스트리밍) 300초, Claude 심사·요약 120초, 웹 검색 60초, 임베딩 30초(배치당). 확정값(`countTokens` 30초·스트림 무응답 60초·작업 마감 포함)은 09 5.3이다.
4. **에러 분류**: 어댑터는 원본 에러를 `RetryableExternalError`(HTTP 429·500·502·503·504·529, 네트워크 오류, 타임아웃) 또는 `NonRetryableExternalError`(400·401·403·404, 출력 스키마 위반이 재시도 한도를 넘은 경우)로 바꿔 던진다. 워커는 후자를 BullMQ `UnrecoverableError`로 감싸 재시도하지 않는다.
5. **증빙 메타데이터 반환**: 결과에 공급자 이름(`provider`), 모델/버전(`model`), 호출 시각, (LLM이면) 토큰 사용량을 함께 돌려준다. `CopyrightReport`는 "검사 시각·모델 버전"을 보존해야 하므로(00-overview 7.3) 이 값을 그대로 저장한다.
6. **비밀값 격리**: API 키는 `src/server/config/env.ts`에서만 읽고, 어댑터 생성자에 주입한다. 로그에 남기지 않는다(7.5 redact).
7. **원문 최소 전송**: 외부로 보내는 텍스트는 해당 작업에 필요한 범위로 한정한다(예: 고유명사 검사는 고유명사 목록만 보낸다).

### 6.2 인터페이스 초기 정의

LLM 클라이언트(`src/server/llm/client.ts`)와 웹 검색 어댑터는 09 12.1·12.2가 원본이다(D-132). 아래는 그 코드 블록을 그대로 옮긴 것이고, 임베딩·표절 인터페이스는 이 절이 원본이다(09 12.3).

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

// src/server/adapters/web-search/types.ts
export interface WebSearchHit { title: string; url: string; snippet: string; pageAge?: string | null }
export interface WebSearchResult { hits: WebSearchHit[]; provider: string; model: string | null; searchedAt: string; usage: LlmUsage | null }
export interface WebSearchProvider {
  readonly name: 'claude' | 'fake';
  search(query: string, opts: { maxResults: number; signal: AbortSignal; jobId: string }): Promise<WebSearchResult>;
}

// src/server/adapters/embedding/types.ts
export interface EmbeddingProvider {
  readonly name: string;               // 'local' | 'voyage' | 'fake'
  readonly model: string;              // 예: 'Xenova/multilingual-e5-small'
  readonly dimensions: number;         // 384 (pgvector 컬럼 차원과 일치해야 함)
  embed(texts: string[], kind: 'query' | 'passage'): Promise<number[][]>;
}

// src/server/adapters/plagiarism/types.ts  (MVP: 'none' 구현만, D-08)
export type PlagiarismResult =
  | { status: 'not_checked'; provider: string }
  | { status: 'checked'; provider: string; matches: { start: number; end: number; source: string; score: number }[] };
export interface PlagiarismChecker {
  readonly name: string;               // 'none'
  check(text: string, opts: { signal?: AbortSignal }): Promise<PlagiarismResult>;
}
```

### 6.3 어댑터별 결정
| 어댑터 | MVP 기본 구현 | 교체 방법 | 주의 |
|---|---|---|---|
| LLM | Anthropic SDK(`LLM_PROVIDER=anthropic`) | `fake`(테스트) | 프롬프트 캐싱: 시스템 프롬프트와 승인된 설정 문서 블록에 `cache` TTL(`'5m'`·`'1h'`, 09 12.1) 지정. 캐시 대상 블록은 작업마다 같은 순서로 배치해야 적중한다(배치 순서는 Step 10·11) |
| 웹 검색 | Claude API 서버 도구 `web_search`(`WEB_SEARCH_PROVIDER=claude`, D-09). 도구 버전 문자열은 착수 시점 SDK 문서 기준으로 `claude-web-search.ts` 한 곳에 상수로 고정 | 별도 검색 API 구현 추가 후 환경 변수 전환 | 별도 검색 API 키가 필요 없다. 검색 호출 모델은 `LLM_MODEL_REVIEW` |
| 임베딩 | 로컬 `Xenova/multilingual-e5-small`(384차원, `EMBEDDING_PROVIDER=local`, D-22) | `voyage`(`VOYAGE_API_KEY` 필요) | 공급자·모델을 바꾸면 차원이 달라질 수 있으므로 전체 재색인 마이그레이션이 필요하다. 벡터 행마다 `embedding_model`을 저장한다 |
| 외부 표절 검사 | `none`(`PLAGIARISM_PROVIDER=none`, D-08) | 2단계에 실제 구현 추가 | 결과 `not_checked`는 판정에 영향을 주지 않고 보고서에 "외부 표절 검사 미실시"로 기록한다 |

---

## 7. 코딩 컨벤션

### 7.1 네이밍

| 대상 | 규칙 | 예 |
|---|---|---|
| 파일·폴더 | kebab-case(React 컴포넌트 파일 포함) | `document-editor.tsx`, `state-machine.ts` |
| Next.js 예약 파일 | 프레임워크 규칙 그대로 | `page.tsx`, `route.ts`, `layout.tsx` |
| 동적 세그먼트 | camelCase | `[projectId]`, `[episodeNumber]`, `[docType]` |
| 변수·함수 | camelCase, 함수는 동사로 시작 | `requestGeneration`, `isWritingGateOpen` |
| 타입·인터페이스·클래스·React 컴포넌트 | PascalCase, 인터페이스에 `I` 접두어 금지 | `DocumentVersion`, `LlmClient` |
| 상수 | UPPER_SNAKE_CASE | `MAX_LENGTH_ADJUST_ATTEMPTS = 2` |
| DB 테이블 | snake_case 복수형 | `document_versions`, `copyright_reports` |
| DB 컬럼 | snake_case(Drizzle `casing: 'snake_case'`로 TS camelCase와 자동 매핑) | `char_count` ↔ `charCount`, `locked_at` ↔ `lockedAt` |
| enum·코드값(DB·API·코드 공통) | snake_case 소문자 문자열, 00-overview·Step 3 코드값 그대로 | `project_brief`, `copyright_check`, `pass`/`warn`/`block` |
| API JSON 필드 | camelCase(D-25) | `{ "charCount": 5320, "lockedAt": "2026-12-28T03:00:00.000Z" }` |
| API URL 경로 | kebab-case 복수 명사 + camelCase 파라미터 | `/api/projects/{projectId}/plan-revisions` |
| 에러 코드 | UPPER_SNAKE_CASE, `<영역>_<사유>` | `DOCUMENT_INVALID_TRANSITION`, `WRITING_GATE_CLOSED` |
| 큐 이름·작업 종류 | snake_case | 큐 `generation`, 작업 `generate_document` |
| Redis 키 | `nowrite:` 접두어 + 콜론 구분 | `nowrite:events:{projectId}` |
| 환경 변수 | UPPER_SNAKE_CASE | `LLM_MODEL_GENERATION` |
| 테스트 파일 | `<대상>.test.ts`(Vitest), `<흐름>.spec.ts`(Playwright) | `char-count.test.ts`, `writing-gate.spec.ts` |

- **식별자·시간 형식**: 기본키는 UUIDv7(`uuid` 타입). 회차는 내부적으로 `id`를 쓰고 URL에는 사람이 읽는 `episodeNumber`(1부터)를 쓴다. 시각은 DB `timestamptz`(UTC), API는 ISO 8601 UTC 문자열(`...Z`), 화면 표시는 `Asia/Seoul`.
- **도메인 용어**: 코드 식별자는 00-overview 7장의 식별자를 영어 그대로 쓴다(예: `writingGate`, `storyState`, `foreshadowing`, `cliffhanger`). 새 용어가 필요하면 00-overview 용어집에 먼저 추가한다.

### 7.2 TypeScript 규칙
- `tsconfig.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`, `verbatimModuleSyntax: true`, `target: "ES2023"`, `moduleResolution: "bundler"`.
- `any` 금지(`@typescript-eslint/no-explicit-any: error`). 외부 입력은 `unknown`으로 받고 zod로 좁힌다.
- non-null 단언(`!`) 금지(테스트 파일 제외).
- 상태·종류 분기는 판별 유니온 + `switch`로 쓰고, `default`에서 `assertNever(x)`를 호출해 누락을 컴파일 오류로 만든다.
- `enum` 키워드 대신 `as const` 배열 + 유니온 타입을 쓴다. DB `pgEnum`은 같은 배열에서 만든다(`src/db/schema/enums.ts`).
  ```ts
  export const DOCUMENT_TYPES = ['project_brief', 'worldbuilding', 'characters', 'arc_structure', 'episode_outline', 'style_guide'] as const;
  export type DocumentType = (typeof DOCUMENT_TYPES)[number];
  export const documentTypeEnum = pgEnum('document_type', DOCUMENT_TYPES);
  ```
- 처리되지 않는 Promise 금지(`@typescript-eslint/no-floating-promises: error`).

### 7.3 에러 처리 방식
**원칙: 도메인 서비스는 예외(도메인 에러 클래스)를 던지고, `Result<T, E>`는 "실패가 정상 흐름의 일부인 순수 함수"에서만 쓴다**(D-30).

| 상황 | 방식 | 예 |
|---|---|---|
| 유스케이스 실패(가드 위반, 없음, 충돌) | `DomainError` 하위 클래스 throw | `approve()`에서 최신 판정이 `block` → `throw new GateError('COPYRIGHT_BLOCKED', ...)` |
| 상태 전이 가능 여부 판단 | `Result` 반환 | `canTransition(from, event): Result<DocumentStatus, TransitionDenied>` |
| LLM 출력 파싱 | `Result` 반환 | `parseOutput(schema, text): Result<T, OutputSchemaError>` → 핸들러가 재시도 판단 |
| 외부 호출 실패 | 어댑터가 분류된 에러 throw(6.1-4) | `RetryableExternalError` |
| 프로그래머 오류·예상 못 한 예외 | 그대로 전파 → 500 | — |

```ts
// src/lib/result.ts
export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });
```

도메인 에러 계층(`src/server/errors.ts`)과 HTTP 매핑:

| 클래스 | HTTP 상태 | 용도 | 코드 예 |
|---|---|---|---|
| `ValidationError` | 400 | zod 실패, 값 범위 위반 | `VALIDATION_ERROR` |
| `UnauthenticatedError` | 401 | 세션 없음·만료 | `UNAUTHENTICATED` |
| `ForbiddenError` | 403 | 다른 `owner_id` 데이터 접근, Origin 불일치 | `FORBIDDEN` |
| `NotFoundError` | 404 | 대상 없음(소유자가 다른 경우도 404로 숨김) | `PROJECT_NOT_FOUND` |
| `ConflictError` | 409 | 상태 전이 불가, 동시 수정 충돌, 진행 중 작업 중복 | `DOCUMENT_INVALID_TRANSITION`, `JOB_ALREADY_RUNNING` |
| `GateError` | 422 | 승인·진행 게이트 미충족 | `COPYRIGHT_BLOCKED`, `WARN_REASON_REQUIRED`, `WRITING_GATE_CLOSED`, `EPISODE_ORDER_VIOLATION`, `TOTAL_BELOW_LOCKED_COUNT` |
| `GoneError` | 410 | 만료된 리소스(내보내기 파일 만료 등, 08 9.2·D-112) | `EXPORT_EXPIRED` |
| `PayloadTooLargeError` | 413 | 요청 본문 1MiB 초과(12-nfr 5.4·08 6.1, D-172) | `PAYLOAD_TOO_LARGE` |
| `RateLimitError` | 429 | 로그인 실패 제한 | `TOO_MANY_LOGIN_ATTEMPTS` |
| (그 외 모든 예외) | 500 | 예상 못 한 오류 | `INTERNAL_ERROR` |

- 에러 응답 형식(모든 `/api` 공통): `{ "error": { "code": "COPYRIGHT_BLOCKED", "message": "저작권 판정이 차단이라 승인할 수 없습니다.", "details": { ... }, "requestId": "..." } }`. `message`는 한국어로 사용자에게 그대로 보여 줄 수 있는 문장이다. 500 응답에는 스택·내부 메시지를 넣지 않는다.
- 전체 에러 코드 목록과 엔드포인트별 대응은 Step 3(가드)·Step 9(API)가 확정한다. 위 코드들은 그 문서들이 쓸 이름의 초기값이다.
- `catch` 블록에서 에러를 삼키지 않는다. 잡았으면 ① 다른 에러로 바꿔 다시 던지거나 ② `logger.error({ err }, ...)` 후 명시적인 대체 동작을 한다.

### 7.4 입력 검증(zod)
- **검증 위치 4곳**: ① Route Handler의 params/query/body(`withRoute`), ② 작업 페이로드(핸들러 시작 시 `payloads.ts` 스키마), ③ LLM 출력(`src/server/llm/output-schemas/`), ④ 환경 변수(`src/server/config/env.ts`, 프로세스 시작 시 1회).
- 요청 스키마는 도메인 모듈의 `schemas.ts`에 두고 Route Handler와 클라이언트 폼이 같은 스키마를 import한다(클라이언트용은 `schemas.ts`가 `server-only`를 import하지 않도록 `src/server/domain/*/schemas.ts`를 예외로 둔다. dependency-cruiser 규칙 5의 허용 목록에 명시).
- 객체 스키마는 `z.strictObject`를 기본으로 해 모르는 필드를 400으로 거절한다.
- 문자열 입력에는 반드시 최대 길이를 둔다. 초기값: 짧은 텍스트(제목·키워드 1개) 200자, 승인 사유 2,000자, AI 수정 요청 지시 4,000자, 문서 본문 200,000자, 회차 본문 30,000자. 확정값은 Step 4·5·13.

### 7.5 로깅
- 라이브러리: pino. 운영은 JSON 한 줄, 개발은 `pino-pretty`. 레벨은 `LOG_LEVEL`(기본 `info`).
- 레벨 기준: `error` = 사용자 작업 실패·예상 못 한 예외, `warn` = 재시도 발생·게이트 거절·분량 재조정 한도 초과, `info` = 요청 1줄·작업 시작/종료·상태 전이, `debug` = 프롬프트 토큰 수·캐시 적중 등 상세.
- 공통 필드: `requestId`(웹), `jobId`·`jobType`·`attempt`(워커), `projectId`, `ownerId`, `durationMs`. LLM 호출은 `model`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWrite5mTokens`, `cacheWrite1hTokens`, `webSearchRequests`를 남긴다(09 12.1 `LlmUsage`).
- **원고·문서 본문은 로그에 남기지 않는다**. 대신 `textLength`(글자 수)와 `textSha256` 앞 12자리를 남긴다. 사용자 입력 원문(키워드·금지 요소 포함)도 같다.
- redact 경로: `req.headers.cookie`, `req.headers.authorization`, `*.password`, `*.apiKey`, `*.ANTHROPIC_API_KEY`, `*.VOYAGE_API_KEY`, `*.token`, `*.webhookUrl`(12-nfr 11장, `ALERT_WEBHOOK_URL`).

### 7.6 React·UI 규칙
- 서버 컴포넌트가 기본이다. `'use client'`는 상태·이벤트 핸들러·EventSource가 필요한 컴포넌트에만 붙인다.
- 글자 수 표시는 반드시 `src/lib/text/char-count.ts`의 `countChars()`를 쓴다(D-15, 서버 판정과 같은 함수).
- 사용자에게 보이는 문구는 한국어로 쓰고, 상태 코드값을 그대로 노출하지 않는다(코드값 → 한국어 라벨 매핑은 Step 12).

### 7.7 DB·마이그레이션 규칙
- 스키마 변경은 `src/db/schema/*.ts` 수정 → `pnpm db:generate` → 생성된 SQL 검토 → 커밋. 생성된 마이그레이션 SQL을 손으로 고칠 때는 PR 설명에 이유를 적는다.
- 운영 데이터가 있는 상태에서의 파괴적 변경(컬럼 삭제·이름 변경)은 "추가 → 이전 → 삭제" 2단계 마이그레이션으로 나눈다.
- 모든 도메인 테이블은 `id`(uuid PK), `owner_id`(uuid, NOT NULL, `users.id` FK), `created_at`(timestamptz, 기본 `now()`)을 가진다. 변경 가능한 테이블은 `updated_at`도 가진다(D-05).
- 테이블마다 행 수명 분류를 따른다. 분류·테이블 목록의 원본은 07 1.3이고, 아래는 그 요약이다(D-94, T-010).
  | 분류 | 의미 | 강제 방법 | 테이블 |
  |---|---|---|---|
  | append-only | INSERT만. UPDATE·DELETE 불가 | 리포지토리에 수정·삭제 함수 없음 + DB 트리거 `forbid_update_delete`(07 9.1) | `document_versions`, `episode_beats_versions`, `episode_versions`, `consistency_check_results`, `episode_summaries`, `story_states`, `approvals`, `copyright_reports`, `copyright_findings`, `copyright_settings_history`, `project_settings_revisions` |
  | 제한 갱신 | 정해진 컬럼만 UPDATE, DELETE 불가 | 트리거 `plan_revisions_guard`(07 9.2). 리포지토리 update 함수가 바꾸는 컬럼은 05 AC-350-1 | `plan_revisions` |
  | 상태 행 | UPDATE 가능, DELETE 불가(D-51) | 트리거 `forbid_delete` | `projects`, `documents` |
  | 상태 행(조건부 삭제) | UPDATE 가능, `status = pending`일 때만 DELETE(TE-20, 03 FR-107) | 트리거 `episodes_delete_guard` | `episodes` |
  | 운영 행 | UPDATE·DELETE 가능 | 없음 | `users`, `sessions`, `jobs`, `review_log_exports` |
  | 파생 색인·캐시 | 원본에서 다시 만들 수 있음. 교체 시 DELETE | 없음 | `dictionary_entries`, `document_chunks`, `episode_chunks`, `text_index_sources`, `text_shingles`, `proper_noun_search_cache` |
- append-only·제한 갱신 테이블의 리포지토리에는 삭제 함수를 만들지 않고, append-only 테이블에는 수정 함수도 만들지 않는다.
- 모든 조회 쿼리는 `owner_id = :ownerId` 조건을 포함한다(리포지토리 함수의 첫 인자가 `ownerId`). 이 조건은 `@/db/owner-scope` 헬퍼로만 붙인다(T-108, D-471·D-477).
  - 조회: `scoped(db, ownerId).select(fields?).from(table, ...conds)`·`selectDistinct`·`count`. `from()`이 돌려주는 빌더에는 `where()`가 없어 소유자 조건을 덮어쓸 수 없다. 추가 조건은 `from`의 가변 인자로 넘긴다.
  - 단건: `findOwned(db, ownerId, table, id)` → 행 또는 `null`, `getOwnedOrThrow(db, ownerId, table, id, notFoundCode)` → 없거나 다른 소유자면 같은 `NotFoundError`(존재 여부 비노출, 7.3).
  - 갱신·삭제·조인 조건: `ownedBy(table, ownerId, ...conds)`. 조인은 기준 테이블의 `owner_id`만 강제하고 조인 대상에도 `ownedBy`를 권고한다(D-472).
  - `owner_id`가 없는 테이블(`OwnedTable` 타입이 거부)은 `users`·`sessions`뿐이고, 이 두 테이블은 auth 리포지토리(`src/server/domain/auth/repository.ts`)에서만 직접 조회한다.
  - 소유자와 무관한 시스템 범위 조회(reconciler 스캔 등)는 `// eslint-disable-next-line nowrite/no-unscoped-select -- <사유>`로 예외 처리하고 사유를 반드시 적는다(D-473). 정적 검사는 7.8 `nowrite/no-unscoped-select`.

### 7.8 린트·포맷 설정
- ESLint(`eslint.config.mjs`): `typescript-eslint`의 `strictTypeChecked` + `stylisticTypeChecked`, `eslint-config-next`(core-web-vitals), 추가 규칙:
  - `@typescript-eslint/no-explicit-any: error`, `@typescript-eslint/no-floating-promises: error`, `@typescript-eslint/no-non-null-assertion: error`(tests 제외)
  - `no-console: error`(`scripts/**` 제외 — 로그는 pino 사용)
  - `import/order`: builtin → external → `@/` 내부 → 상대 경로, 그룹 사이 빈 줄
  - `@typescript-eslint/consistent-type-imports: error`
  - `nowrite/no-unscoped-select: error`(로컬 플러그인 `eslint-rules/`, 7.7·NFR-409, D-473·D-479): 수신 객체 타입이 Drizzle `PgDatabase`·`PgTransaction` 계열이면 `select`·`selectDistinct`·`selectDistinctOn`·`$count`·`query.<table>.findFirst/findMany`(`with(cte).select()` 포함)를 오류로 잡는다. 타입 정보가 없으면 `db`·`tx`·`getDb()` 이름으로 판정한다. raw SQL `execute()`는 범위 밖이다. 적용 `src/**/*.{ts,tsx}`·`worker/**/*.ts`·`scripts/**/*.ts`, 제외 `src/db/owner-scope.ts`(헬퍼 자체)·`src/server/domain/auth/repository.ts`(`users`·`sessions`, 07 1.1)·`tests/**`. 위반 픽스처 `tests/fixtures/eslint/**`는 `globalIgnores`로 빼고 회귀 테스트만 검사한다(D-480·D-481)
  - 테스트 건너뜀·집중 금지(14 1.1-5): `tests/**/*.test.ts`에 `vitest/no-disabled-tests`·`vitest/no-focused-tests`, `tests/e2e/**/*.spec.ts`에 `playwright/no-skipped-test`·`playwright/no-focused-test`(모두 `error`)
- Prettier(`.prettierrc.json`):
  ```json
  { "printWidth": 100, "singleQuote": true, "semi": true, "trailingComma": "all", "arrowParens": "always", "endOfLine": "lf" }
  ```
- lint-staged: `*.{ts,tsx}` → `eslint --fix --max-warnings 0 --no-warn-ignored`(`globalIgnores` 대상 파일 경고 억제, D-485) + `prettier --write`, `*.{json,md,css,yml}` → `prettier --write`.
- `spec/**/*.md`는 Prettier 대상에서 제외한다(`.prettierignore`). 명세 문서의 표 정렬을 바꾸지 않기 위해서다.

### 7.9 커밋·브랜치 규칙
- **커밋 메시지**: Conventional Commits(D-28). 형식 `<type>(<scope>): <요약>`, 요약은 한국어 또는 영어 50자 이내, 마침표 없음.
  - type: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `build`, `ci`, `perf`
  - scope: 도메인 모듈 이름(`project`, `document`, `episode`, `story-state`, `copyright`, `approval`, `plan-revision`, `llm`, `jobs`, `auth`) 또는 `db`, `ui`, `infra`, `deps`, `spec`
  - 예: `feat(document): stale 전파 구현`, `fix(episode): 순차 확정 가드 누락 수정`, `docs(spec): generate Step 2`
  - 본문에 관련 작업 ID(`task/`의 작업 파일 ID, 형식은 Step 16)를 `Refs: <task-id>`로 적는다.
- **브랜치**: 기본 브랜치 `main`. 작업 브랜치는 `<type>/<task-id>-<짧은-설명>`(kebab-case, 예: `feat/T-012-writing-gate`). `main`에 직접 push하지 않는다.
- **머지**: PR + CI 전체 통과 후 squash merge. squash 커밋 제목도 Conventional Commits 형식을 지킨다.
- **커밋 금지 대상**: `.env`(`.env.example`만 커밋), 모델 캐시(`.model-cache/`), 빌드 산출물(`.next/`, `dist/`).

### 7.10 CI 파이프라인(`.github/workflows/ci.yml`)
PR과 `main` push마다 아래 순서로 실행하고, 하나라도 실패하면 머지할 수 없다. 단계·명령의 원본은 14 9.3이다(T-010). 잡 구성과 집계 잡 `ci`(`main` 브랜치 보호의 유일한 필수 상태 검사)도 14 9.3을 따른다.
1. 설치: `pnpm install --frozen-lockfile`
2. 포맷: `pnpm format:check`
3. 린트: `pnpm lint` 와 `pnpm lint:deps` — ESLint 규칙에 `vitest/no-disabled-tests`·`vitest/no-focused-tests`·`playwright/no-skipped-test`·`playwright/no-focused-test` 오류
4. 타입: `pnpm typecheck`
5. 비밀값·의존성: `gitleaks detect --source . --redact`(전체 이력) 와 `pnpm audit --prod --audit-level high` — NFR-404·408(12-nfr 5.7), DoD-14
6. 프롬프트 통제: `pnpm check:prompt-version --base "$BASE_SHA"`(`tsx scripts/check-prompt-version.ts`) — 10 10.3-1. `static` 잡에서 실행하고 base는 `pull_request.base.sha || event.before`(D-588)
7. 단위: `pnpm test --coverage` — 14 9.4 임계값 미달 시 실패(T-607 전까지는 보고만, 15 0.1-6)
8. 통합: `pnpm test:integration --shard=${i}/4 --coverage --passWithNoTests` — `docker compose up -d --wait postgres redis`(`pgvector/pgvector:pg17`, `redis:7.4-alpine`. 서비스 컨테이너는 postgres `command`·`init.sql` 마운트를 지원하지 않음). 4개 잡 병렬
9. 빌드: `pnpm build` — 번들 비밀값 검사 포함(NFR-404, T-606에서 추가)
10. E2E: `pnpm test:e2e` — `LLM_PROVIDER=fake`, `WEB_SEARCH_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`, axe 포함
11. 추적·커버리지 합산: `tsx scripts/check-traceability.ts` · `tsx scripts/report-transition-coverage.ts` · `tsx scripts/merge-coverage.ts` — 7·8·10 산출물 필요(`needs`)

---

## 8. 로컬 개발 환경

### 8.1 `docker-compose.yml`
웹·워커는 호스트에서 `pnpm`으로 실행하고, Postgres·Redis만 컨테이너로 띄운다.

```yaml
services:
  postgres:
    image: pgvector/pgvector:pg17
    command: ["postgres", "-c", "shared_preload_libraries=pg_stat_statements", "-c", "log_statement=ddl"]
    environment:
      POSTGRES_USER: nowrite
      POSTGRES_PASSWORD: nowrite
      POSTGRES_DB: nowrite
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./docker/postgres/init.sql:/docker-entrypoint-initdb.d/init.sql:ro
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U nowrite -d nowrite"]
      interval: 5s
      timeout: 3s
      retries: 10
  redis:
    image: redis:7.4-alpine
    command: ["redis-server", "--appendonly", "yes", "--maxmemory-policy", "noeviction"]
    ports:
      - "6379:6379"
    volumes:
      - redisdata:/data
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 5s
      timeout: 3s
      retries: 10
volumes:
  pgdata:
  redisdata:
```

`docker/postgres/init.sql`(15 2.2, D-189):
```sql
-- docker/postgres/init.sql (POSTGRES_USER=nowrite 슈퍼유저로 최초 1회 실행)
CREATE ROLE nowrite_owner LOGIN CREATEDB PASSWORD 'nowrite_owner';   -- DDL·마이그레이션 전용(D-174), CREATEDB는 테스트 템플릿 DB 생성용(14 2.2-3, D-303)
CREATE ROLE nowrite_app   LOGIN PASSWORD 'nowrite_app';     -- 웹·워커 DML 전용(D-174)
ALTER DATABASE nowrite OWNER TO nowrite_owner;
CREATE DATABASE nowrite_test OWNER nowrite_owner;
\c nowrite
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
ALTER SCHEMA public OWNER TO nowrite_owner;
GRANT USAGE ON SCHEMA public TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nowrite_app;
\c nowrite_test
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
ALTER SCHEMA public OWNER TO nowrite_owner;
GRANT USAGE ON SCHEMA public TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nowrite_app;
ALTER DEFAULT PRIVILEGES FOR ROLE nowrite_owner IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO nowrite_app;
```

- Redis `maxmemory-policy noeviction`은 BullMQ 요구 사항이다(다른 정책이면 큐 데이터가 지워질 수 있다).
- DB 계정은 둘로 나눈다(D-174, 12-nfr 6.3). 마이그레이션·DDL은 owner 계정 `nowrite_owner`(`DATABASE_MIGRATION_URL`), 웹·워커는 DML만 가진 앱 계정 `nowrite_app`(`DATABASE_URL`)으로 접속한다. `nowrite` 슈퍼유저는 `init.sql` 실행과 healthcheck에만 쓴다. 로컬 접속 문자열은 9장·15 2.2 표 값이다.
- Postgres는 `shared_preload_libraries=pg_stat_statements`(느린 쿼리 확인, D-171)와 `log_statement=ddl`(트리거 무력화 탐지, 12-nfr 6.3)로 띄운다.
- 확인: `psql "$DATABASE_URL" -c "CREATE TABLE x(id int)"`가 `permission denied`로 실패해야 한다(앱 계정 DDL 불가, 15 2.2).
- `init.sql`은 볼륨이 비어 있을 때 최초 1회만 실행된다. 계정 분리 전에 만든 `pgdata` 볼륨은 `docker compose down -v`로 지운 뒤 다시 띄운다. `CREATEDB` 추가(T-007) 전에 만든 볼륨은 지우지 않고 `docker compose exec -T postgres psql -U nowrite -c 'ALTER ROLE nowrite_owner CREATEDB'`를 1회 실행해도 된다(D-303).

### 8.2 최초 실행 절차
1. Node.js 24(`nvm use`), pnpm 10(`corepack enable`) 준비
2. `pnpm install`
3. `cp .env.example .env`(공급자 `fake`, 키 없이 시작 가능). 실제 호출은 `.env`에서 `LLM_PROVIDER=anthropic`·`WEB_SEARCH_PROVIDER=claude`로 바꾸고 `ANTHROPIC_API_KEY` 입력(D-251)
4. `docker compose up -d` → 두 서비스가 `healthy`인지 `docker compose ps`로 확인
5. `pnpm db:migrate`
6. `pnpm owner:create owner` → 비밀번호(12자 이상) 입력
7. 터미널 1: `pnpm dev`, 터미널 2: `pnpm dev:worker`
8. `http://localhost:3000/login` 접속 → 로그인 → 프로젝트 생성
9. (선택) API 키 없이 UI만 확인할 때는 `.env.example` 기본값이 `fake`이므로 별도 조치 없음. 임베딩 모델 다운로드도 피하려면 `EMBEDDING_PROVIDER=fake`

자세한 절차(단계별 확인 명령)와 문제 해결은 `docs/setup.md`를 본다.

### 8.3 운영 배포(MVP 기준선)
- 단일 호스트에서 `Dockerfile`의 `web`, `worker` 두 타깃 이미지 + Postgres + Redis를 Docker Compose로 띄우는 구성을 기준선으로 한다. 배포 시 `pnpm db:migrate`를 웹 컨테이너 시작 전 1회 실행한다.
- TLS 종료(리버스 프록시)는 SSE 버퍼링을 끈다(nginx 예: `proxy_buffering off; proxy_read_timeout 3600s;`).
- DB 계정을 분리한다(12-nfr 6.3, D-174): 웹·워커 컨테이너의 `DATABASE_URL`은 앱 계정 `nowrite_app`, 배포 시 `pnpm db:migrate`는 `DATABASE_MIGRATION_URL`(owner 계정 `nowrite_owner`)로 실행한다. 웹·워커에는 `DATABASE_MIGRATION_URL`을 주지 않는다.
- Postgres는 `log_statement = 'ddl'`, `log_line_prefix = '%m [%p] %u@%d '`로 띄우고 로그를 30일 보존한다(12-nfr 6.3). `shared_preload_libraries=pg_stat_statements`와 `pg_stat_statements` 확장을 켠다(12-nfr 2.1, D-171).
- Postgres·Redis는 Docker 내부 네트워크에만 두고 호스트 포트를 열지 않는다. 개발용 `docker-compose.yml`의 `ports`는 운영 Compose 파일에 두지 않고, Redis는 `requirepass`를 설정한다(12-nfr 9.3, NFR-803).
- web·worker·postgres·redis 전부에 `restart: unless-stopped`를 설정한다(12-nfr 4.4).
- 백업·모니터링·알림·성능 목표의 원본은 12-nfr(4.3 백업, 8장 관측·알림, 2장 성능)이다.

---

## 9. 환경 변수

`src/server/config/env.ts`가 프로세스 시작 시 zod로 전부 검증하고, 필수 값이 없거나 형식이 틀리면 어떤 값이 문제인지 출력한 뒤 종료 코드 1로 끝낸다. `.env.example`에 아래 전부를 적는다(비밀값은 빈 값).

- 빈 문자열은 값 없음으로 본다. 기본값이 있으면 기본값을 쓰고, 필수 값이면 누락 오류다(D-249). 오류 출력에는 변수 이름과 사유만 쓰고 값은 쓰지 않는다(NFR-404).
- `.env.example`은 `LLM_PROVIDER=fake`·`WEB_SEARCH_PROVIDER=fake`로 두어 `cp .env.example .env` 직후 키 없이 검증을 통과한다(15 2.1 단계 6). 아래 표의 기본값은 `.env`에 키가 없을 때 스키마가 쓰는 값이다(D-251).

| 이름 | 필수 | 사용 프로세스 | 용도 | 예시값 / 기본값 |
|---|---|---|---|---|
| `NODE_ENV` | 필수 | 웹·워커 | 실행 모드(`development`/`test`/`production`). `production`이면 쿠키 `Secure` | `development` |
| `APP_BASE_URL` | 필수 | 웹 | 외부 접속 URL. Origin 검사·리다이렉트 기준 | `http://localhost:3000` |
| `DATABASE_URL` | 필수 | 웹·워커·스크립트 | PostgreSQL 연결 문자열. 앱 계정 `nowrite_app`(DML만, 테이블 소유자 아님)으로 접속한다(12-nfr 6.3, D-174) | `postgres://nowrite_app:nowrite_app@localhost:5432/nowrite`(15 2.2) |
| `DATABASE_MIGRATION_URL` | 마이그레이션·통합 테스트 시 필수 | 스크립트·테스트 | 마이그레이션·DDL 전용 owner 계정 `nowrite_owner` 연결 문자열(12-nfr 6.3, D-174). `drizzle.config.ts`와 통합 테스트 `globalSetup`의 템플릿 DB 생성·TRUNCATE가 쓴다(15 2.2, D-189). 웹·워커는 쓰지 않는다 | `postgres://nowrite_owner:nowrite_owner@localhost:5432/nowrite`(15 2.2) |
| `TEST_DATABASE_URL` | 통합·E2E 테스트 시 필수 | 테스트 | 테스트 전용 DB(테스트마다 테이블 초기화). 앱 계정 `nowrite_app`으로 접속(14 2.2-3, D-179) | `postgres://nowrite_app:nowrite_app@localhost:5432/nowrite_test`(15 2.2) |
| `DATABASE_POOL_MAX` | 선택 | 웹·워커 | 프로세스별 커넥션 풀 최대 수 | 기본 `10` |
| `REDIS_URL` | 필수 | 웹·워커 | Redis 연결 문자열(큐·이벤트 스트림·로그인 제한) | `redis://localhost:6379/0` |
| `ANTHROPIC_API_KEY` | `LLM_PROVIDER=anthropic` 또는 `WEB_SEARCH_PROVIDER=claude`일 때 필수(D-250) | 워커 | Claude API 키 | `sk-ant-...`(예시 형식, 실제 값은 커밋 금지) |
| `LLM_PROVIDER` | 선택 | 워커 | LLM 구현 선택 `anthropic` \| `fake` | 기본 `anthropic` |
| `LLM_MODEL_GENERATION` | 선택 | 워커 | 문서·비트·본문 생성, 분량 재조정, 회차 조정안 모델(D-16) | 기본 `claude-opus-5-5` |
| `LLM_MODEL_REVIEW` | 선택 | 워커 | 저작권 LLM 심사·일관성 검사·웹 검색 호출 모델(D-16) | 기본 `claude-sonnet-5-5` |
| `LLM_MODEL_LIGHT` | 선택 | 워커 | 요약·상태 기록 추출·입력 필터 모델(D-16) | 기본 `claude-haiku-5-5` |
| `WEB_SEARCH_PROVIDER` | 선택 | 워커 | 웹 검색 구현 `claude` \| `fake`(D-09) | 기본 `claude` |
| `WEB_SEARCH_MAX_RESULTS` | 선택 | 워커 | 고유명사 1개당 검색 결과 상한 | 기본 `5` |
| `EMBEDDING_PROVIDER` | 선택 | 워커 | 임베딩 구현 `local` \| `voyage` \| `fake`(D-22) | 기본 `local` |
| `EMBEDDING_MODEL` | 선택 | 워커 | 임베딩 모델 ID. 차원이 pgvector 컬럼(384)과 다르면 시작 시 오류 | 기본 `Xenova/multilingual-e5-small` |
| `VOYAGE_API_KEY` | `EMBEDDING_PROVIDER=voyage`일 때 필수 | 워커 | Voyage AI 임베딩 키 | `pa-...` |
| `MODEL_CACHE_DIR` | 선택 | 워커 | 로컬 임베딩 모델 파일 캐시 경로 | 기본 `./.model-cache` |
| `PLAGIARISM_PROVIDER` | 선택 | 워커 | 외부 표절 검사 구현. MVP는 `none`만 허용(D-08) | 기본 `none` |
| `COPYRIGHT_TEXT_BLOCK_CHARS` | 선택 | 워커 | 텍스트 유사도 차단 기준 전역 기본값(연속 일치 글자 수, D-07). 프로젝트 설정이 있으면 프로젝트 값 우선 | 기본 `50` |
| `COPYRIGHT_TEXT_WARN_CHARS` | 선택 | 워커 | 텍스트 유사도 경고 기준 전역 기본값(D-07). `WARN < BLOCK`이 아니면 시작 시 오류 | 기본 `20` |
| `WORKER_CONCURRENCY_GENERATION` | 선택 | 워커 | `generation` 큐 동시 처리 수 | 기본 `2` |
| `WORKER_CONCURRENCY_CHECK` | 선택 | 워커 | `check` 큐 동시 처리 수 | 기본 `4` |
| `WORKER_CONCURRENCY_MAINTENANCE` | 선택 | 워커 | `maintenance` 큐 동시 처리 수 | 기본 `2` |
| `SESSION_TTL_HOURS` | 선택 | 웹 | 로그인 세션 유효 시간 | 기본 `168`(7일) |
| `LOG_LEVEL` | 선택 | 웹·워커 | 로그 레벨 `debug`/`info`/`warn`/`error` | 기본 `info` |
| `EPISODE_CONTEXT_MAX_INPUT_TOKENS` | 선택 | 워커 | 비트·본문 생성 입력 토큰 상한(D-64) | 기본 `160000` |
| `DOCUMENT_CONTEXT_MAX_INPUT_TOKENS` | 선택 | 워커 | 문서 생성·조정안 입력 토큰 상한(D-128) | 기본 `400000` |
| `LLM_EFFORT_OVERRIDES` | 선택 | 워커 | 작업별 effort 덮어쓰기 JSON | 기본 `{}` |
| `LLM_REFUSAL_FALLBACK` | 선택 | 워커 | `default`(서버 측 대체 사용) \| `off` | 기본 `default` |
| `LLM_GENERATION_CACHE_TTL` | 선택 | 워커 | 생성 호출 블록 A·B TTL `5m` \| `1h` | 기본 `1h` |
| `COPYRIGHT_PROPER_NOUN_MAX_SEARCH` | 선택 | 워커 | 검사당 신규 웹 검색 상한(06 FR-420) | 기본 `60` |
| `COPYRIGHT_SEARCH_CACHE_DAYS` | 선택 | 워커 | 검색 결과 캐시 일수(06 FR-421) | 기본 `30` |
| `EXPORT_DIR` | 선택 | 웹·워커 | 검토 기록 내보내기 파일 디렉터리(07 5.25 인계). 웹(다운로드)과 워커가 같은 경로를 마운트 | 기본 `./data/exports` |
| `WORKER_RECONCILE_INTERVAL_MS` | 선택 | 워커 | reconciler 주기 | 기본 `60000` |
| `LLM_MONTHLY_BUDGET_USD` | 선택 | 웹·워커 | 월 추정 비용 예산(USD). reconciler가 5분마다 이번 달(KST 1일 00:00부터) 합계를 계산해 80%·100% 첫 도달 시 알림, 웹은 상단 배너. `0`이면 끔. 작업 등록은 막지 않는다(12-nfr 3.6, NFR-207, D-168) | 기본 `200` |
| `COST_ALERT_JOB_USD` | 선택 | 워커 | 작업 1건 비용 경보 기준(USD). `costEstimateUsd`가 넘으면 `error` 로그 `cost.job_exceeded` + 알림. 차단하지 않는다(12-nfr 3.4) | 기본 `10` |
| `ALERT_WEBHOOK_URL` | 선택 | 웹·워커 | 알림 웹훅(Slack·Discord 호환 `{"text": "…"}` POST). 토큰이 든 비밀값이다. 비어 있으면 로그와 화면 배너만(12-nfr 8.3·5.3) | 기본 빈 값 |
| `NFR_MEASURE` | 선택 | 워커 | 출시 전 측정 모드. `1`이면 워커가 이벤트 `data`에 `emittedAt`을 넣는다. 측정 스크립트 전용이며 운영에서는 `0`(12-nfr 2.4) | 기본 `0` |

09 13장(9개)과 12-nfr 11장(`LLM_MONTHLY_BUDGET_USD`·`COST_ALERT_JOB_USD`·`ALERT_WEBHOOK_URL`·`DATABASE_MIGRATION_URL`·`NFR_MEASURE`) 인계를 반영했다(T-010, 15 부록 B #1·#2).

---

## 10. 아키텍처 결정 요약(ADR)

각 ADR의 상태는 모두 "채택(2026-12-28)"이다. 바꾸려면 `decisions.md`에 새 결정을 기록하고 해당 ADR에 "대체됨: D-xx"를 적는다.

### ADR-01. 기술 스택: Next.js + TypeScript + PostgreSQL/pgvector + Redis/BullMQ + SSE + Claude API
- **맥락**: 그린필드 저장소이며 기획안 7장이 스택을 제안했다(00-overview C-3).
- **결정**: 제안을 그대로 채택한다(D-02). 단일 저장소·단일 패키지(pnpm, D-27).
- **결과**: 프런트·백엔드·워커가 TypeScript 타입과 zod 스키마를 공유한다. 대신 Python ML 생태계는 쓰지 않으며, 임베딩은 JS 런타임에서 돌릴 수 있는 모델로 한정된다(ADR-07).
- **대안**: 백엔드 분리(NestJS 등) — 단일 사용자 MVP에 비해 운영 부담이 커서 기각.

### ADR-02. Next.js App Router + 별도 워커 프로세스
- **맥락**: 문서·본문 생성은 수십 초~수 분 걸리고(C-4), 서버리스 함수 시간 제한·HTTP 타임아웃에 걸리면 안 된다.
- **결정**: App Router를 쓰고, BullMQ 워커는 같은 저장소의 별도 Node 프로세스(`worker/index.ts`)로 실행한다(D-03).
- **결과**: 웹은 요청을 빠르게 202로 끝내고, 워커가 재시도·동시성을 관리한다. 웹과 워커를 따로 배포·재시작해야 한다.
- **대안**: Route Handler 안에서 LLM 스트리밍 — 브라우저 탭을 닫으면 작업이 끊기고 재시도가 어려워 기각.

### ADR-03. ORM: Drizzle ORM + drizzle-kit
- **맥락**: pgvector 컬럼·연산자와 `SELECT ... FOR UPDATE` 같은 SQL 제어가 필요하다.
- **결정**: Drizzle ORM, 마이그레이션은 drizzle-kit이 생성한 SQL을 커밋한다(D-04). `casing: 'snake_case'`(D-25).
- **결과**: SQL에 가까운 쿼리와 타입 추론을 얻는다. 마이그레이션 SQL을 PR에서 사람이 검토해야 한다.
- **대안**: Prisma — pgvector 타입 지원이 제한적이라 raw SQL 의존이 늘어 기각.

### ADR-04. 웹 검색은 어댑터 + Claude API `web_search` 서버 도구
- **맥락**: 고유명사 충돌 검사(00-overview 7.3 `proper_noun`)에 웹 검색이 필요하다.
- **결정**: `WebSearchProvider` 인터페이스로 추상화하고 기본 구현은 Claude API 서버 도구를 쓴다(D-09).
- **결과**: 별도 검색 API 키·계약이 필요 없다. 검색 결과 형식·비용이 Claude API에 묶인다(교체는 구현 추가로 해결).
- **대안**: 상용 검색 API 직접 연동 — 키·과금 관리가 하나 더 늘어나 MVP에서 기각.

### ADR-05. SSE 이벤트는 Redis Streams로 전달
- **맥락**: 워커와 웹은 다른 프로세스이고, 브라우저 재연결 시 놓친 진행 이벤트를 다시 받아야 한다.
- **결정**: 워커가 `XADD nowrite:events:{projectId} MAXLEN ~ 1000`, 웹 SSE 핸들러가 `XREAD BLOCK`으로 읽고 Stream ID를 SSE `id:`로 쓴다(D-24).
- **결과**: `Last-Event-ID`로 재생이 되고, 별도 메시지 브로커가 필요 없다. 이벤트는 신호일 뿐이므로 진실 원천은 DB에 둔다(2.3 규칙 1).
- **대안**: Redis Pub/Sub — 재연결 중 이벤트가 사라져 기각. BullMQ `QueueEvents` — 진행 이벤트 형식을 프로젝트 단위로 묶기 어려워 기각.

### ADR-06. 상태 변경은 Route Handler(REST), Server Actions 미사용
- **맥락**: Step 9에서 엔드포인트·에러 코드를 계약으로 문서화하고, 통합 테스트에서 HTTP 단위 검증을 해야 한다.
- **결정**: 모든 변경은 `/api/*` Route Handler로 하고 Server Actions는 쓰지 않는다(D-23).
- **결과**: API 계약이 명확하고 E2E·통합 테스트가 단순하다. 폼마다 클라이언트 fetch 코드가 필요하다(TanStack Query로 공통화).
- **대안**: Server Actions — 엔드포인트 계약·에러 코드 문서화와 외부 호출 테스트가 어려워 기각.

### ADR-07. 임베딩은 어댑터 + 로컬 multilingual-e5-small 기본
- **맥락**: pgvector를 채택했지만 Claude API는 임베딩을 제공하지 않는다. 00-overview A-5는 "LLM은 Claude API만" 쓰기로 했다.
- **결정**: `EmbeddingProvider` 인터페이스를 두고 기본 구현은 워커 안에서 도는 로컬 모델(`Xenova/multilingual-e5-small`, 384차원, 한국어 지원)로 한다. Voyage AI 구현은 선택 사항으로 둔다(D-22).
- **결과**: 외부 공급자·키가 추가되지 않는다. 워커 첫 실행 시 모델 파일(약 120MB)을 내려받고, CPU 시간을 쓴다. 공급자 교체 시 전체 재색인이 필요하다.
- **대안**: Voyage AI 기본 — 외부 키·비용·원문 외부 전송이 하나 더 늘어 기본값에서 제외.

### ADR-08. 텍스트 유사도(연속 일치)는 shingle 해시로 판정
- **맥락**: D-07 기준(공백 정규화 후 연속 50자 차단/20자 경고)은 "정확한 연속 일치 길이"가 필요하다. 벡터 유사도로는 일치 길이를 알 수 없다.
- **결정**: 자체 생성물(확정 회차·승인 문서)을 공백 정규화 후 20자 shingle의 해시로 `text_shingles`에 색인하고, 검사 대상의 shingle과 교집합을 찾은 뒤 원문에서 일치 구간을 확장해 최대 연속 일치 길이를 계산한다(D-29). pgvector는 설정·플롯 유사 후보 탐색과 맥락 발췌에만 쓴다.
- **결과**: 판정이 결정적이고 재현 가능해 증빙에 적합하다. 색인 저장 공간이 본문 길이에 비례해 늘어난다(용량 추정은 Step 8·13).
- **대안**: pg_trgm 유사도 — 연속 일치 길이를 직접 주지 않아 기각.

### ADR-09. 인증은 로컬 단일 소유자 계정
- **맥락**: MVP는 개인용(D-05)이고 이메일/OAuth는 비범위(D-19)다.
- **결정**: CLI로 만든 계정 1개, argon2id 비밀번호, DB 세션 쿠키(5.4). 모든 데이터에 `owner_id`.
- **결과**: 외부 인증 공급자 없이 동작한다. 다중 사용자 전환 시 가입·권한 화면과 owner 필터 검증을 추가해야 한다.
- **대안**: Auth.js + OAuth — 범위 밖 기능이라 기각.

### ADR-10. 외부 표절 검사는 인터페이스만(`none` 구현)
- **맥락**: 외부 표절 API는 2단계다(D-08, 00-overview 5.1).
- **결정**: `PlagiarismChecker` 인터페이스와 항상 `not_checked`를 돌려주는 `none` 구현만 둔다.
- **결과**: 2단계에서 핸들러·도메인 수정 없이 구현 추가와 환경 변수 변경만으로 연결된다. MVP 보고서에는 "외부 표절 검사 미실시"가 기록된다.

### ADR-11. 도메인은 예외, 순수 판정은 Result
- **맥락**: 에러 처리 방식이 섞이면 HTTP 매핑과 재시도 판단이 일관되지 않는다.
- **결정**: 7.3의 규칙(D-30).
- **결과**: Route Handler는 `withRoute` 한 곳에서 에러를 HTTP로 바꾸고, 핸들러는 `Result`로 재시도 여부를 판단한다.

### ADR 대응 결정 번호
| ADR | decisions.md |
|---|---|
| ADR-01 | D-02, D-27 |
| ADR-02 | D-03 |
| ADR-03 | D-04, D-25 |
| ADR-04 | D-09 |
| ADR-05 | D-24 |
| ADR-06 | D-23 |
| ADR-07 | D-22 |
| ADR-08 | D-29 |
| ADR-09 | D-05, D-19 |
| ADR-10 | D-08 |
| ADR-11 | D-30 |
| (7.9 커밋 규칙) | D-28 |
| (3.2 approval 모듈) | D-26 |
| (1.1 TanStack Query·Tailwind/shadcn) | D-31 |

---

## 부록 A. 문서별 검증 결과(Step 2 자기 검증)

| 검증 기준(spec-plan Step 2) | 결과 | 근거 위치 |
|---|---|---|
| 디렉터리 트리가 실제 생성 가능한 수준으로 구체적이며 모든 도메인 모듈이 위치를 가진다 | 충족 | 4장 트리: auth·project·document·episode·story-state·copyright·approval·plan-revision은 `src/server/domain/*`, llm은 `src/server/llm`, jobs는 `src/server/jobs`. 설정 파일·스크립트까지 파일 단위로 명시 |
| 웹/워커/DB/Redis/Claude API 간 상호작용이 다이어그램과 시퀀스로 모두 표현된다 | 충족 | 2.2 구성도(5개 구성요소 + 어댑터), 2.3 시퀀스(웹→DB→Redis→워커→Claude→DB→Redis→SSE) |
| 필수 환경 변수 전부가 이름·용도·예시값과 함께 나열된다 | 충족 | 9장 표(필수 4개 + 조건부 필수 3개 + 선택 18개, 모두 용도·예시/기본값 포함) |
| 기획안 7장 기술 구성의 모든 항목이 채택 여부와 함께 반영되어 있다 | 충족 | 1.3 표(10개 항목, 채택/미채택 표시) |

00-overview와의 정합성 확인: 문서 코드값(`project_brief` 등, 7.2 예시), 판정 코드값(`pass`/`warn`/`block`), 글자 수 정의(D-15, `src/lib/text/char-count.ts` 단일 구현), 모델 라우팅(D-16, 9장 기본값), 단일 소유자·`owner_id`(D-05, 5.4·7.7), 외부 표절 API 2단계(D-08, ADR-10), 웹 검색 어댑터(D-09, ADR-04), 텍스트 유사도 기준값 50/20자(D-07, 9장)가 모두 00-overview와 같다.
