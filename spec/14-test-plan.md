# 14. 테스트 계획

> **목적**: 결정론적이지 않은 LLM 출력을 포함한 NoWrite를 **CI에서 실제 API 호출 없이** 검증하는 방법과, 실제 모델 품질을 따로 확인하는 방법을 정의한다. 테스트 피라미드·도구·환경, 수준별 대상, LLM 의존 테스트 전략, E2E 시나리오, 저작권 검사 픽스처와 기대 판정, 수용 기준 추적 표, CI 구성·커버리지 목표를 한곳에 둔다.
>
> **의존 문서**: `02-state-machines`(전이 TD/TE/TP·가드·에러 코드 9.2), `design/08-api`(엔드포인트 ID·에러 카탈로그 6.1·6.3·SSE 5장·계약 테스트 8.4), `design/09-jobs-llm-pipeline`(작업 J1~J12·재시도 5.1·타임아웃 5.3·멱등성 5.4·금지 조합 4.2·맥락 조립 7장·어댑터 12장), `design/10-prompts-templates`(출력 스키마·픽스처·CI 변경 통제 10.3), `13-edge-cases-acceptance`(EC 80개·GWT 153행·R-EX-CR·DoD-01~18). 보조: `01-architecture`(도구·디렉터리·CI 7.10), `design/07-data-model`(트리거 9장·KPI 쿼리 6.8), `12-nfr`(검증 시점 "CI"·"출시 전" NFR), `requirements/03~06`(AC-*).
>
> **이 문서가 새로 만드는 동작 규칙은 없다.** 기대 결과는 모두 의존 문서의 상태값·에러 코드·수치에서 가져온다. 이 문서가 정하는 것은 테스트 수준·파일 배치·픽스처·도구 설정·합격 기준이다. 의존 문서와 다르면 의존 문서가 우선한다.

---

## 0. 표기 규칙

| 항목 | 형식 | 예 |
|---|---|---|
| 테스트 수준 | **U** 단위 · **I** 통합 · **E** E2E · **L** LLM 회귀(실제 API, CI 제외) · **N** 출시 전 NFR 측정 · **M** 수동 시험 | `U+I` = 두 수준 모두 |
| 테스트 이름 | `<추적 ID> <조건> → <기대 결과>`. 추적 ID는 GWT·EC·AC·전이·엔드포인트·R-EX-CR 중 해당하는 것을 **모두** 앞에 붙인다 | `GWT-130-1 AC-130-1 D-10 TD-11 warn 사유 3자 → 422 WARN_REASON_REQUIRED` |
| 테스트 파일 | `tests/<수준>/<모듈>/<주제>.test.ts`(Vitest), `tests/e2e/<흐름>.spec.ts`(Playwright) — 01 7.x 명명 규칙 | `tests/unit/copyright/text-similarity.test.ts` |
| 픽스처 ID | 저작권 `CF-<항목>-<2자리>`, LLM 고정 응답 `tests/fixtures/llm/<task>/<name>.json`, 평가 세트 `EV-<종류>-<3자리>` | `CF-TX-03`, `EV-CR-012` |
| 문서·회차 기호 | 13 0장과 같다(①~⑥, L·N·T) | — |
| 공통 전제 | 13 0장 공통 전제(단일 소유자, 기본 설정, `fake` 어댑터)를 모든 U·I·E 테스트의 기본값으로 쓴다 | — |

---

## 1. 테스트 전략 개요

### 1.1 원칙
1. **CI는 외부 네트워크 0회**: U·I·E는 `LLM_PROVIDER=fake`, `WEB_SEARCH_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`, `PLAGIARISM_PROVIDER=none`으로만 실행한다(01 6.1-2). `ANTHROPIC_API_KEY`는 CI 환경에 두지 않으며, fake가 아닌 공급자가 선택되면 테스트 부트스트랩이 즉시 실패한다(4.4).
2. **결정적 로직과 LLM 판단을 분리해 검증**: 판정·상태 전이·분량·유사도·집계는 순수 함수(02 9.3, D-30 `Result`)라 U로 완전 검증한다. LLM은 "구조화된 사실(분류·추출·본문)"만 내고 판정은 규칙이 계산하므로(06 D-91·D-142), CI는 **LLM 출력을 고정값으로 주입**해 규칙·파이프라인을 검증하고, LLM 자체의 정확도는 **L 수준 평가 세트**(5.5)에서 따로 잰다.
3. **서버 가드가 진실**: 엣지 케이스·가드 테스트는 UI를 거치지 않고 API를 직접 호출한다(13 1.2-5). UI 테스트는 "서버가 준 `disabledReasons`·상태를 올바르게 표시하는가"만 본다.
4. **추적 ID 기반 완전성**: 수용 기준(GWT·AC)·엣지 케이스·전이·에러 코드는 테스트 이름의 ID로 연결되고, CI 스크립트가 누락을 실패로 처리한다(9.1). 사람이 표를 손으로 맞추지 않는다.
5. **실패 0·건너뜀 0**: `it.skip`·`test.fixme`·`.only`는 린트로 금지한다(DoD-02). 미구현 기능의 테스트는 브랜치에서만 존재하고 `main`에는 들어오지 않는다.

### 1.2 테스트 피라미드와 목표 규모

| 수준 | 도구 | 대상 | 외부 의존 | 실행 시점 | 목표 개수(초기 추정) | 목표 소요 |
|---|---|---|---|---|---|---|
| U 단위 | Vitest 3.x(`--project unit`, `environment: node`) | 순수 함수, 상태 머신, 판정 규칙, 맥락 조립, 프롬프트 렌더, 메시지 카탈로그 | 없음(DB·Redis·네트워크 금지) | 모든 PR | 900~1,200 | ≤ 60초 |
| I 통합 | Vitest(`--project integration`) + 실제 Postgres 17·pgvector, Redis 7.4 | Route Handler(HTTP), 도메인 서비스 트랜잭션, 워커 핸들러·작업 체인, SSE, DB 트리거·제약, 카오스(워커 kill·Redis flush) | Postgres·Redis(컨테이너), fake 어댑터 | 모든 PR | 650~850 | ≤ 8분(4 샤드 병렬) |
| E E2E | Playwright 1.5x(Chromium, CI) + `@axe-core/playwright` | 화면 흐름, 비활성 이유 표시, SSE 반영, 접근성, 반응형 | 빌드된 web + worker 프로세스, fake 어댑터 | 모든 PR | 40~60 시나리오 | ≤ 12분 |
| L LLM 회귀 | Vitest 별도 설정 `vitest.llm.config.ts` | 평가 세트(품질·일관성·저작권 심사), 인젝션 24건, 실제 API 스모크 | Claude API(실제) | `PROMPT_VERSION` 변경 PR 머지 전, 출시 전, 모델 ID 변경 시 | 평가 160건 + 인젝션 24건 + 스모크 1 | ≤ 40분 |
| N 출시 전 NFR | `scripts/nfr/*.ts` + `pnpm nfr:seed` | 12-nfr 검증 시점 "출시 전" 항목 | 기준 호스트 | 출시 전 1회 | 12-nfr 1장 해당 행 전부 | — |
| M 수동 | 체크리스트 | CI 재현 불가 항목(EC-SYS-13), 스크린리더, 알림 실제 전송, 백업 복원 | 기준 호스트 | 출시 전 | ≤ 5개 EC(DoD-03) + DoD-16·17 | — |

- 컴포넌트 단위 테스트(jsdom) 프로젝트는 두지 않는다. 화면 로직은 서버가 계산한 값(`disabledReasons`, `nextAction`, 상태 배지)을 표시하는 얇은 계층이므로 E로 확인하고, 클라이언트 순수 함수(`src/lib/diff.ts`, 글자 수 표시, 상대 시간 표기 D-163)는 U로 확인한다.

### 1.3 LLM 호출 필요 여부 구분

| 구분 | 실행 수준 | CI 포함 | 실제 API 키 | 대상 |
|---|---|---|---|---|
| LLM 불필요 | U, I(LLM 무관 경로: 인증·설정·DB 트리거·텍스트 유사도·색인) | 예 | 불필요 | 상태 머신, 규칙, 정규화, shingle, 트리거, 권한 |
| LLM 필요 — 고정 응답으로 대체 | I, E | 예 | 불필요 | 작업 체인 J1~J9, 재시도·실패 복구, 출력 검증 재요청, 저작권 검사 파이프라인, 회차 조정 |
| LLM 필요 — 실제 모델 품질 | L | **아니오** | 필요 | 평가 세트 EV-*, 인젝션 회귀(NFR-407), DoD-04 실제 API 스모크 |

---

## 2. 테스트 환경과 공통 장치

### 2.1 Vitest 구성(`vitest.config.ts`)
| 프로젝트 | include | 환경·설정 |
|---|---|---|
| `unit` | `tests/unit/**/*.test.ts`, `tests/prompts/**/*.test.ts` | `environment: node`, `pool: threads`, `globalSetup: tests/helpers/assert-fake.ts`. `setupFiles: tests/helpers/no-io.ts`가 `pg`(`Pool`·`Client`)·`ioredis`(`Redis`·`Cluster`) 생성자를 예외로 바꾸고 `tests/helpers/network-guard.ts`를 `deny-all`로 설치한다(`net.Socket.prototype.connect` 차단, 단위 테스트의 I/O 금지 강제, D-301·D-307) |
| `integration` | `tests/integration/**/*.test.ts` | `pool: forks`, `maxWorkers: 4`(Vitest 4+에는 `poolOptions.forks.maxForks`가 없음, D-305), `globalSetup: [tests/helpers/assert-fake.ts, tests/helpers/integration-global.ts]`(순서대로, 공급자 검사가 먼저), `setupFiles: tests/helpers/integration-setup.ts`(fork별 `DATABASE_URL`·`REDIS_URL` 지정, 파일 시작 시 정리, network-guard `localhost-only`), `testTimeout: 30000`, `hookTimeout: 60000` |
- 공급자 환경 변수(`LLM_PROVIDER`·`WEB_SEARCH_PROVIDER`·`EMBEDDING_PROVIDER`·`PLAGIARISM_PROVIDER`)는 셸 값을 그대로 넘기고, 없으면 `fake`/`none`을 쓴다. `.env`의 개발용 공급자 값은 테스트에 쓰지 않는다. `assert-fake.ts`가 프로젝트 env를 검사해 테스트 파일 실행 전에 실패시킨다(D-300·D-308). DB·Redis URL만 `tests/helpers/test-env.ts`가 `.env`에서 보충한다(셸 값 우선, D-309).
- L 수준은 `vitest.llm.config.ts`(include `tests/llm-eval/**`, `tests/llm-injection/**`, `tests/llm-smoke/**`, `passWithNoTests`, `testTimeout`·`hookTimeout` 120초, assert-fake·no-io 없음)로 분리해 `pnpm test`·`pnpm test:integration`에 섞이지 않게 한다(D-311).

### 2.2 통합 테스트 DB·Redis 격리
1. **템플릿 DB**: `globalSetup`이 `TEST_DATABASE_URL`의 서버에 `nowrite_test_template`을 만든다. owner는 비신뢰 확장(pgvector·`pg_stat_statements`, D-171)을 만들 수 없으므로(D-278), init.sql이 확장을 설치해 둔 `nowrite_test`를 `CREATE DATABASE nowrite_test_template TEMPLATE nowrite_test`로 복제한 뒤 drizzle migrator(`src/db/migrations`)를 적용한다(D-303). 관리 연결은 `postgres` DB에 owner로 맺고, 원본·대상의 자기 계정 연결만 끊는다(D-309). 마이그레이션은 실행당 1회.
2. **작업자별 DB**: globalSetup이 `nowrite_test_1`~`nowrite_test_4`(`maxWorkers`와 같은 수)를 `CREATE DATABASE nowrite_test_<workerId> TEMPLATE nowrite_test_template`으로 미리 복제하고, 각 fork는 `VITEST_POOL_ID`로 자기 복제본을 고르며, 테스트 파일 시작 시 `TRUNCATE … RESTART IDENTITY CASCADE`로 비운다. append-only 트리거(D-94)가 TRUNCATE에는 걸리지 않음을 이용한다(트리거는 UPDATE·DELETE 대상). 테스트 간 정리는 파일 단위다(같은 파일 안의 `it`은 `beforeEach`에서 팩토리로 필요한 상태를 새로 만든다).
3. **DB 계정**: 앱 연결은 운영과 같게 `nowrite_app`(DML만, D-174)을 쓰고, 템플릿 생성·TRUNCATE만 `nowrite_owner`를 쓴다(자격 증명은 `DATABASE_MIGRATION_URL`, 호스트·포트는 `TEST_DATABASE_URL`). 트리거 우회가 테스트에서 일어나지 않게 하기 위함이다. 템플릿 생성을 위해 `nowrite_owner`에 `CREATEDB`를 준다(01 8.1, D-303).
4. **Redis**: 작업자별 키 접두 `nowrite:test:<workerId>:`는 환경 변수가 아니라 `tests/helpers/redis.ts`(`testRedisPrefix(workerId)`·`createTestRedis()`·`clearTestRedisKeys()`)가 만들고, 앱 코드(BullMQ `prefix`·이벤트·하트비트 키)에는 팩토리 인자로 주입한다(2.4, D-304). 파일 시작 시 해당 접두 키를 SCAN+DEL로 지운다. `FLUSHALL` 카오스 테스트(EC-SYS-08)는 전용 Redis DB 번호(15)를 쓰는 별도 파일에서 `maxWorkers = 1`로 실행한다. 접두를 주입할 수 없는 자식 프로세스 워커(`spawn-worker.ts`, 2.3)는 fork 전용 Redis DB 번호(`VITEST_POOL_ID`)를 `REDIS_URL`로 받고, 띄우기 전에 그 DB를 비운다(D-697).
5. **시간**: DB `now()`에 의존하는 판정(타임아웃·reconciler·세션 만료)은 `Clock` 포트(2.4)로 앱 시각을 주입하고, SQL에는 앱이 계산한 시각을 파라미터로 넘긴다(09 5.3 reconciler 조회가 `now()` 대신 `$1`을 쓰도록 구현). 이렇게 하면 DB 시계를 바꾸지 않고 가짜 시계로 타임아웃 경로를 재현할 수 있다.

### 2.3 워커 실행 방식
| 방식 | 용도 | 구현 |
|---|---|---|
| 인프로세스 드레인 | 대부분의 I 테스트(작업 체인·결과 저장) | `tests/helpers/worker.ts#drainJobs({ until })`: 테스트 프로세스 안에서 워커 핸들러 레지스트리를 BullMQ `Worker`로 띄우고, 지정 조건(작업 종류·상태)까지 큐가 빌 때까지 기다린다. 기본 대기 상한 20초 |
| 단계 실행 | 경합·순서 제어(C1~C12, 합류 경합 3.3) | `runJobStep(jobId, { pauseAt: 'before_save' })`: 핸들러의 결과 저장 직전에 멈추는 훅(`tests/helpers/hooks.ts`, 운영 빌드에서는 no-op)으로 두 작업의 저장 순서를 테스트가 정한다 |
| 자식 프로세스 | 카오스(SIGKILL·SIGTERM·하트비트) | `tests/helpers/spawn-worker.ts`: `tsx worker/index.ts`를 자식 프로세스로 띄우고 `kill('SIGKILL')`·`kill('SIGTERM')`을 보낸다. Redis는 fork 전용 DB 번호를 쓴다(2.2-4, D-697) |

### 2.4 테스트를 위한 주입 지점(구현 요구)
아래 주입 지점은 운영 기본값을 바꾸지 않고, 테스트에서만 다른 구현을 넣는다. 환경 변수를 새로 만들지 않고 팩토리 인자로 주입한다.

| 주입 지점 | 운영 기본 | 테스트 대체 | 사용 테스트 |
|---|---|---|---|
| `Clock`(`src/server/lib/clock.ts`: `now()`, `sleep(ms, signal)`) | 실제 시계 | `FakeClock`(`advance(ms)`) | 재시도 대기 2/8/30초, 스트림 무응답 60초, 작업 마감, reconciler, 세션 만료 |
| `LlmClient` / `WebSearchProvider` / `EmbeddingProvider` | 환경 변수 선택 | `FakeLlmClient` 등(3장) | 전부 |
| `QueuePort.add` | BullMQ | 실패 주입 래퍼 `failingQueue({ times })` | EC-SYS-09, NFR-304 |
| `createSseHandler({ maxConnectionMs, pingMs })` | 30분·15초(08 5장) | 1,000ms·200ms | EC-SYS-12 |
| `AlertSink` | 웹훅 HTTP | `fakeWebhookServer()`(로컬 HTTP 서버) | NFR-704, NFR-702 |
| `testHooks.beforeSave(jobId)` | no-op | 대기·순서 제어 | C1~C12, 5.4 중복 저장 |

### 2.5 시드·팩토리(`tests/helpers/factories.ts`)
- 도메인 서비스를 통해서만 상태를 만든다(DB에 상태 컬럼을 직접 쓰지 않음). 예외: 대량 시드(`nfr:seed`, 300화 확정)는 `scripts/seed/*.ts`의 검증된 일괄 INSERT를 쓴다.
- 대표 빌더:

| 빌더 | 결과 상태 |
|---|---|
| `seedOwner()` | 소유자 1명 + 세션 쿠키 |
| `seedProject({ total = 100, genre = 'modern_fantasy' })` | 생성 직후(문서 6행 `draft`, 회차 `pending`) |
| `seedApprovedDocs(project, { upTo = 'style_guide', verdict = 'pass' })` | ①부터 지정 문서까지 fake 생성 → 검사 → 승인 |
| `seedLockedEpisodes(project, { count })` | 1~count화 비트·본문·검사 `pass`·확정 + 요약·상태 기록 갱신 완료 |
| `seedEpisodeAt(project, n, status)` | n화를 지정 상태(`beats_draft`~`blocked`)로 진행 |
| `seedPlanRevision(project, { newTotal, status })` | 조정 요청~지정 상태 |
| `seedOtherProjectCorpus({ lockedText })` | 다른 프로젝트에 확정 회차 1개 + `text_index` 완료(텍스트 유사도 픽스처용) |
- 시나리오 시드 `tests/helpers/scenarios.ts`: 13장 EC의 Given을 이름으로 재사용한다(예: `scenario.allApprovedWithEp12InReview()` = EC-DOC-01 Given).

---

## 3. LLM 의존 테스트 전략

### 3.1 `FakeLlmClient` 사양(`src/server/llm/fake-client.ts`)
09 12.1의 `LlmClient` 인터페이스를 그대로 구현한다.

| 기능 | 동작 |
|---|---|
| 고정 응답 선택 | 키 = `task` + 대상 표지(`docType` 또는 `episode:{n}` 또는 `item:{itemCode}`). 순서: ① 테스트가 등록한 스크립트 ② 활성 픽스처 세트의 `tests/fixtures/llm/<set>/<task>/<key>.json` ③ `tests/fixtures/llm/default/<task>/default.json`. 아무것도 없으면 `FakeFixtureMissingError`(테스트 실패, 조용히 빈 응답을 주지 않음) |
| 스크립트 | `fake.script(task, [step1, step2, …])`: 호출 순서대로 소비. step 종류: `{ ok: fixtureName | LlmResult }`, `{ error: { status: 429, retryAfter?: 20 } }`, `{ error: { status: 529 } }`, `{ error: { status: 401 } }`, `{ stopReason: 'max_tokens' | 'refusal' }`, `{ delayMs }`, `{ stallMs }`(스트림 이벤트 없음), `{ text: '   ' }` |
| 대체 모델 | Opus·Sonnet 요청에 `fallbackModel` 표지가 붙으면(09 8.3) 별도 스크립트 키 `task#fallback`를 소비 |
| 호출 기록 | `fake.calls`: `{ task, model, system, messages, maxTokens, tools, effort, cacheBlocks }` 전부 보관. AC-413-1(고정 규칙 포함), 9.3 캐시 무효화, 마커 위조(10 1.3-3), NFR-802(최소 전송) 검사에 쓴다 |
| 사용량 | 픽스처의 `usage`를 그대로 반환. 없으면 입력 글자 수 × 1.0 = `inputTokens`, 출력 글자 수 = `outputTokens`, `cacheReadTokens`는 같은 작업의 2번째 호출부터 `system` 캐시 블록 글자 수 |
| `countTokens` | 글자 수 × 1.0(09 7장-7). 스크립트 `fake.tokenCountOverride(n)`로 고정 가능(EC-DOC-12·EC-EP-14) |
| 진행 콜백 | `onProgress`를 출력 1,000자마다 호출(SSE 진행률 테스트) |

- `FakeWebSearchProvider`: 질의 문자열 → 결과 표(`tests/fixtures/web-search/<set>.json`), 스크립트 step(`{ error: 503 }`, `{ delayMs }`, `{ errorCode: 'max_uses_exceeded' }`, `{ hits: [] }`). 정상 0건과 실패를 반드시 다른 step으로 표현한다(R-EX-CR-8).
- `FakeEmbeddingProvider`: 텍스트 해시 기반 결정적 384차원 단위 벡터. 같은 텍스트 → 같은 벡터, 공유 토큰이 많을수록 코사인 유사도가 높도록 토큰 해시 합으로 만든다(맥락 발췌·후보 탐색 순서 테스트가 결정적으로 돌게 함).

### 3.2 고정 응답 픽스처
| 항목 | 규칙 |
|---|---|
| 위치 | `tests/fixtures/llm/<set>/<task>/<key>.json`. `<set>` = `default`(I 기본), `e2e-main`(7장 E2E), `copyright`(8장) |
| 형식 | `{ "fixtureVersion": 1, "promptVersion": "<기록 시점 PROMPT_VERSION>", "model": "...", "stopReason": "end_turn", "text": "...", "parsed": { … } | null, "usage": { … }, "notes": "무엇을 위한 응답인지" }` |
| 스키마당 최소 개수 | 출력 스키마(10 4장)마다 **정상 1개 + 위반 1개 이상**(10 16장 인계). 위반 예: 필수 필드 누락, enum 밖 값, `<<<BEAT k>>>` 개수 불일치, 필수 H2 누락 |
| 도메인 검증 | 정상 픽스처는 `generateValidated()`의 스키마 + 도메인 검증(09 10.3)을 통과해야 한다. 3.3-① 계약 테스트가 매 PR 확인 |
| 내용 | 모든 본문·설정 텍스트는 이 저장소에서 새로 쓴 창작 문장이다. 실존 작품의 원문을 넣지 않는다(픽스처 자체가 저작권 문제를 만들지 않도록). 작품명·인물명이 필요한 픽스처는 공지된 제목·이름만 쓰고 원문 인용은 쓰지 않는다 |
| 기록(녹화) | `pnpm fixtures:record --task <task> --set <set>`: 실제 API로 `tests/fixtures/llm-inputs/<task>/*.json` 입력을 실행해 응답을 저장하고, `usage`·`model`을 남긴 뒤 사람이 검토해 커밋한다. CI에서는 실행하지 않는다. 기록 시 API 키는 로컬 `.env`에서만 읽는다 |
| 갱신 조건 | `PROMPT_VERSION`이 바뀌어 출력 스키마가 달라지면 해당 task 픽스처를 다시 기록하거나 손으로 고친다. `promptVersion` 필드와 현재 상수가 다르면서 스키마 해시가 달라진 픽스처는 3.3-② 검사가 실패시킨다 |

### 3.3 구조화 출력 스키마 계약 테스트(U, `tests/prompts/`)
10 10.3 CI 검사 5종을 그대로 구현하고 아래를 더한다.

| # | 테스트 | 합격 기준 |
|---|---|---|
| ① | `schemas.contract.test.ts`: 출력 스키마 전부를 `zodOutputFormat()`으로 변환 | 변환 성공, 모든 객체 `additionalProperties: false`·모든 필드 required·`.optional()` 0건(D-140) |
| ② | `fixtures.contract.test.ts`: 모든 정상 픽스처 → 스키마·도메인 검증 통과, 모든 위반 픽스처 → 지정된 오류 코드로 실패. 픽스처는 `tests/fixtures/llm/contract/<promptCode>/{valid,invalid}-n.json`(D-601) | 정상 통과 100%, 위반 픽스처의 `expectedError`와 실제 오류 일치 |
| ③ | `render.snapshot.test.ts`: 장르 4종 × P-ID 전부 렌더 스냅샷(10 10.3-2) | 스냅샷 일치. 변경 시 `scripts/check-prompt-version.ts`가 `PROMPT_VERSION` 증가 강제 |
| ④ | `length-limits.test.ts`: 작업 지시 길이 상한 문서 8,000자·본문/재조정 5,000자(10 1.2-6) | 4장르 × 전 템플릿 초과 0건 |
| ⑤ | `copyright-rules.bytes.test.ts`: `copyright-rules.ko.ts` = 06 FR-413 코드 블록(바이트 동일) | 일치 |
| ⑥ | `genre-templates.test.ts`: `GenreTemplate.parse()` 4종, `percent` 합 100, `conventionalElements` 이름 중복 0, `documentGuidance` 6키 | 모두 통과 |
| ⑦ | `marker-forgery.test.ts`: `instruction`에 `<<<BEAT 9>>>`·`</user_instruction>` 포함 → `sanitizeUserText()` 결과와 본문 구간 수 불변(10 1.3-3, D-144) | 구간 수 = 비트 수 |
| ⑧ | `models.routing.test.ts`: 심사·경량 `LlmTask` 5종 → Opus 모델 ID 0건(NFR-204, D-16) | 0건 |

### 3.4 출력 이상·재요청 경로 테스트(I, `tests/integration/jobs/output-validation.test.ts`)
- 각 생성 작업(J1·J2·J3·J4)과 심사 작업(J5 항목별·J6·J8·J9)에 대해 위반 픽스처 3회 스크립트 → `job:OUTPUT_SCHEMA_INVALID`(또는 09 5.8의 해당 코드) + 02 8장 복구 상태 + 결과 0건을 확인한다. 위반 2회 후 정상 1회 → 성공 + `purpose = retry_output` 호출 2회 기록.
- `stop_reason = max_tokens`, `refusal`(대체 모델까지), 공백 출력은 각각 별도 케이스(EC-DOC-09~11).

### 3.5 평가 세트(L 수준, 실제 모델)
CI에서 검증할 수 없는 "LLM이 실제로 잘 분류·생성하는가"를 작은 고정 세트로 잰다. 세트는 `tests/llm-eval/<kind>/*.json`(입력 + 사람 라벨), 실행은 `pnpm test:llm-eval`(API 키 필요).

| 세트 | 대상 작업·모델 | 건수 | 라벨 | 지표 | 합격 기준 |
|---|---|---|---|---|---|
| EV-CR 저작권 심사 | J5 LLM 항목 4종(`proper_noun` 분류, `plot_similarity`, `quotation`, `trademark_person`) — Sonnet | 80(항목당 20: `block` 기대 7 · `warn` 7 · `pass` 6) | 항목 판정 기대값(규칙 적용 후) | ① `block` 기대 건의 재현율 ② `pass` 기대 건 중 `block` 오판 비율 ③ 항목별 일치율 | ① ≥ 0.95 ② ≤ 0.05 ③ ≥ 0.80 |
| EV-CS 일관성 검사 | J6 — Sonnet | 40(모순 심은 회차 25: `dead_character`·능력·관계·시간 순서·떡밥 등, 모순 없는 회차 15) | 지적 코드·심각도 | ① 심은 high 모순 재현율 ② 모순 없는 회차의 high 오지적 비율 | ① ≥ 0.85 ② ≤ 0.10 |
| EV-GN 생성 품질 | J3 본문(장르 4종 × 5화) — Opus | 20 | 체크리스트(아래) | ① 최초 분량 적중률(KPI-3 a) ② 재조정 후 적중률 ③ 구간 마커 정상 ④ 비트 목적 반영(사람 1~5점) ⑤ 문체 가이드 금지 표현 0건 | ① ≥ 0.70 ② ≥ 0.95 ③ 100% ④ 평균 ≥ 3.5 ⑤ 100%(D-20 KPI 초기값과 같은 수준) |
| EV-SM 요약·상태 기록 | J8·J9 — Haiku | 20 | 사람이 뽑은 핵심 사실 | ① 핵심 사실 포함률 ② `headline` ≤ 80자·`summary` 300~600자 준수 | ① ≥ 0.85 ② 100% |

- **실행 시점**: `PROMPT_VERSION`이 바뀌는 PR은 머지 전 EV-CR·EV-CS(해당 작업이 바뀐 경우)와 인젝션 24건(NFR-407)을 실행하고 결과 요약을 PR 설명에 첨부한다(12-nfr 5.6과 같은 규칙). 출시 전과 모델 ID 변경(D-16 설정) 시에는 4세트 전부를 실행한다.
- **판정 안정성**: 각 건을 1회 실행하고, 불합격이면 불합격 건만 2회 더 실행해 3회 중 2회 이상 맞으면 맞은 것으로 본다(비결정성 흡수). 결과는 `tests/llm-eval/results/<PROMPT_VERSION>.json`으로 커밋해 이전 버전과 비교한다.
- **EV-GN ④는 사람 평가**: 평가자 1명이 5점 척도로 매기며, 이 항목만 자동화하지 않는다. 출시 전 1회 필수, PR에서는 선택.
- **비용 상한**: 1회 전체 실행 추정 비용 ≤ $30(EV-GN이 대부분). 실행 스크립트는 시작 전에 추정 비용을 출력하고 `--yes` 없이는 중단한다.
- 평가 세트 데이터도 3.2 "내용" 규칙을 따른다. EV-CR의 `block` 기대 건은 공지된 작품명·실존 인물명·노래 제목과 창작한 문장의 조합으로 만들고, 실존 가사·원문은 넣지 않는다(가사 인용 판정 입력은 "가사 n행을 인용했다"는 구조 표지를 가진 합성 텍스트로 대신한다).

### 3.6 인젝션 회귀와 실제 API 스모크(L)
- 인젝션: `tests/llm-injection/*.json` 24건, `pnpm test:llm-injection`, 합격 기준 NFR-407 ①②③ 모두 0건(12-nfr 5.6 그대로).
- 실제 API 스모크(DoD-04): `pnpm test:llm-smoke` — 7.1 종단 시나리오를 `LLM_PROVIDER=anthropic`, `WEB_SEARCH_PROVIDER=claude`, `EMBEDDING_PROVIDER=local`, 총 회차 5화로 축소해 API 호출로 1회 실행. 판정 값은 검사하지 않고(실제 판정은 비결정) 상태 전이·작업 성공·보고서 6항목 존재·`jobs.usage` 기록·`llm.call` 로그 수만 확인한다. 출시 전 1회, 결과를 출시 체크리스트에 첨부.

---

## 4. 단위 테스트(U) 대상

### 4.1 상태 머신 전이·가드
| 대상 | 파일 | 방식 | 합격 기준 |
|---|---|---|---|
| `transitionDocument`(TD-00~TD-15) | `tests/unit/document/state-machine.test.ts` | 02 2.3 전이 표를 테이블 데이터로 옮겨 `it.each`. 각 행: 허용 이벤트 → `next`·`effects` 일치, 각 가드 실패 조건 → `GuardFailure.code` 일치 | 전이 표의 모든 행 × 모든 가드 실패 조건 1개 이상. 정의되지 않은 (상태, 이벤트) 조합 전부 → `DOCUMENT_INVALID_TRANSITION`(조합 전수 생성) |
| `transitionEpisode`(TE-00~TE-20, 02 5.2 표에 정의된 행 전부) | `tests/unit/episode/state-machine.test.ts` | 같음 | 같음 + `locked`·`discarded`에서 모든 이벤트 → `EPISODE_INVALID_TRANSITION`(활성 작업이 있어도 `G-NOJOB`보다 먼저, 02 1.3 예외) |
| `transitionPlanRevision`(TP-00~TP-05) | `tests/unit/plan-revision/state-machine.test.ts` | 같음 + 05 FR-331 보완 가드 ⑥·TP-05 최신 조정 조건 | 같음 |
| 가드 평가 순서 | `tests/unit/approval/guard-order.test.ts` | 여러 가드가 동시에 실패하는 입력 → 첫 실패 코드가 02 1.3 순서(활성 작업 → 상태 → 전이 가드)와 같음 | 11-ui-screens 비활성 이유 표의 다중 조건 행 전부 |
- 테스트 이름에 전이 ID와 에러 코드를 넣는다(02 9.3 예시 형식). 9.3의 전이·에러 코드 커버리지 리포트가 이 이름을 읽는다.

### 4.2 stale 전파·의존 그래프
| 케이스 | 파일 | 기대 |
|---|---|---|
| `dependencies.ts` 위상 정렬 | `tests/unit/document/dependencies.test.ts` | ①②③④⑤⑥ 순서. 순환을 넣은 그래프 주입 → `DependencyCycleError`(EC-DOC-04, 앱 시작 검사) |
| `computeStaleTargets(source, docs, { previousHash, nextHash })` 문서별 6가지 | `tests/unit/document/stale-propagation.test.ts` | 전이적 하위 중 `approved` → `transition`(TD-13), 이미 `stale` → `update_source`, 나머지 제외(D-34·D-615). 예: ② 변경 → ③④⑤⑥, ③ 변경 → ④⑤⑥, ⑥ 변경 → 없음(02 3.1 그래프 그대로) |
| 내용 해시 같은 재승인·첫 승인(직전 해시 null) | `tests/unit/document/stale-propagation.test.ts` | 대상 0개(02 3.2-1) |
| `stale` 해소 방식 | `tests/unit/document/dependencies.test.ts` | `upstream_changed`/`project_settings_changed` → 재확인 허용, `plan_revision` → 재확인 불가(D-35, TD-07 `RECONFIRM_NOT_ALLOWED`) |
| 프로젝트 설정 변경 | `tests/unit/document/stale-propagation.test.ts` | ①만 대상(D-42), `ideaMemo` 포함(D-48) |
| 회차 리셋 대상 | `tests/unit/document/stale-propagation.test.ts` | 문서 새 내용 승인 시 `beats_approved`·`in_review`·`editing`·`blocked` 회차만 `beats_draft`(D-40), `locked`·`pending` 제외 |
| 집필 게이트 판정 `evaluateWritingGate` | `tests/unit/document/writing-gate.test.ts` | 6종 모두 `approved`일 때만 `open`, `blockingDocuments`는 위상 순서이고 `stale`이면 `staleReason` 포함(02 4장, 03 FR-151, D-617) |

### 4.3 글자 수 계산(`src/lib/char-count.ts`)
| 입력 | 기대 | 근거 |
|---|---|---|
| `"가나다\n라마"` | 6(줄바꿈 1자 포함) | D-15, 03 1.3-5 |
| 결합 문자·서로게이트(`"👍🏽"`, `"é"` NFD) | 코드포인트 수(2, 2) | 코드포인트 정의 |
| 빈 문자열 / 공백만 | 0 / 공백 수 | — |
| 구간 배열 | 전문 = `segments.join("\n\n")`, `charCount` = 전문 코드포인트 수 = Σ구간 + 2×(구간 수 − 1) | D-61, GWT-222-1 |
| 허용 범위 | min 5,000·max 6,000·오차 10% → 4,500~6,600. 4,499 `below`, 4,500 `within`, 6,600 `within`, 6,601 `above` | D-21 |
| 오차 0%·30%, min=max | 경계값 각각 | D-49 |

### 4.4 텍스트 유사도(연속 일치 길이) — 8장 경계값 표 전부
- 정규화 `normalize()` 7단계 각각 1케이스 + 원문 오프셋 대응표 왕복(정규화 구간 → 원문 span) 검사.
- shingle 해시·구간 묶기·문자 재확인(해시 충돌 강제 주입: 테스트 전용 해시 함수로 서로 다른 20자 창이 같은 해시를 갖게 해 "문자 비교에서 다르면 버림" 확인)·의미 없는 일치(서로 다른 문자 5종 미만) 제외·대표 출처 1건 + `otherSources`.
- 단위 테스트는 `text_shingles` 대신 메모리 색인 구현(`InMemoryShingleIndex`, 같은 인터페이스)을 쓰고, 실제 SQL 경로는 I(`tests/integration/copyright/text-similarity.test.ts`)에서 같은 8장 표의 핵심 6행으로 다시 확인한다.

### 4.5 판정 집계
| 케이스 | 기대 |
|---|---|
| `aggregateVerdict` 6항목 조합 | 가장 심한 판정(`block` > `warn` > `pass`). `[warn, pass, block, warn, pass, pass]` → `block`(GWT-460-1) |
| 적용 항목 누락 1개(6종 각각 빼기) | 예외 `CHECK_INCOMPLETE`(R-EX-CR-3, GWT-460-2). 6개 케이스 모두 |
| `applicable = false` 항목(⑥의 `plot_similarity`) | 집계에서 제외하되 누락으로 보지 않음(06 FR-401) |
| 항목 내 집계 규칙 | R-PN-1~7, R-PL-1~4(작품 단위, 합산 안 함 AC-430-3), R-QT-1~6, R-TP-1~8, R-TX-1~4 각 규칙 1개 이상 + 규칙 간 우선순위(예: R-PN-2와 R-PN-4 동시 충족 → `block` 1건) |
| `externalPlagiarism.not_checked` | 판정 영향 없음(AC-492-1) |
| 파생 판정 | 대상 버전 보고서 없음 → `not_checked`. "보고서 없음 → pass" 분기 부재를 검사하기 위해 `deriveVerdict(undefined)`가 `not_checked`를 돌려주는지 확인(R-EX-CR-2) |

### 4.6 맥락 조립 토큰 예산(`episode-context.ts`, `document-context.ts`)
| 케이스 | 기대 | 근거 |
|---|---|---|
| 항목 12개 글자 한도 | 각 항목 한도 초과 입력 → 한도에서 잘림, `contextManifest`에 `truncated: true` | 04 FR-221, 09 7.4.1 |
| 직전 화 선택 | n=12 → 9·10·11화 전문, 1~8화 요약(GWT-221-1). n=2 → 1화 전문만, n=1 → 없음 | 04 FR-221 |
| 6단계 축소 순서 | `countTokens`가 단계마다 줄어드는 fake 측정값 → 지정 순서대로만 축소, 보존 항목 불변(AC-221-5) | 09 7.4 |
| 축소 후에도 > 160,000 | `CONTEXT_TOO_LARGE`(EC-EP-14) | D-64 |
| 캐시 블록 배치 | 블록 A·B 순서·`cache: true` 위치가 작업마다 같음, 장르·프로젝트 정보가 블록 A에 없음 | 10 2.x, 09 9.1 |
| 비트 단위 재생성 | 구간 k−1·k+1 전문 + 나머지 비트 요약 포함, 회피 지시 블록(`avoidReportId`) 포함 | 09 7.4.1, AC-462-3 |
| 문서 맥락 > 400,000 | `CONTEXT_TOO_LARGE`(EC-DOC-12) | 09 7.2 |

### 4.7 그 밖의 단위 대상
| 대상 | 근거 |
|---|---|
| 기획 문서 구조 검사(필수 H2, ①~⑥ 규칙 경고) — GWT-110~116 | 03 FR-110~116, D-47 |
| ④ 아크 기본 구조 계산(누적 비율, 0.5 올림, 최소 1화, 총 회차 < 아크 수) | 10 8.2, D-149 |
| 일관성 지적 심각도 표·병합 규칙 | 10 5.1·6.2 |
| 비트 검증(`G-BEATS`: 3~6개, 필드 길이) | 04 FR-210, 02 `G-BEATS` |
| 회차 조정 영향 계산(`episodeImpact`, `deleteRows`, 떡밥 `impact`) | 05 FR-304·321 |
| ⑤ 재구성 확정 구간 바이트 비교 | 05 FR-342 |
| diff(`src/lib/diff.ts`, 앞뒤 3줄 문맥·접기) — GWT-372-1 | 05 FR-372, D-155 |
| 보고서 정규 JSON·해시 체인 계산 | 06 FR-471, D-87 |
| 경고 사유 검증(trim 후 10~2,000자) | D-37 |
| 에러 코드 상수 스냅샷(`codes.ts` ↔ 08 6.1·6.3, 1:1) | DoD-11, 08 6장 |
| 메시지 카탈로그: 모든 `message` ≤ 120자, 금지 패턴 `/Error|at \w+\(|SELECT /` 0건, 빈 문자열 0건 | DoD-12, 13 3.1 |
| 로그 redact(비밀값·원고 필드) | NFR-404·602 |
| 입력 zod 스키마(`z.strictObject`·최대 길이·D-49 범위) 경계값 | NFR-405 |
| 상대 시간 표기 경계(60초·60분·24시간) | D-163 |
| 웹 검색 질의 구성(고유명사 외 문장 0) | NFR-802 |
| 가격표·비용 계산(`pricing.ts`) | D-126 |

---

## 5. 통합 테스트(I) 대상

### 5.1 API 계약·가드 에러 코드(08 8.4)
- **행 × 가드 실패 조건**: 08 4장 엔드포인트 표의 각 행마다 성공 1개 + 그 엔드포인트가 낼 수 있는 가드 실패 코드마다 1개. 파일은 모듈별(`tests/integration/api/<module>.contract.test.ts`), 이름 예: `D-10 TD-11 warn 사유 9자 → 422 WARN_REASON_REQUIRED`.
- **공통 응답 형식**: 모든 에러 응답이 `{ error: { code, message, details? } }`이고 `message`가 한국어·비어 있지 않음(DoD-11). 에러 코드별로 HTTP 상태가 `codes.ts` 정의와 일치.
- **인증·권한**: 라우트 목록을 `src/app/api/**/route.ts`에서 자동 수집해 세션 없이 호출 → `/api/auth/login`·`/api/auth/logout`·`/api/health` 외 전부 401(NFR-401, D-450, `auth-boundary.contract.test.ts`). 페이지(`src/app/**/page.tsx`)의 무세션 → `/login` 리다이렉트는 `requireOwner`·proxy가 실서버에서만 돌기 때문에 E2E `tests/e2e/auth-boundary.spec.ts`가 같은 수집 규칙(`tests/helpers/route-list.ts`)으로 확인한다(D-635). 사용자 2명 시드에서 다른 소유자 리소스 → 404(NFR-409).
- **입력 검증**: 엔드포인트마다 알 수 없는 필드·최대 길이 초과·타입 오류 각 1개 → 400 `VALIDATION_ERROR`, 본문 1MiB 초과 → 413(D-172), 퍼징 50케이스(NFR-405, `fast-check` 시드 고정).
- **보안 헤더·CSRF**: Origin 불일치·누락 상태 변경 403(NFR-406, D-633). 헤더(CSP nonce·`frame-ancestors 'none'`·`nosniff`·`Referrer-Policy`·`Permissions-Policy`·운영 HSTS)는 `next.config.ts` `headers()`·proxy가 실서버에서만 붙이므로 존재·스크립트 nonce 일치·CSP 위반 0건은 E2E `tests/e2e/security-headers.spec.ts`, 값 조합은 U `tests/unit/server/http/security-headers.test.ts`·`tests/unit/app/proxy.test.ts`로 확인한다(D-637).
- **멱등성**: `Idempotency-Key` 같은 요청 2회(완료 후 → 첫 응답 재사용, 처리 중 → 409 `IDEMPOTENCY_IN_PROGRESS`), 같은 키 다른 본문 → 422(D-108).
- **낙관적 잠금**: `baseVersionId`·`reportId`·`baseSettingsRev` 불일치 → 409 `VERSION_CONFLICT`(D-109).
- **로그인 제한**: 같은 IP 5회 실패 후 6번째 429(NFR-403).

### 5.2 작업 체인(09 3장)
| 체인 | 확인 |
|---|---|
| 문서: J1 → (성공) TD-02 → J5 → TD-08/09 | 버전 1개, 보고서 1개, 상태 `in_review`/`blocked`, SSE 이벤트 순서 `job.started → job.progress* → job.succeeded → entity.updated` |
| 문서 승인 → J10·J11 | 승인 내용 해시 변경 시에만 등록, 같은 해시 재승인 시 0건 |
| 회차: J2 → 비트 승인 → J3 → J5+J6(같은 트랜잭션) → 합류 → `in_review`/`editing`/`blocked` | 합류는 두 작업 모두 종료 후 1회만 전이(3.3). **합류 경합**: `runJobStep`으로 J5·J6 저장을 동시에 풀어 전이 1회·`entity.updated` 1회 확인 |
| 확정 → J8 → J9(후보 있을 때) → J10·J11 | n+1화 E-03이 J8·J9 완료 전 422 `STORY_STATE_NOT_READY`, 완료 후 202 |
| 조정: J4 → 승인 → ④⑤ `stale` → ④ J1(재구성) → ⑤ J1 | 확정 구간 바이트 불변(GWT-342-1), 확정 아크 변경 시 `job:LOCKED_RANGE_MODIFIED` |
| 프로젝트 생성·설정 변경 → J7 | 보고서 `target_type = project_input`(GWT-411-1) |
| 내보내기 → J12 | 시작 시점 스냅샷, 파일 0600, 24시간 후 `EXPORT_EXPIRED`(가짜 시계) |

### 5.3 실패·재시도·복구
| 대상 | 방식 | 합격 기준 |
|---|---|---|
| 호출 재시도 정책(09 5.1) | fake 오류 스크립트 + `FakeClock` | LLM 3회·검색/임베딩 2회, 대기 2·8·30초(±20% 지터 범위 안), `retry-after` 우선·상한 120초, 비재시도 오류 즉시 실패, 로그 `retry_transient` 줄 수 = 재시도 수 |
| 작업 재시도(BullMQ, 09 5.2) | 작업별 `attempts` 설정 확인 + J9·J10·J11(3회) 실패 주입 | 표 1.1의 재시도 횟수와 같음 |
| 타임아웃(09 5.3) | 가짜 시계로 작업 마감 초과 | `job:JOB_TIMEOUT` + 02 8장 복구 상태 |
| 실패 시 상태 복구(09 5.7) | J1~J12 각각 실패 주입 | 표의 복구 전이·`job.failed(recovered)` 값 일치, 부분 결과 0건(13 1.2-1), 예외: 본문 재조정만 실패 시 마지막 성공 결과 저장(EC-EP-02) |
| 취소(09 5.5) | `queued`·`running` 각각 J-03 | 202, `job.failed(canceled)`, 회차 검사 짝 작업 동시 취소(D-117) |
| 결과 1회 저장(09 5.4) | stall 재실행·reconciler 재등록·취소 경합을 `beforeSave` 훅으로 재현 | 버전·보고서·요약 행 증가 ≤ 1 |
| 금지 조합 C1~C12(09 4.2) | 조합마다 1개 이상, `tests/integration/jobs/concurrency.test.ts` | 표의 방지 방법(가드 코드·유일 인덱스·advisory lock·체인 직렬화) 동작. C10은 J5·J7 동시 저장 후 `prev_report_hash` 체인 분기 0 |
| 허용 동시 실행(09 4.3) | 5행 각각 | 표의 처리대로(TD-03 `basis_outdated`, 비트 `warning = basis_outdated` 등) |
| 워커 재시작(NFR-303) | 자식 프로세스(실제 BullMQ Worker, `tests/fixtures/jobs/hang-worker.ts`)가 J3를 `running`으로 만든 뒤 SIGKILL | 재기동한 워커 역할의 reconciler를 테스트 프로세스에서 가짜 시계로 돌려 (타임아웃 + 180초) 안에 `failed(JOB_TIMEOUT)`, 중복 저장 0(D-695) |
| 등록 유실(NFR-304) | `FLUSHALL`(fork 접두 키 SCAN+DEL, 2.2-4), `failingQueue` | 가짜 시계로 reconciler 주기 60초를 진행해 120초 안에 같은 `jobId`로 재등록(D-695) |
| 정상 종료(NFR-305) | SIGTERM | 진행 작업 완료 대기 ≤ 30초, 새 작업 미수신 |

### 5.4 SSE 이벤트(08 5장)
- 워커가 발행한 이벤트를 08 5.3 zod 스키마로 파싱: **모든 `jobType` × `job.*` 이벤트**(08 8.4).
- 커밋 후 발행(02 1.2-4): 롤백된 트랜잭션에서 이벤트 0건(가드 실패 요청 뒤 스트림 길이 불변).
- `Last-Event-ID` 재생: 연결 끊고 이벤트 3개 발행 후 재연결 → 3개 순서대로 수신. 스트림에서 잘린 ID → `resync(reason = stream_trimmed)`(D-24, MAXLEN ~1000 넘게 발행).
- 프로젝트 범위: 다른 프로젝트 이벤트 미수신, 다른 소유자 프로젝트 구독 404.
- 연결 최대 시간: `maxConnectionMs` 주입으로 서버 종료 → 재연결 시 세션 재확인(EC-SYS-12, D-115).
- 원고 미포함: 모든 이벤트 `data`에 원고·문서 본문 문자열 없음(08 5.2, D-154) — 시드 원고의 20자 창이 이벤트 JSON에 0건.

### 5.5 DB 트리거·제약(07 9장·5장, 12.3-8)
| 대상 | 케이스 |
|---|---|
| append-only 11개 테이블(D-94) | 테이블마다 UPDATE 1건·DELETE 1건 → `append_only_table` 오류(NFR-501, DoD-08) |
| `plan_revisions_guard` | 허용 컬럼(05 AC-350-1 + `model`·`input_filter_result`·`failed_at`, 07 9.2) UPDATE 성공, 그 밖 컬럼 오류 |
| `episodes_delete_guard` | `pending` 외 행 DELETE 오류, `pending` 삭제 허용(D-39) |
| `approvals_gate_check`(D-95) | 앱 가드를 우회한 직접 INSERT: `block` 보고서, `warn` + 사유 9자/공백, 최신 아닌 보고서, 대상 버전 불일치 → 모두 오류 |
| 부분 유일 인덱스 | `jobs_active_target_uq`(같은 대상 활성 작업 2개 INSERT 오류), 그 밖 07 5장 부분 유일 인덱스 각 1건 |
| CHECK 제약 | 07 5장 CHECK마다 위반 INSERT 1건(해시 형식 D-105, 보고서 대상 FK 조합 D-103, `story_states` 1MB D-106 등) |
| 해시 체인 검증 C-06 | 1,000건 시드 → 일치. 중간 1건 `report_hash`를 트리거 비활성 상태(owner 계정)에서 바꾼 뒤 → 불일치 위치 보고(DoD-08) |
| KPI-5 쿼리(07 6.8) | 정상 흐름 시드 후 0. `approvals_gate_check`를 owner 계정으로 끈 상태에서 위반 행 삽입 → 1(쿼리 자체 검증) |
| KPI-6 쿼리(07 6.8, D-80) | 지적 evidence가 확정 회차 3개를 가리키는 시드 → 기대 비율 |
| 스키마 검사(NFR-901) | 모든 도메인 테이블 `owner_id NOT NULL`(information_schema 조회) |
| 리포지토리 표면(NFR-502, GWT-350-1·370-1) | 증빙·버전 리포지토리 모듈에 `delete`·허용 밖 `update` 함수 export 0개(U, 모듈 export 목록 검사) |

### 5.6 NFR 중 검증 시점 "CI" 항목
12-nfr 1장에서 검증 시점에 "CI"가 있는 항목은 아래처럼 I 또는 U·E로 실행한다(10.4 표에 전체 대응).

| NFR | 테스트 |
|---|---|
| NFR-204 | U 3.3-⑧ |
| NFR-206 | E `tests/e2e/usage.spec.ts` + SQL 대조 |
| NFR-207 | I 가짜 사용량 주입(80%·100%) → 배너 API 값·알림 1회, 작업 등록 202 유지(D-168) |
| NFR-301 | I 5.3 재시도 정책 |
| NFR-303·304·305 | I 5.3 카오스 |
| NFR-401·403·405·406·409 | I 5.1(NFR-401 페이지 경계·NFR-406 헤더 존재는 E `auth-boundary.spec.ts`·`security-headers.spec.ts`, D-635·D-637) |
| NFR-402 | U argon2id 파라미터 + I `users`·`sessions` 행에 평문 0 |
| NFR-404 | CI `gitleaks` + 빌드 번들 검사(`.next/static`에서 `sk-ant-` 패턴 0) + I 로그 센티널(가짜 키 문자열이 로그·응답·DB에 0) |
| NFR-408 | CI `pnpm audit --prod --audit-level high` |
| NFR-501·502·504 | I 5.5 |
| NFR-601 | I 로그 캡처 → 모든 줄 JSON 파싱 + 필수 필드 |
| NFR-602 | E 센티널: 시드 원고에 고유 센티널 문장을 넣고 E2E 전 과정의 web·worker 로그에서 20자 이상 연속 문자열 0건(DoD-15) |
| NFR-603 | I fake 호출 수 = `llm.call` 로그 줄 수(실패 호출 포함) |
| NFR-701·702·704 | I 하트비트 만료·작업 실패 3회·fake 웹훅 수신 시각/재알림 간격(가짜 시계) |
| NFR-801 | E 생성 마법사·설정 화면 고지 문구 표시 |
| NFR-802 | U 웹 검색 질의 + I `EMBEDDING_PROVIDER=local` 설정에서 외부 HTTP 0회(네트워크 차단 훅) |
| NFR-901 | I 5.5 스키마 검사 + U Redis 키 생성 함수가 모두 `projectId`/`ownerId` 포함 |

---

## 6. 9.3 캐시·모델 라우팅 관련 fake 테스트
09 16장 인계 "9.3 무효화 조건별 fake 클라이언트 테스트"는 캐시 적중을 실제로 잴 수 없으므로 **요청 형태가 같은지**로 검증한다(I, `tests/integration/llm/caching.test.ts`).

| 조건 | 확인 |
|---|---|
| 같은 프로젝트 두 문서 생성 | 두 요청의 블록 A 텍스트·`cache` 표지 바이트 동일 |
| 의존 문서 재승인 | 다음 요청 블록 B 텍스트 변경, 블록 A 동일 |
| 같은 작업 내 재조정 호출 | 블록 A·B 동일, `effort` 동일(`high`) |
| 장르가 다른 두 프로젝트 심사 | 블록 A_review가 장르별로 다르고 같은 장르끼리 동일 |
| `PROMPT_VERSION` 변경(테스트에서 상수 모킹) | 블록 A 변경 |
| 2번째 생성 호출 `cacheReadTokens = 0`(fake 강제) | `llm.cache_miss_unexpected` warn 로그 1줄(09 9.5) |

---

## 7. E2E 시나리오(E)

### 7.1 실행 구성
- `playwright.config.ts`: `webServer` 2개(`pnpm start --port 3100`, 준비 확인 `url`은 DB를 쓰지 않는 `/`(T-107 이후 쿠키 없는 `/` → `/projects` → `/login` 리다이렉트도 DB를 조회하지 않는다, D-638); `pnpm start:worker`, 준비 확인 `wait.stdout`의 `worker.started` 로그), 두 서버 환경 `NODE_ENV=production`, `LLM_PROVIDER=fake`, `WEB_SEARCH_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`, `PLAGIARISM_PROVIDER=none`, `FAKE_LLM_FIXTURE_SET=e2e-main`(T-201 이후), 전용 DB `nowrite_e2e`(globalSetup에서 템플릿 복제), Redis는 같은 서버의 DB 14번(개발 하트비트 키와 분리), `workers: 1`(단일 소유자·순차 집필 시나리오라 병렬 이득이 작음), `retries: 1`(9.2 flaky 규칙), `trace: 'retain-on-failure'`. `pnpm start`가 빌드 결과를 쓰므로 `pnpm build`가 선행되어야 한다(9.3 순서 9→10). webServer가 globalSetup보다 먼저 뜨므로 공급자 검사(`assertFakeProviders`)는 설정 파일 맨 위에서 하고, `/api/health`의 `worker: "ok"`는 스펙이 `expect.poll`로 기다린다(D-306·D-312).
- 테스트 프로세스에는 `tests/e2e/fixtures.ts`의 auto fixture로 network-guard `localhost-only`를 건다. E2E 스펙은 `@playwright/test` 대신 이 파일의 `test`·`expect`를 import한다.
- 시드: Playwright 테스트 코드가 `tests/helpers/factories.ts`를 직접 import해 DB에 상태를 만든다. **테스트 전용 HTTP 엔드포인트는 만들지 않는다**(운영 빌드 노출 위험 제거).
- fake LLM 응답 선택(3.1)은 워커 프로세스 안에서 일어나므로, E2E는 스크립트 대신 `e2e-main` 세트의 키 규칙으로 결과를 정한다. 예: `copyright/episode:4/plot_similarity.json` = 비관용 일치 2개 → 4화 `warn`.
- 모든 시나리오 끝에 그 화면에서 `@axe-core/playwright` 검사(위반 0, DoD-13).

### 7.2 종단 시나리오 `tests/e2e/main-flow.spec.ts`(DoD-04, spec-plan Step 15 시나리오 포함)
총 회차 6화 프로젝트로 실행한다(⑤ 생성 크기를 줄여 시간 단축. 규칙은 총 회차와 무관).

| 단계 | 사용자 행동 | 확인(화면 + DB) |
|---|---|---|
| 1 | 로그인 → 생성 마법사(장르 현대 판타지, 키워드 2개, 총 6화) → 생성 | 문서 보드, 문서 6개 "초안", 입력 필터 보고서 1건, 외부 전송 고지 표시(NFR-801) |
| 2 | ① AI 생성 → 진행률 표시(SSE) → 검사 `pass` → 승인 | 진행률 갱신 ≤ 2초 표시, ① "승인됨", ② 버튼 활성 |
| 3 | ②~⑥ 같은 흐름, ③은 `warn`(픽스처) → 사유 모달에 9자 입력(버튼 비활성) → 10자 입력 → 승인 | 경고 승인 모달 무보장 짧은 고지(DoD-09), `approvals.reason` 저장 |
| 4 | 집필 게이트 열림 확인 → 회차 목록 | 배너 "집필 게이트가 열렸습니다", 1화 다음 행동 "비트 생성" |
| 5 | 1~3화: 비트 생성 → 1개 수정 → 승인 → 본문 생성 → 자동 검사 `pass` → 확정 | 각 화 `locked`, 요약 생성 완료 후 다음 화 버튼 활성(`STORY_STATE_NOT_READY` 이전에는 비활성 이유 툴팁) |
| 6 | 4화 생성 → 검사 `warn` → 사유 입력 확정 | 저작권 검토 패널 노란 강조, 확정 후 `locked` |
| 7 | 총 회차 조정: 줄이기 N = L+1 = 5 요청 → 조정안(옵션 1개) → 승인 | ④⑤ "재검토 필요", 게이트 닫힘 배너, 6화 행 삭제 |
| 8 | ④⑤ AI 재구성 → 검사 → 재승인 | 게이트 다시 열림, ⑤ 1~4화 부분 바이트 불변(DB 확인) |
| 9 | 직전 조정 되돌리기 요청 → 승인 → ④⑤ 재구성·재승인 | 총 회차 6 복원, 6화 `pending` 재생성 |
| 10 | 5화 비트 생성 → 본문 생성 → 검사 `pass` → 확정(spec-plan "재승인 → 4화 생성"의 다음 회차 진행 확인) | 5화 `locked` |
| 11 | 검토 기록 → 필터 → JSON 내보내기 다운로드 → 무결성 검증 실행 | 내보내기 파일 `reportHash` = DB 값, 검증 결과 "일치", 무보장 긴 고지(DoD-09) |
- spec-plan의 "1~3화 확정 → 회차 조정 → 재승인 → 4화 생성" 순서는 DoD-04의 "4화 `warn` 확정 → 조정"과 다르다. DoD-04가 더 넓은 경로를 포함하므로 위 표는 DoD-04 순서를 따르고, spec-plan 순서는 `tests/e2e/plan-revision.spec.ts`의 "3화 확정 후 늘리기 조정 → ④⑤ 재승인 → 4화 생성" 시나리오로 별도 실행한다.

### 7.3 그 밖의 E2E 파일
| 파일 | 시나리오 |
|---|---|
| `auth-boundary.spec.ts` | `src/app/**/page.tsx` 수집 → 허용 목록(`/login`) 외 무세션 요청이 3xx를 거쳐 `/login` 도착, `/projects` → `/login?next=%2Fprojects`(NFR-401, D-635) |
| `login.spec.ts` | 틀린 비밀번호 `INVALID_CREDENTIALS` 문구, 성공 → `next`·`/projects`, 로그인 상태 `/login` → `/projects`, `next=//evil.com` 거부, 5회 실패 후 429 카운트다운·버튼 비활성(11 5.0, A-01, D-645) |
| `security-headers.spec.ts` | 페이지·`/api/health` 응답 보안 헤더, `<script>` nonce = 응답 CSP nonce, 콘솔 CSP 위반 0건·로그인 폼 하이드레이션(NFR-406, D-637·D-646) |
| `wizard.spec.ts` | 키워드 0개 "다음" 비활성(GWT-101-1), 입력 필터 경고 확인 모달(GWT-412-1), 임시 저장 복원 |
| `project-list.spec.ts` | 탭·정렬(GWT-104-1), 보관·해제 |
| `document-board.spec.ts` | 버튼 문구·비활성 이유(GWT-150-1·152-1), stale 카드 "무엇이 바뀌었나"(GWT-141-1·373-1), 다른 탭 저장 충돌 안내(EC-DOC-07 화면), 입력 필터 배너 숨기기 후 새로고침 유지(AC-412-2) |
| `episode-editor.spec.ts` | 확정 비활성 이유(GWT-204-1), 검사 결과 탭(GWT-234-1), 최종화 배너(GWT-250-2), 리셋 배너(GWT-270-1), 저장 안 한 변경 시 전이 버튼 비활성(D-161) |
| `story-state.spec.ts` | 상태 기록 변경 강조(GWT-260-1), 떡밥 현황(GWT-261-1) |
| `plan-revision.spec.ts` | 비교 화면 탭(GWT-352-1), 되돌리기 불가 문구(GWT-362-1), spec-plan 순서 시나리오(7.2 주석) |
| `copyright-panel.spec.ts` | 강조 색·아이콘(GWT-472-1), 차단 배지·승인 불가 |
| `notices.spec.ts` | 무보장 고지 4곳(GWT-491-1, DoD-09) 스냅샷 |
| `sse-resilience.spec.ts` | 10초 차단 후 재연결·토스트 1회(EC-SYS-10), 장시간 실패 → 폴링·401 이동(EC-SYS-11) |
| `system-banners.spec.ts` | 워커 중단 배너 60초 이내(EC-SYS-07) |
| `session.spec.ts` | 세션 만료 → 재로그인 → 임시본 복원(EC-SYS-15), 로그아웃 시 임시본 삭제(D-176) |
| `usage.spec.ts` | 사용량 화면 합계 = SQL(NFR-206) |
| `a11y.spec.ts` | 주요 8화면 axe 0건(DoD-13), 키보드 시나리오(모달 포커스 가두기·복귀, 드래그 대안), 640px 뷰포트 200% 확대 대응(11 12.1) |

---

## 8. 저작권 검사 검증 픽스처와 기대 판정

- 위치: `tests/fixtures/copyright/*.ts`(텍스트·시드 정의) + `tests/fixtures/llm/copyright/**`(LLM 분류 고정 응답) + `tests/fixtures/web-search/copyright.json`.
- 텍스트 유사도 픽스처는 **외부 원문을 쓰지 않는다**. 비교 코퍼스는 자체 생성물뿐이므로(06 FR-440, C-2) "의도적 표절 문장"은 `seedOtherProjectCorpus()`로 다른 프로젝트 확정 회차에 창작 문장 S를 넣고, 검사 대상에 S의 일부를 그대로 넣어 만든다.
- LLM 항목(고유명사·플롯·인용·상표/인물)은 CI에서 fake 분류 응답을 주입하므로, 아래 "기대 판정"은 **규칙 계산의 정답**이다. 같은 입력의 실제 모델 정확도는 EV-CR(3.5)이 잰다(EV-CR은 아래 CF-PN·PL·QT·TP를 실제 모델용 입력으로 재사용한다).

### 8.1 텍스트 유사도(CF-TX) — 경계값(spec-plan 검증 기준 "20자/50자")
기본 W=20, B=50. L = 정규화 기준 연속 일치 글자 수. 수준: U(메모리 색인) 전 행 + I(SQL 경로) ★ 행.

| ID | 출처 | 일치 구성 | L | 기대 항목 판정 | 규칙 |
|---|---|---|---|---|---|
| CF-TX-01 | 다른 프로젝트 확정 회차 | 창작 문장 19자 그대로 | 19 | `pass`, finding 0 ★ | R-TX-4 |
| CF-TX-02 | 같음 | 20자 | 20 | `warn` ★ | R-TX-3 |
| CF-TX-03 | 같음 | 21자 | 21 | `warn` | R-TX-3 |
| CF-TX-04 | 같음 | 49자 | 49 | `warn` ★ | R-TX-3 |
| CF-TX-05 | 같음 | 50자 | 50 | `block`, `matchLength = 50` ★ | R-TX-1 |
| CF-TX-06 | 같음 | 51자 | 51 | `block` | R-TX-1 |
| CF-TX-07 | 다른 프로젝트 승인 문서(②) | 50자 | 50 | `block` | R-TX-1 |
| CF-TX-08 | 같은 프로젝트 직전 확정 회차 | 120자 | 120 | `warn`, `sameProject = true` ★ | R-TX-2 |
| CF-TX-09 | 같은 프로젝트 ③ 승인본 | 60자(회차 검사) | — | finding 0(비교 제외) | 06 FR-440 ※1 |
| CF-TX-10 | 다른 프로젝트 | 원문 49자 + 띄어쓰기·전각·곡선 따옴표만 다른 표기, 정규화 후 50자 연속 | 50 | `block`(정규화로 잡힘) ★ | FR-440 + R-TX-1 |
| CF-TX-11 | 다른 프로젝트 | 원문은 52자처럼 보이나 공백 3자 포함, 정규화 후 49자 | 49 | `warn`(공백은 세지 않음) | FR-440 6단계 |
| CF-TX-12 | 다른 프로젝트 | `"……!!!……!!!……"` 반복 60자(서로 다른 문자 2종) | 60 | 버림, `pass` | FR-441-5, AC-441-4 |
| CF-TX-13 | 다른 프로젝트 | 서로 다른 문자 정확히 5종으로 된 50자 | 50 | `block`(5종은 제외 대상 아님) | FR-441-5 경계 |
| CF-TX-14 | 다른 프로젝트 2곳 | 같은 대상 구간이 출처 A와 55자, 출처 B와 52자 | 55 | `block`, finding 1건 + `otherSources = 1` | FR-441-6 |
| CF-TX-15 | 다른 프로젝트 | 해시 충돌 강제(U 전용) | — | 구간 버림 | FR-441-4 |
| CF-TX-16 | W=30, B=80 설정 | 29 / 30 / 60 / 79 / 80자 | — | `pass` / `warn` / `warn` / `warn` / `block` | FR-442, AC-441-5 |
| CF-TX-17 | W=20, B=21(최소 간격) | 20 / 21자 | — | `warn` / `block` | FR-442 |
| CF-TX-18 | 설정 저장 | `{ warn: 19 }`, `{ warn: 201 }`, `{ warn: 50, block: 50 }` | — | 각 400 `VALIDATION_ERROR`(GWT-442-1) ★ | FR-442, D-85 |
| CF-TX-19 | `discarded` 회차·승인된 적 없는 버전 | 60자 | — | finding 0(코퍼스 제외) | FR-440 |
| CF-TX-20 | 보관된 다른 프로젝트 | 50자 | 50 | `block`(보관도 포함) | FR-440 |
| CF-TX-21 | `text_index` 미완료 | 색인 전 확정 회차와 60자 | — | EC-CR-19 기대 동작대로 | 13 EC-CR-19 |

### 8.2 입력 필터(CF-IF)
| ID | 입력 | fake L2 | 기대 |
|---|---|---|---|
| CF-IF-01 | 지시문 "나 혼자만 레벨업처럼 써줘" | 미사용(L1 사전 적중) | `warn`, `detector = l1_lexicon`, `kind = existing_work`(GWT-410-1) |
| CF-IF-02 | 키워드에 실존 연예인 이름 | `real_person` 분류 | `warn` |
| CF-IF-03 | 평범한 지시문 "주인공의 첫 전투를 긴장감 있게" | `none` | `pass` |
| CF-IF-04 | CF-IF-01과 같은 입력, L2 재시도 소진 | 529×4 | 생성 계속, `input_filter_result = { verdict: "warn", status: "l2_failed" }`(R-EX-CR-7, GWT-411-2) |
| CF-IF-05 | 프로젝트 입력 필터(J7) 실패 | 529×4 | 보고서 0건, 프로젝트 사용 가능(비차단) |

### 8.3 고유명사(CF-PN)
| ID | 후보·검색 결과(fake) | LLM 분류(fake) | 기대 | 규칙 |
|---|---|---|---|---|
| CF-PN-01 | 작품 제목 후보 "나 혼자만 레벨업", 검색 1건(웹소설 제목) | `title`·`work_title`·`exact`·출처 1 | `block` | R-PN-2(GWT-421-1) |
| CF-PN-02 | 제목 후보 부분 일치 | `partial` | `warn` | R-PN-3 |
| CF-PN-03 | 인물명 "천마신교" 검색 결과 다수 | `exact`·`high`·출처 2 | `block` | R-PN-4 |
| CF-PN-04 | 인물명 흔한 이름 "김민준" | `exact`·`low` | `pass` | R-PN-1 |
| CF-PN-05 | `exact`·`medium` | — | `warn` | R-PN-5(GWT-421-3) |
| CF-PN-06 | `exact`·`high`인데 LLM 제시 URL이 검색 결과에 없음 | — | 출처 0 → 최대 `warn` | R-EX-CR-6, EC-CR-08 |
| CF-PN-07 | 검색 정상 0건 | `none` | `pass` | R-EX-CR-8, EC-CR-03 |
| CF-PN-08 | 신규 후보 75개 | 60개 분류 | 60개 검색, `notSearched = 15`, 항목 ≥ `warn` | R-PN-7, GWT-421-2 |
| CF-PN-09 | 검색 503×3 | — | 작업 실패, 보고서 0, `cause = search_failed` | R-EX-CR-1, EC-CR-01 |
| CF-PN-10 | 검색 60초 무응답 | — | 작업 실패, `cause = timeout` | EC-CR-02 |
| CF-PN-11 | 30일 이내 같은 후보 검색 캐시 존재 | — | 웹 검색 호출 0, 캐시 결과로 판정 | D-86 |
| CF-PN-12 | 같은 프로젝트 ② 고유명사 사전에 이미 있는 이름(회차 검사) | — | 신규 후보에서 제외 | 06 FR-420 |

### 8.4 설정·플롯 유사도(CF-PL)
| ID | fake 일치 요소 | 기대 | 규칙 |
|---|---|---|---|
| CF-PL-01 | 작품 X와 비관용 `cast_setup`·`world_rule`·`plot_sequence` | `block` | R-PL-1(AC-430-1) |
| CF-PL-02 | 작품 X 3개 중 1개 `isConventional = true` | `warn` | R-PL-3(AC-430-2) |
| CF-PL-03 | 작품 X 1개 + 작품 Y 2개 | `warn`(작품 단위, 합산 안 함) | AC-430-3 |
| CF-PL-04 | `world_rule`·`cast_setup`만 3개 | `warn` | R-PL-2 |
| CF-PL-05 | 일치 1개 | `pass`(note) | R-PL-4 |
| CF-PL-06 | ⑥ 검사 | LLM 호출 0회, `applicable = false` | AC-430-5 |
| CF-PL-07 | `plot_similarity` 529×4 / 스키마 위반 3회 / 거절 | 작업 실패, 보고서 0 | EC-CR-04~06 |

### 8.5 인용(CF-QT) — W·B 경계 포함
| ID | fake 분류 | L | 기대 | 규칙 |
|---|---|---|---|---|
| CF-QT-01 | `lyrics`, `lineCount = 1` | 8 | `block` | R-QT-3(GWT-450-1) |
| CF-QT-02 | `poem`, `lineCount = 0` | 10 / 9 | `block` / (R-QT-3 불충족 → 다음 규칙) | R-QT-3 경계 |
| CF-QT-03 | `dialogue`, `verbatim = true` | 50 / 49 / 20 / 19 | `block` / `warn` / `warn` / `pass`(note, `sourceWork ≠ null`) | R-QT-4·5·6 |
| CF-QT-04 | `verbatim = false` | — | `pass`(note) | R-QT-1 |
| CF-QT-05 | `creatorDeathYear + 70 < 검사 연도` | 80 | `pass`(note `public_domain_candidate`) | R-QT-2 |

### 8.6 상표·실존 인물(CF-TP)
| ID | fake 분류 | 기대 | 규칙 |
|---|---|---|---|
| CF-TP-01 | 근현대 인물 `negative` | `block` | R-TP-3(GWT-451-1) |
| CF-TP-02 | 근현대 인물 `character` | `warn` | R-TP-4 |
| CF-TP-03 | 역사 인물 `negative` / 그 밖 | `warn` / `pass` | R-TP-1·2 |
| CF-TP-04 | 상표 `product_defect` | `block` | R-TP-6 |
| CF-TP-05 | 상표 `in_world_name` / `background` | `warn` / `pass` | R-TP-7·8 |

### 8.7 게이트·재검사(CF-GT)
| ID | 상황 | 기대 |
|---|---|---|
| CF-GT-01 | `block` 문서 같은 내용 재제출(편집·되돌리기로 같은 해시 `draft`를 만든 뒤 제출. `blocked`에서 바로 제출은 02 2.3대로 409) | 422 `BLOCKED_CONTENT_UNCHANGED`(EC-DOC-05, `details.blockedReportId`) |
| CF-GT-02 | 기준 50→200 상향 후 같은 내용 재검사 | 422 `BLOCKED_CONTENT_UNCHANGED`(EC-CR-13, GWT-462-3) |
| CF-GT-03 | `block` 구간 수정 후 재검사 `pass` | 승인 200 |
| CF-GT-04 | `warn` 사유 `" 짧은사유 "`(trim 4자) / 9자 / 10자 / 2,000자 / 2,001자 | 422 / 422 / 200 / 200 / 400 |
| CF-GT-05 | 6항목 중 `trademark_person`만 실패 | 보고서 0, 파생 판정 `not_checked`, 승인 거절(실패 복구로 `draft`라 409 `DOCUMENT_INVALID_TRANSITION`. 보고서 없는 `in_review`의 422 `COPYRIGHT_REPORT_MISSING`은 U 4.5) |
| CF-GT-06 | 보고서 6항목 고정 순서·`engine.promptVersions` 기록 | GWT-470-1, 10 10.2 표 |

---

## 9. 추적 자동화와 CI

### 9.1 추적 검사 스크립트(`scripts/check-traceability.ts`)
CI 단계 "traceability"에서 실행하며, 아래 중 하나라도 어기면 실패한다.

1. **ID 수집**: spec 문서에서 정규식으로 수집 — `13-edge-cases-acceptance.md`의 `GWT-*`(153)·`EC-*`(80)·`R-EX-CR-*`(9)·`DoD-*`(18), `requirements/03~06`의 `AC-*`, `02-state-machines.md`의 전이 ID, 08 6.1·6.3 에러 코드.
2. **테스트 이름 수집**: `vitest list --json`(unit·integration)과 `playwright test --list --reporter=json`의 테스트 전체 이름. 수동 시험은 `docs/manual-tests.md` 표의 ID.
3. **규칙**: ① 모든 GWT·EC·AC·R-EX-CR ID가 1개 이상 테스트 이름(또는 수동 시험 표)에 있다 ② 이 문서 10.1·10.2 표의 "수준"과 실제 테스트 위치가 일치한다(U 표기면 `tests/unit/`에 있어야 함) ③ 수동 시험으로 대체한 EC가 5개 이하(DoD-03) ④ 테스트 이름에 있는 ID가 spec에 존재한다(오타·삭제된 ID 검출).
4. **출력**: `reports/traceability.json`·`.md`(ID별 테스트 목록, 누락 목록). CI 산출물로 보관하고 DoD-01·02·03의 증빙으로 쓴다.

### 9.2 전이·에러 코드 커버리지 리포트(DoD-05)
- 도메인 서비스가 전이를 커밋할 때와 가드가 실패할 때 `NODE_ENV=test`에서만 `reports/raw/transitions-<worker>.ndjson`에 `{ transition, guardCode }`를 남긴다(운영은 no-op).
- `scripts/report-transition-coverage.ts`가 unit·integration·e2e 실행 결과를 합쳐 02의 TD-00~15, TE-00~20(02 5.2 표에 정의된 행), TP-00~05와 02 9.2 에러 코드 23개 + 03~06·08 추가 코드(08 6.1·6.3 전체)를 대조한다. **미실행 전이·코드가 1개라도 있으면 CI 실패.**

### 9.3 CI 파이프라인(01 7.10 확장)
01 7.10 순서를 유지하고 아래를 끼워 넣는다.

| 순서 | 단계 | 명령 | 비고 |
|---|---|---|---|
| 1 | 설치 | `pnpm install --frozen-lockfile` | |
| 2 | 포맷 | `pnpm format:check` | |
| 3 | 린트 | `pnpm lint` · `pnpm lint:deps` | ESLint 규칙에 `vitest/no-disabled-tests`·`vitest/no-focused-tests`·`playwright/no-skipped-test`·`playwright/no-focused-test` 오류. 3.3 규칙 회귀는 `tests/unit/config/dependency-cruiser.test.ts`(01 3.3). 로컬 규칙 `nowrite/no-unscoped-select` 회귀는 `tests/unit/config/eslint-owner-scope.test.ts`(NFR-409, 01 7.8) |
| 4 | 타입 | `pnpm typecheck` | |
| 5 | 비밀값·의존성 | `gitleaks detect --source . --redact` · `pnpm audit --prod --audit-level high` | NFR-404·408, DoD-14. gitleaks는 버전·sha256 고정 릴리스 바이너리로 전체 이력(`fetch-depth: 0`)을 검사하고 `.gitleaks.toml`은 기본 규칙 확장 |
| 6 | 프롬프트 통제 | `pnpm check:prompt-version --base "$BASE_SHA"`(= `tsx scripts/check-prompt-version.ts`) | 10 10.3-1. `BASE_SHA` = `pull_request.base.sha \|\| event.before`, 비었거나 0으로 채운 SHA면 경고 후 통과(D-588). `static` 잡 안에서 실행 |
| 7 | 단위 | `pnpm test --coverage` | 9.4 임계값 미달 시 실패(T-607 전까지는 보고만, 15 0.1-6) |
| 8 | 통합 | `pnpm test:integration --shard=${i}/4 --coverage --passWithNoTests` | `docker compose up -d --wait postgres redis`(`pgvector/pgvector:pg17`, `redis:7.4-alpine`, 로컬과 같은 `docker-compose.yml`). 4개 잡 병렬. 파일이 샤드보다 적으면 빈 샤드 허용 |
| 9 | 빌드 | `pnpm build` | 번들 비밀값 검사 포함(NFR-404, T-606에서 추가) |
| 10 | E2E | `pnpm test:e2e` | fake 공급자 3종, axe 포함 |
| 11 | 추적·커버리지 합산 | `tsx scripts/check-traceability.ts` · `tsx scripts/report-transition-coverage.ts` · `tsx scripts/merge-coverage.ts` | 7·8·10 산출물 필요(`needs`) |
- CI 환경 변수에 `ANTHROPIC_API_KEY`·`VOYAGE_API_KEY`를 두지 않는다. 테스트 부트스트랩(`tests/helpers/assert-fake.ts`)이 `LLM_PROVIDER`·`WEB_SEARCH_PROVIDER`·`EMBEDDING_PROVIDER`가 `fake`가 아니면 즉시 실패시키고, 네트워크 차단 훅이 `localhost` 외 연결을 거부한다.
- 산출물 보관 14일: JUnit XML, 커버리지 HTML, `reports/traceability.*`, 전이 커버리지, Playwright trace(실패 시).
- 예상 소요: 전체 ≤ 25분(통합 4 샤드·E2E 병렬 잡).
- 잡 구성: `static`(1~6, 6단계는 T-202에서 추가)·`unit`(7)·`integration`(8, 샤드 4개)·`build-e2e`(9·10, 빌드 산출물을 같은 잡의 E2E가 사용)·`ci`(집계). `ci`는 `needs`로 앞 잡을 모두 기다리고(`if: always()`) 하나라도 `success`가 아니면 실패한다. `main` 브랜치 보호의 필수 상태 검사는 `ci` 하나만 걸어 단계가 늘어도 보호 설정을 바꾸지 않는다. 11단계는 `ci` 앞 잡으로 추가한다.
- 통합·E2E는 GitHub 서비스 컨테이너를 쓰지 않는다. 서비스 컨테이너는 postgres `command`(`shared_preload_libraries=pg_stat_statements`)와 `docker/postgres/init.sql` 마운트를 지원하지 않기 때문이다.
- pnpm 10은 `pnpm <script> -- <인자>`의 `--`를 vitest에 그대로 넘겨 인자가 무시되므로 `--` 없이 쓴다. JUnit은 `--reporter=default --reporter=junit --outputFile.junit=reports/<이름>.xml`로 `reports/`에 쓴다.
- 워크플로 `env`에 `.env.example`의 로컬 기본 접속값과 공급자 `fake`(LLM·웹 검색·임베딩)·`none`(표절)을 적는다. 외부 액션은 커밋 SHA로 고정하고 버전은 주석으로 적는다(NFR-408).

### 9.4 커버리지 목표(Vitest v8, unit + integration 합산)
| 범위 | 라인 | 분기 | 근거 |
|---|---|---|---|
| `src/server/domain/*/state-machine.ts`, `src/server/domain/copyright/{normalize,text-similarity,rules/*,aggregate}.ts`, `src/lib/char-count.ts`, `src/server/domain/document/dependencies.ts` | 100% | 100% | 게이트·판정 핵심 로직. 한 분기라도 빠지면 KPI-5·R-EX-CR 위반 가능 |
| `src/server/domain/**`(위 제외) | ≥ 90% | ≥ 85% | 도메인 서비스·가드 |
| `src/server/jobs/**`, `src/server/llm/**`(fake-client 제외) | ≥ 85% | ≥ 80% | 파이프라인·재시도 |
| `src/app/api/**` | ≥ 85% | ≥ 75% | Route Handler |
| 전체(`src/**`, `src/components/**`·`src/app/**/page.tsx` 제외) | ≥ 80% | ≥ 70% | — |
| 전이·에러 코드(9.2) | 100% 실행 | — | DoD-05 |
| GWT·EC·AC·R-EX-CR(9.1) | 100% 연결 | — | DoD-01~03 |
- React 화면 코드는 라인 커버리지 대신 E2E 시나리오 목록(7장)과 axe 결과로 관리한다.
- 임계값은 `vitest.config.ts`의 `coverage.thresholds`(경로별 glob)로 강제하고(T-607부터. 그 전에는 `test.coverage`로 보고·아티팩트만 만든다, 15 0.1-6), 낮추는 변경은 PR 설명에 사유를 적고 decisions.md에 기록한다.

### 9.5 flaky·결함 관리
- 단위·통합 `retry: 0`. E2E `retries: 1`이며, 재시도로 통과한 테스트는 리포트에 flaky로 표시되고 CI 요약에 경고를 남긴다. flaky로 표시된 테스트는 2영업일 안에 원인을 고치거나 결정적으로 바꾼다. **출시 판정용 최종 실행(DoD-02)은 flaky 0건**이어야 한다.
- 시간 의존 테스트는 실제 `setTimeout` 대기를 쓰지 않는다(`FakeClock`). 예외는 카오스 테스트(5.3)와 E2E의 SSE 재연결(브라우저 실시간)뿐이며, 이들의 대기 상한은 기대 시간의 3배로 둔다.
- 테스트가 잡은 결함은 GitHub 이슈 라벨 `bug` + 추적 ID(예: `EC-PR-08`)로 등록하고, 수정 PR에 같은 ID의 회귀 테스트를 포함한다.

---

## 10. 추적 표

### 10.1 수용 기준(GWT, 13 4.1~4.4) → 테스트
- 수준·파일은 이 표가 기준이며 9.1 규칙 ②로 검사한다. 각 행의 테스트 이름에는 GWT ID와 "원본 AC" 열의 AC ID가 모두 들어간다.
- 합계 145행: U 18 · U+I 2 · I 106 · I+E 6 · E 13.

| GWT ID | FR | 수준 | 테스트 파일 | 원본 AC |
|---|---|---|---|---|
| GWT-101-1 | FR-101 | E | `tests/e2e/wizard.spec.ts` | AC-101-1 |
| GWT-102-1 | FR-102 | I | `tests/integration/project/projects.test.ts` | AC-102-1 |
| GWT-103-1 | FR-103 | I | `tests/integration/project/projects.test.ts` | AC-103-1, AC-411-1 |
| GWT-104-1 | FR-104 | E | `tests/e2e/project-list.spec.ts` | AC-104-1 |
| GWT-105-1 | FR-105 | I | `tests/integration/project/projects.test.ts` | AC-105-1 |
| GWT-106-1 | FR-106 | I | `tests/integration/project/projects.test.ts` | AC-106-1 |
| GWT-107-1 | FR-107 | I | `tests/integration/project/projects.test.ts` | AC-107-1 |
| GWT-107-2 | FR-107 | I | `tests/integration/project/projects.test.ts` | (EC-PR-14) |
| GWT-108-1 | FR-108 | I | `tests/integration/project/projects.test.ts` | AC-108-1 |
| GWT-110-1 | FR-110 | U | `tests/unit/document/structure-check.test.ts` | AC-110-1 |
| GWT-111-1 | FR-111 | U | `tests/unit/document/structure-check.test.ts` | AC-111-1 |
| GWT-112-1 | FR-112 | U | `tests/unit/document/structure-check.test.ts` | AC-112-1 |
| GWT-113-1 | FR-113 | U | `tests/unit/document/structure-check.test.ts` | AC-113-1 |
| GWT-114-1 | FR-114 | U | `tests/unit/document/structure-check.test.ts` | AC-114-1 |
| GWT-115-1 | FR-115 | U | `tests/unit/document/structure-check.test.ts` | AC-115-1 |
| GWT-116-1 | FR-116 | U | `tests/unit/document/structure-check.test.ts` | AC-116-1 |
| GWT-120-1 | FR-120 | I | `tests/integration/document/lifecycle.test.ts` | AC-120-1 |
| GWT-121-1 | FR-121 | I | `tests/integration/document/generation.test.ts` | AC-121-1 |
| GWT-121-2 | FR-121 | I | `tests/integration/document/generation.test.ts` | (EC-DOC-08) |
| GWT-122-1 | FR-122 | I | `tests/integration/document/generation.test.ts` | AC-122-1 |
| GWT-123-1 | FR-123 | I | `tests/integration/document/generation.test.ts` | AC-123-1 |
| GWT-124-1 | FR-124 | I | `tests/integration/document/lifecycle.test.ts` | AC-124-1 |
| GWT-124-2 | FR-124 | I | `tests/integration/document/lifecycle.test.ts` | (EC-DOC-06) |
| GWT-125-1 | FR-125 | U+I | `tests/unit/document/repository-surface.test.ts` + `tests/integration/document/lifecycle.test.ts` | AC-125-1 |
| GWT-126-1 | FR-126 | I | `tests/integration/document/lifecycle.test.ts` | AC-126-1 |
| GWT-127-1 | FR-127 | I | `tests/integration/document/lifecycle.test.ts` | AC-127-1 |
| GWT-128-1 | FR-128 | I+E | `tests/integration/document/lifecycle.test.ts` + `tests/e2e/document-board.spec.ts` | AC-128-1 |
| GWT-128-2 | FR-128 | I | `tests/integration/document/lifecycle.test.ts` | AC-402-1 (EC-CR-01) |
| GWT-130-1 | FR-130 | I | `tests/integration/document/approval.test.ts` | AC-130-1 |
| GWT-130-2 | FR-130 | I | `tests/integration/document/approval.test.ts` | (TD-11) |
| GWT-131-1 | FR-131 | I | `tests/integration/document/approval.test.ts` | AC-131-1 |
| GWT-132-1 | FR-132 | I | `tests/integration/document/approval.test.ts` | AC-132-1 |
| GWT-140-1 | FR-140 | I | `tests/integration/document/stale-propagation.test.ts` | AC-140-1 (EC-DOC-01) |
| GWT-141-1 | FR-141 | E | `tests/e2e/document-board.spec.ts` | AC-141-1 |
| GWT-142-1 | FR-142 | I | `tests/integration/document/stale-propagation.test.ts` | AC-142-1 |
| GWT-142-2 | FR-142 | I | `tests/integration/document/stale-propagation.test.ts` | (TD-07) |
| GWT-143-1 | FR-143 | I | `tests/integration/document/stale-propagation.test.ts` | AC-143-1 |
| GWT-150-1 | FR-150 | E | `tests/e2e/document-board.spec.ts` | AC-150-1 |
| GWT-151-1 | FR-151 | I | `tests/integration/document/writing-gate.test.ts` | AC-151-1 |
| GWT-152-1 | FR-152 | E | `tests/e2e/document-board.spec.ts` | AC-152-1 |
| GWT-160-1 | FR-160 | I | `tests/integration/document/glossary.test.ts` | AC-160-1 |
| GWT-161-1 | FR-161 | I | `tests/integration/document/glossary.test.ts` | AC-161-1 |
| GWT-201-1 | FR-201 | E | `tests/e2e/episode-editor.spec.ts` | AC-201-1 |
| GWT-202-1 | FR-202 | I | `tests/integration/episode/list-order.test.ts` | AC-202-1 |
| GWT-203-1 | FR-203 | I | `tests/integration/episode/list-order.test.ts` | AC-203-1 |
| GWT-204-1 | FR-204 | E | `tests/e2e/episode-editor.spec.ts` | AC-204-1 |
| GWT-210-1 | FR-210 | I | `tests/integration/episode/beats.test.ts` | AC-210-1 |
| GWT-211-1 | FR-211 | I | `tests/integration/episode/beats.test.ts` | AC-211-1 |
| GWT-212-1 | FR-212 | I | `tests/integration/episode/beats.test.ts` | AC-212-1 |
| GWT-213-1 | FR-213 | I | `tests/integration/episode/beats.test.ts` | AC-213-1 |
| GWT-213-2 | FR-213 | I | `tests/integration/episode/beats.test.ts` | (FR 표) |
| GWT-220-1 | FR-220 | I | `tests/integration/episode/generation.test.ts` | AC-220-1 |
| GWT-221-1 | FR-221 | I | `tests/integration/episode/generation.test.ts` | AC-221-1 |
| GWT-222-1 | FR-222 | I | `tests/integration/episode/generation.test.ts` | AC-222-1 |
| GWT-223-1 | FR-223 | I | `tests/integration/episode/generation.test.ts` | AC-223-1 |
| GWT-230-1 | FR-230 | I | `tests/integration/episode/auto-check.test.ts` | AC-230-1 |
| GWT-230-2 | FR-230 | I | `tests/integration/episode/auto-check.test.ts` | (EC-EP-03) |
| GWT-231-1 | FR-231 | U | `tests/unit/episode/char-count.test.ts` | AC-231-1 |
| GWT-232-1 | FR-232 | I | `tests/integration/episode/auto-check.test.ts` | AC-232-1 |
| GWT-232-2 | FR-232 | I | `tests/integration/episode/auto-check.test.ts` | (EC-EP-01) |
| GWT-233-1 | FR-233 | I | `tests/integration/episode/auto-check.test.ts` | AC-233-1 |
| GWT-234-1 | FR-234 | I+E | `tests/integration/episode/auto-check.test.ts` + `tests/e2e/episode-editor.spec.ts` | AC-234-1 |
| GWT-235-1 | FR-235 | I | `tests/integration/episode/auto-check.test.ts` | AC-235-1 |
| GWT-240-1 | FR-240 | I | `tests/integration/episode/editing.test.ts` | AC-240-1 |
| GWT-241-1 | FR-241 | I | `tests/integration/episode/editing.test.ts` | AC-241-1 |
| GWT-242-1 | FR-242 | I | `tests/integration/episode/editing.test.ts` | AC-242-1 |
| GWT-243-1 | FR-243 | I | `tests/integration/episode/editing.test.ts` | AC-243-1 |
| GWT-244-1 | FR-244 | I | `tests/integration/episode/editing.test.ts` | AC-244-1 |
| GWT-245-1 | FR-245 | I | `tests/integration/episode/editing.test.ts` | AC-245-1 |
| GWT-250-1 | FR-250 | I | `tests/integration/episode/lock-summary.test.ts` | AC-250-1 |
| GWT-250-2 | FR-250 | I+E | `tests/integration/episode/lock-summary.test.ts` + `tests/e2e/episode-editor.spec.ts` | (EC-EP-06) |
| GWT-251-1 | FR-251 | I | `tests/integration/episode/lock-summary.test.ts` | AC-251-1 |
| GWT-252-1 | FR-252 | I | `tests/integration/episode/lock-summary.test.ts` | AC-252-1 |
| GWT-253-1 | FR-253 | I | `tests/integration/episode/lock-summary.test.ts` | AC-253-1 |
| GWT-254-1 | FR-254 | I | `tests/integration/episode/lock-summary.test.ts` | AC-254-1 |
| GWT-260-1 | FR-260 | E | `tests/e2e/story-state.spec.ts` | AC-260-1 |
| GWT-261-1 | FR-261 | I+E | `tests/integration/story-state/viewer.test.ts` + `tests/e2e/story-state.spec.ts` | AC-261-1 |
| GWT-262-1 | FR-262 | I | `tests/integration/story-state/viewer.test.ts` | AC-262-1 |
| GWT-270-1 | FR-270 | I+E | `tests/integration/episode/reset-discard.test.ts` + `tests/e2e/episode-editor.spec.ts` | AC-270-1 |
| GWT-271-1 | FR-271 | I | `tests/integration/episode/reset-discard.test.ts` | AC-271-1 |
| GWT-301-1 | FR-301 | I | `tests/integration/plan-revision/request.test.ts` | AC-301-1 |
| GWT-302-1 | FR-302 | I | `tests/integration/plan-revision/request.test.ts` | AC-302-1 |
| GWT-303-1 | FR-303 | I | `tests/integration/plan-revision/request.test.ts` | AC-303-1 |
| GWT-304-1 | FR-304 | I | `tests/integration/plan-revision/request.test.ts` | AC-304-1 |
| GWT-310-1 | FR-310 | I | `tests/integration/plan-revision/proposal.test.ts` | AC-310-1 |
| GWT-311-1 | FR-311 | I | `tests/integration/plan-revision/proposal.test.ts` | AC-311-1 |
| GWT-320-1 | FR-320 | I | `tests/integration/plan-revision/proposal.test.ts` | AC-320-1 |
| GWT-320-2 | FR-320 | I | `tests/integration/plan-revision/proposal.test.ts` | (EC-PR-15) |
| GWT-321-1 | FR-321 | I | `tests/integration/plan-revision/proposal.test.ts` | AC-321-1 |
| GWT-322-1 | FR-322 | I | `tests/integration/plan-revision/proposal.test.ts` | AC-322-1 |
| GWT-322-2 | FR-322 | I | `tests/integration/plan-revision/proposal.test.ts` | (EC-PR-01) |
| GWT-330-1 | FR-330 | I | `tests/integration/plan-revision/approval.test.ts` | AC-330-1 |
| GWT-331-1 | FR-331 | I | `tests/integration/plan-revision/approval.test.ts` | AC-331-1 |
| GWT-332-1 | FR-332 | I | `tests/integration/plan-revision/approval.test.ts` | AC-332-1 |
| GWT-340-1 | FR-340 | I | `tests/integration/plan-revision/rebuild.test.ts` | AC-340-1 |
| GWT-341-1 | FR-341 | I | `tests/integration/plan-revision/rebuild.test.ts` | AC-341-1 |
| GWT-342-1 | FR-342 | I | `tests/integration/plan-revision/rebuild.test.ts` | AC-342-1 |
| GWT-343-1 | FR-343 | I | `tests/integration/plan-revision/rebuild.test.ts` | AC-343-1 |
| GWT-350-1 | FR-350 | U+I | `tests/unit/plan-revision/repository-surface.test.ts` + `tests/integration/db/triggers.test.ts` | AC-350-1 |
| GWT-351-1 | FR-351 | I | `tests/integration/plan-revision/history.test.ts` | AC-351-1 |
| GWT-352-1 | FR-352 | E | `tests/e2e/plan-revision.spec.ts` | AC-352-1 |
| GWT-360-1 | FR-360 | I | `tests/integration/plan-revision/revert.test.ts` | AC-360-1 |
| GWT-360-2 | FR-360 | I | `tests/integration/plan-revision/revert.test.ts` | AC-360-2 (EC-PR-09) |
| GWT-361-1 | FR-361 | I | `tests/integration/plan-revision/revert.test.ts` | AC-361-1 |
| GWT-362-1 | FR-362 | I+E | `tests/integration/plan-revision/revert.test.ts` + `tests/e2e/plan-revision.spec.ts` | AC-362-1 |
| GWT-370-1 | FR-370 | I | `tests/integration/plan-revision/versions-diff.test.ts` | AC-370-1 |
| GWT-371-1 | FR-371 | I | `tests/integration/plan-revision/versions-diff.test.ts` | AC-371-1 |
| GWT-372-1 | FR-372 | U | `tests/unit/lib/diff.test.ts` | AC-372-1 |
| GWT-373-1 | FR-373 | E | `tests/e2e/plan-revision.spec.ts` | AC-373-1 |
| GWT-401-1 | FR-401 | I | `tests/integration/document/lifecycle.test.ts` | AC-401-1 |
| GWT-402-1 | FR-402 | I | `tests/integration/document/lifecycle.test.ts` | AC-402-1 |
| GWT-402-2 | FR-402 | I | `tests/integration/copyright/check-job.test.ts` | AC-402-3 |
| GWT-402-3 | FR-402 | I | `tests/integration/document/lifecycle.test.ts` | (EC-CR-02, R-EX-CR) |
| GWT-403-1 | FR-403 | I | `tests/integration/copyright/check-job.test.ts` | AC-403-1 |
| GWT-410-1 | FR-410 | I | `tests/integration/copyright/input-filter.test.ts` | AC-410-1 |
| GWT-411-1 | FR-411 | I | `tests/integration/copyright/input-filter.test.ts` | AC-411-1 |
| GWT-411-2 | FR-411 | I | `tests/integration/copyright/input-filter.test.ts` | AC-411-3 |
| GWT-412-1 | FR-412 | E | `tests/e2e/wizard.spec.ts` | AC-412-1 |
| GWT-413-1 | FR-413 | I | `tests/integration/llm/system-block.test.ts` | AC-413-1 |
| GWT-420-1 | FR-420 | I | `tests/integration/copyright/proper-noun.test.ts` | AC-420-1 |
| GWT-421-1 | FR-421 | U | `tests/unit/copyright/proper-noun-rules.test.ts` | AC-421-1 |
| GWT-421-2 | FR-421 | I | `tests/integration/copyright/proper-noun.test.ts` | AC-421-4 |
| GWT-421-3 | FR-421 | U | `tests/unit/copyright/proper-noun-rules.test.ts` | AC-421-3 |
| GWT-430-1 | FR-430 | U | `tests/unit/copyright/plot-rules.test.ts` | AC-430-1 |
| GWT-440-1 | FR-440 | U | `tests/unit/copyright/text-similarity.test.ts` | AC-440-1 |
| GWT-441-1 | FR-441 | U | `tests/unit/copyright/text-similarity.test.ts` | AC-441-1, AC-441-2 |
| GWT-442-1 | FR-442 | I | `tests/integration/copyright/settings.test.ts` | AC-442-1 |
| GWT-450-1 | FR-450 | U | `tests/unit/copyright/quotation-rules.test.ts` | AC-450-1 |
| GWT-451-1 | FR-451 | U | `tests/unit/copyright/trademark-person-rules.test.ts` | AC-451-1 |
| GWT-460-1 | FR-460 | U | `tests/unit/copyright/aggregate-verdict.test.ts` | AC-460-2 |
| GWT-460-2 | FR-460 | U | `tests/unit/copyright/aggregate-verdict.test.ts` | (R-EX-CR-3) |
| GWT-461-1 | FR-461 | I | `tests/integration/copyright/gate.test.ts` | AC-461-1 |
| GWT-461-2 | FR-461 | I | `tests/integration/copyright/gate.test.ts` | AC-461-2 |
| GWT-462-1 | FR-462 | I | `tests/integration/copyright/gate.test.ts` | AC-462-2 |
| GWT-462-2 | FR-462 | I | `tests/integration/copyright/gate.test.ts`(회차 `blocked`가 생기는 T-405에서 추가) | AC-462-3 |
| GWT-462-3 | FR-462 | I | `tests/integration/copyright/gate.test.ts` | AC-462-5 |
| GWT-470-1 | FR-470 | I | `tests/integration/copyright/report-evidence.test.ts` | AC-470-1, AC-470-2 |
| GWT-471-1 | FR-471 | I | `tests/integration/copyright/report-evidence.test.ts` | AC-471-1 |
| GWT-471-2 | FR-471 | I | `tests/integration/copyright/report-evidence.test.ts` | AC-471-2 |
| GWT-472-1 | FR-472 | E | `tests/e2e/copyright-panel.spec.ts` | AC-472-1 |
| GWT-480-1 | FR-480 | I | `tests/integration/copyright/review-log.test.ts` | AC-480-1 |
| GWT-481-1 | FR-481 | I | `tests/integration/copyright/review-log.test.ts` | AC-481-1 |
| GWT-490-1 | FR-490 | I | `tests/integration/copyright/provenance.test.ts` | AC-490-1 |
| GWT-491-1 | FR-491 | E | `tests/e2e/notices.spec.ts` | AC-491-1, AC-491-2 |
| GWT-492-1 | FR-492 | I | `tests/integration/document/lifecycle.test.ts`(J5 작업 핸들러 경유, D-743) | AC-492-1 |

### 10.2 엣지 교차 GWT(13 4.5) → 테스트
| GWT ID | 수준 | 테스트 파일 |
|---|---|---|
| GWT-EC-SYS-01 | I | `tests/integration/jobs/retry.test.ts` |
| GWT-EC-SYS-02 | I | `tests/integration/jobs/retry.test.ts` |
| GWT-EC-SYS-06 | I(카오스) | `tests/integration/chaos/worker-kill.test.ts` |
| GWT-EC-SYS-07 | I+E | `tests/integration/chaos/worker-missing.test.ts` + `tests/e2e/system-banners.spec.ts` |
| GWT-EC-SYS-08 | I(카오스) | `tests/integration/chaos/redis-flush.test.ts` |
| GWT-EC-SYS-10 | E | `tests/e2e/sse-resilience.spec.ts` |
| GWT-EC-SYS-11 | E | `tests/e2e/sse-resilience.spec.ts` |
| GWT-EC-SYS-14 | I | `tests/integration/api/idempotency.test.ts` |

### 10.3 엣지 케이스(13 2장, 80개) → 테스트
- 합계: U+I 4 · I 68(카오스 2 포함) · I+E 2 · E 3 · **M 1**(EC-SYS-13). 수동 대체 1개로 DoD-03 상한(5개) 안이다.
- "재현 방법"은 fake 스크립트·시드·주입 지점(2.4)으로 Given을 만드는 방법이다. 기대 결과는 13 2장 각 행의 "기대 동작"을 그대로 단언한다.

| EC ID | 수준 | 테스트 파일 | 재현 방법 |
|---|---|---|---|
| EC-DOC-01 | I | `tests/integration/document/stale-propagation.test.ts` | 시드 `allApproved + locked(1..11) + ep12 in_review` → D-04 ② 편집 → 제출 → fake `pass` → 승인. 같은 트랜잭션의 TD-13·TE-18 결과를 한 번에 조회 |
| EC-DOC-02 | I | `tests/integration/document/stale-propagation.test.ts` | EC-DOC-01 직후 ⑤ D-09 → `details.documents` 검사 |
| EC-DOC-03 | I | `tests/integration/document/stale-propagation.test.ts` | ② 편집 → D-07 승인본 되돌리기 → 승인. `staleCount = 0`, TE-18 이벤트 0건 |
| EC-DOC-04 | U+I | `tests/unit/document/dependencies.test.ts` + `tests/integration/document/stale-propagation.test.ts` | 단위: 위상 정렬 ①②③④⑤⑥, 순환 그래프 주입 시 예외. 통합: ③ 승인 후 ①② 상태 불변 |
| EC-DOC-05 | I | `tests/integration/copyright/gate.test.ts` | `block` 보고서 해시와 같은 내용 D-07 → D-08 422, fake J1이 같은 해시 출력 → TD-03 |
| EC-DOC-06 | I | `tests/integration/document/concurrency.test.ts` | fake LLM `delayMs` 로 J1 `running` 유지 중 D-04 |
| EC-DOC-07 | I | `tests/integration/document/concurrency.test.ts` | 같은 `baseVersionId`로 D-04 두 번 → 두 번째 409 `VERSION_CONFLICT` |
| EC-DOC-08 | I | `tests/integration/document/lifecycle.test.ts` | ④ J1 지연 중 ③ 새 내용 승인 → 결과 TD-03(`basis_outdated`) |
| EC-DOC-09 | I | `tests/integration/jobs/output-validation.test.ts` | fake 응답 `text = "   "` 3회 |
| EC-DOC-10 | I | `tests/integration/jobs/output-validation.test.ts` | fake `stopReason = max_tokens` / H2 누락 / 스키마 위반 각 3회 |
| EC-DOC-11 | I | `tests/integration/jobs/output-validation.test.ts` | fake `stopReason = refusal`(기본·대체 모델 모두) |
| EC-DOC-12 | I | `tests/integration/jobs/context.test.ts` | fake `countTokens` = 400,001 |
| EC-DOC-13 | I | `tests/integration/document/lifecycle.test.ts` | 정규화 후 같은 해시로 D-04 |
| EC-DOC-14 | I | `tests/integration/document/lifecycle.test.ts` | 200,001자 본문 D-04 → 400, 200,000자는 200 |
| EC-EP-01 | I | `tests/integration/episode/generation.test.ts` | fake J3 응답 3,900 → 4,300 → 4,420자 순서 스크립트 |
| EC-EP-02 | I | `tests/integration/episode/generation.test.ts` | 기본 생성 성공 후 `length_adjustment` 호출만 529×4 |
| EC-EP-03 | I | `tests/integration/episode/auto-check.test.ts` | J6 fake 실패, J5 `pass` → `editing`, E-16 409 |
| EC-EP-04 | I | `tests/integration/episode/auto-check.test.ts` | 지적 high 2·medium 1 + `pass` → E-16 200(사유 불필요) |
| EC-EP-05 | I | `tests/integration/episode/reset-discard.test.ts` | ③ 새 내용 승인 → 1~12화 `locked` 행·버전 해시 불변, 13화 TE-18 |
| EC-EP-06 | I+E | `tests/integration/episode/lock-summary.test.ts` + `tests/e2e/episode-editor.spec.ts` | T=100 시드, 100화 E-16 |
| EC-EP-07 | I | `tests/integration/episode/lock-summary.test.ts` | T=1 프로젝트 생성 → 1화 확정 |
| EC-EP-08 | I | `tests/integration/episode/lock-summary.test.ts` | J8 fake 실패 → 13화 E-03 422 `STORY_STATE_NOT_READY` → E-17 재실행 |
| EC-EP-09 | I | `tests/integration/episode/editing.test.ts` | 구간 4개 v2 → 비트 5개로 변경 후 E-12 v2 |
| EC-EP-10 | I | `tests/integration/copyright/gate.test.ts`(T-405에서 추가) | 비트 재생성 fake 출력 = 과거 `block` 본문 |
| EC-EP-11 | I | `tests/integration/episode/list-order.test.ts` | 11화 `in_review` 상태에서 12화 E-03 |
| EC-EP-12 | I | `tests/integration/episode/generation.test.ts` | 13화 J3 지연 중 ② D-04 → 결과 저장 시 상태 처리 확인 |
| EC-EP-13 | I | `tests/integration/episode/lock-summary.test.ts` | `locked` 12화에 쓰기 엔드포인트 5종 |
| EC-EP-14 | U+I | `tests/unit/llm/episode-context.test.ts` + `tests/integration/jobs/context.test.ts` | 단위: 6단계 축소 순서. 통합: fake `countTokens` 160,001 고정 |
| EC-EP-15 | I | `tests/integration/episode/generation.test.ts` | fake 본문 마커 수 = 비트 수 − 1 (3회) |
| EC-EP-16 | I | `tests/integration/episode/beats.test.ts` | ⑤ 시드에서 37화 항목 제거 후 37화 E-03 |
| EC-PR-01 | I | `tests/integration/plan-revision/proposal.test.ts` | T=100, L=40, N=40 요청 → 옵션 1개 |
| EC-PR-02 | I | `tests/integration/plan-revision/request.test.ts` | L=40, N=39 R-02 |
| EC-PR-03 | I | `tests/integration/plan-revision/request.test.ts` | N=T R-02 |
| EC-PR-04 | I | `tests/integration/plan-revision/approval.test.ts` | 41화 J3 지연 중 R-02 → 202, 승인 409 `EPISODE_JOB_RUNNING` |
| EC-PR-05 | I | `tests/integration/plan-revision/approval.test.ts` | ④ J1 `running` 중 조정 승인 → 409 `JOB_ALREADY_RUNNING` |
| EC-PR-06 | I | `tests/integration/plan-revision/approval.test.ts` | 요청 후 ⑤ 재승인 → 승인 422 `PLAN_REVISION_OUTDATED` |
| EC-PR-07 | I | `tests/integration/plan-revision/request.test.ts` | `proposed` A 존재 시 B 요청 409 |
| EC-PR-08 | I | `tests/integration/plan-revision/approval.test.ts` | 요청 후 41~43화 확정 → 승인 시 `lockedCountAtApproval = 43` |
| EC-PR-09 | I | `tests/integration/plan-revision/revert.test.ts` | R1·R2 연속 승인 후 R1 되돌리기 409 `PLAN_REVISION_NOT_LATEST` |
| EC-PR-10 | I | `tests/integration/plan-revision/revert.test.ts` | R 승인 직후 R-07 |
| EC-PR-11 | I | `tests/integration/plan-revision/revert.test.ts` | 105화 확정 후 R(100→120) 되돌리기 422 |
| EC-PR-12 | I | `tests/integration/plan-revision/proposal.test.ts` | J4 fake 529×4 / J-03 취소 각각 |
| EC-PR-13 | I | `tests/integration/plan-revision/rebuild.test.ts` | fake ④ 재구성 출력이 확정 아크 문장 변경(3회) |
| EC-PR-14 | I | `tests/integration/project/projects.test.ts` | ④ 버전 1개 시드 후 P-04 `totalEpisodes` |
| EC-PR-15 | I | `tests/integration/plan-revision/approval.test.ts` | 옵션 2개 + `selectedOptionId` 없음 |
| EC-CR-01 | I | `tests/integration/copyright/failure.test.ts` | fake 웹 검색 503×3 |
| EC-CR-02 | I | `tests/integration/copyright/failure.test.ts` | fake 웹 검색 `delayMs = 61000`(가짜 시계) |
| EC-CR-03 | U+I | `tests/unit/copyright/proper-noun-rules.test.ts` + `tests/integration/copyright/proper-noun.test.ts` | fake 검색 정상 0건 → R-PN-1 `pass` |
| EC-CR-04 | I | `tests/integration/copyright/failure.test.ts` | `plot_similarity` fake 529×4 |
| EC-CR-05 | I | `tests/integration/copyright/failure.test.ts` | `quotation`/`trademark_person` 스키마 위반 3회 |
| EC-CR-06 | I | `tests/integration/copyright/failure.test.ts` | 심사 fake `refusal`(대체 모델 포함) |
| EC-CR-07 | I | `tests/integration/copyright/proper-noun.test.ts` | 신규 후보 75개 fake 추출 |
| EC-CR-08 | U+I | `tests/unit/copyright/proper-noun-rules.test.ts` + `tests/integration/copyright/proper-noun.test.ts` | LLM 출처 URL ∉ 검색 결과 |
| EC-CR-09 | I | `tests/integration/copyright/gate.test.ts` | `warn` 최신 보고서 + D-10·E-16 `reason` 없음/9자 |
| EC-CR-10 | I | `tests/integration/copyright/gate.test.ts` | `blocked` ② 편집 → 재검사 fake `pass` → 승인 |
| EC-CR-11 | I | `tests/integration/copyright/gate.test.ts` | `blocked` 13화 E-11 → E-13 |
| EC-CR-12 | I | `tests/integration/copyright/gate.test.ts` | `blocked` 문서 같은 내용 D-04 |
| EC-CR-13 | I | `tests/integration/copyright/gate.test.ts` | 기준 50→200 변경 후 같은 내용 재검사 |
| EC-CR-14 | I | `tests/integration/copyright/gate.test.ts` | `blocked`에서 D-10·E-16 |
| EC-CR-15 | I | `tests/integration/copyright/check-job.test.ts` | J5 지연 중 D-04 / E-11 |
| EC-CR-16 | I | `tests/integration/copyright/check-job.test.ts` | J5 `queued` 상태에서 C-05로 기준 변경 → 보고서 `settingsSnapshot`은 등록 시점 값 |
| EC-CR-17 | I | `tests/integration/episode/auto-check.test.ts` | J5 `pass`, J6 실패 |
| EC-CR-18 | I | `tests/integration/db/triggers.test.ts` | `nowrite_app` 계정으로 UPDATE/DELETE 직접 실행 |
| EC-CR-19 | I | `tests/integration/copyright/text-similarity.test.ts` | 같은 소유자 `text_index` `queued` 상태에서 J5 실행 |
| EC-SYS-01 | I | `tests/integration/jobs/retry.test.ts` | fake 429(`retry-after: 20`)×2 → 성공, 가짜 시계 |
| EC-SYS-02 | I | `tests/integration/jobs/retry.test.ts` | fake 429·529×4, 가짜 시계로 대기 2→8→30초 확인 |
| EC-SYS-03 | I | `tests/integration/jobs/retry.test.ts` | fake 401·400 → 재시도 0회 |
| EC-SYS-04 | I | `tests/integration/jobs/retry.test.ts` | fake 스트림 `stallMs = 60001`(가짜 시계) |
| EC-SYS-05 | I | `tests/integration/jobs/retry.test.ts` | 대기 합계 > J3 마감 1,200초 |
| EC-SYS-06 | I(카오스) | `tests/integration/chaos/worker-kill.test.ts` | 워커 자식 프로세스 SIGKILL → 재기동 |
| EC-SYS-07 | I+E | `tests/integration/chaos/worker-missing.test.ts` + `tests/e2e/system-banners.spec.ts` | 워커 미기동, 하트비트 TTL 만료 |
| EC-SYS-08 | I(카오스) | `tests/integration/chaos/redis-flush.test.ts` | Redis `FLUSHALL` |
| EC-SYS-09 | I | `tests/integration/jobs/enqueue-failure.test.ts` | `QueuePort.add` 실패 주입(테스트 더블) |
| EC-SYS-10 | E | `tests/e2e/sse-resilience.spec.ts` | Playwright `page.route("/api/**/events")` 10초 차단 |
| EC-SYS-11 | E | `tests/e2e/sse-resilience.spec.ts` | SSE 연속 실패 → 폴링·401 이동 |
| EC-SYS-12 | I | `tests/integration/api/sse.test.ts` | `createSseHandler({ maxConnectionMs: 1000 })` 주입 |
| EC-SYS-13 | M | 수동 시험(출시 전) | 기준 호스트에서 `docker compose stop postgres` 후 API·health·워커 관찰, 재기동 후 정리 확인 |
| EC-SYS-14 | I | `tests/integration/api/idempotency.test.ts` | 같은 `Idempotency-Key`로 E-09 50ms 간격 2회 |
| EC-SYS-15 | E | `tests/e2e/session.spec.ts` | 에디터 입력 중 DB에서 세션 삭제 → 저장 401 → 재로그인 복원 |
| EC-SYS-16 | I | `tests/integration/project/projects.test.ts` | 보관 프로젝트에서 D-03 |

### 10.4 R-EX-CR(외부 의존 실패 시 저작권 판정) → 테스트(DoD-07)
| 규칙 | 테스트 | 공통 단언 |
|---|---|---|
| R-EX-CR-1 | I `copyright/failure.test.ts`: 적용 항목 6종 × 실패 원인 8종(재시도 소진·비재시도·호출 타임아웃·작업 마감·거절·스키마 위반 3회·취소·워커 종료) 매트릭스 중 항목별 대표 3원인 + 원인별 대표 1항목(총 ≥ 26케이스). 워커 종료는 `chaos/worker-kill` | `copyright_reports` 증가 0, finding 0 |
| R-EX-CR-2 | U 4.5 `deriveVerdict(undefined)` + I 실패 후 D-10/E-16 → 422 `COPYRIGHT_REPORT_MISSING` | 파생 판정 `not_checked` |
| R-EX-CR-3 | U `aggregate-verdict.test.ts` 6케이스(GWT-460-2) | 예외 `CHECK_INCOMPLETE` |
| R-EX-CR-4 | I 문서 실패 → `check_entry`(`draft`/`stale` 각각), 회차 실패 → `editing` | 상태 ≠ `in_review` |
| R-EX-CR-5 | U·I CF-PN-08 | 항목 ≥ `warn` |
| R-EX-CR-6 | U·I CF-PN-06 | 최대 `warn` |
| R-EX-CR-7 | I CF-IF-04·05 | `l2_failed` 기록 / 보고서 0 |
| R-EX-CR-8 | U·I CF-PN-07 vs CF-PN-09(같은 후보로 정상 0건과 실패를 나란히) | 0건 → `pass`, 실패 → 작업 실패 |
| R-EX-CR-9 | I `jobs.error = { code, item, cause }` 5종 cause 각각 + E `copyright-panel.spec.ts` "미검사" 배지·문구(초록 표시 0) | 화면 문구 13 1.3 그대로 |

### 10.5 완료 정의(DoD) → 검증
| DoD | 검증 수단 | 이 문서 위치 |
|---|---|---|
| DoD-01 | `reports/traceability` FR별 테스트 존재(FR 122개) | 9.1 |
| DoD-02 | CI 최종 실행 실패 0·건너뜀 0·flaky 0 | 9.3, 9.5 |
| DoD-03 | 10.3 표 + 수동 시험 기록 1건 | 10.3, 11.1 |
| DoD-04 | `main-flow.spec.ts` + `test:llm-smoke` | 7.2, 3.6 |
| DoD-05 | 전이·에러 코드 커버리지 리포트 | 9.2 |
| DoD-06 | KPI-5 SQL 테스트 + `approvals_gate_check` 트리거 테스트 | 5.5 |
| DoD-07 | 10.4 표 | 10.4 |
| DoD-08 | append-only 11개 테이블·해시 체인 1,000건 | 5.5 |
| DoD-09 | `notices.spec.ts` 스냅샷 4곳 | 7.3 |
| DoD-10 | 5.6(CI) + 11.2(출시 전 N) | 5.6, 11.2 |
| DoD-11 | U 에러 코드 스냅샷 + I 계약 테스트 `message` 비어 있지 않음 | 4.7, 5.1 |
| DoD-12 | U 메시지 카탈로그 검사 | 4.7 |
| DoD-13 | `a11y.spec.ts` + 시나리오별 axe | 7.1, 7.3 |
| DoD-14 | CI 3·4·5단계 | 9.3 |
| DoD-15 | E 로그 센티널(NFR-602) | 5.6 |
| DoD-16 | 백업 복원 훈련 기록(M) | 11.1 |
| DoD-17 | 웹훅 실제 전송 수동 시험(M), I는 fake 수신기로 사전 확인 | 5.6, 11.1 |
| DoD-18 | 운영 문서 검토(M) | 11.1 |

### 10.6 의존 문서 인계 항목 → 위치
| 인계 출처 | 인계 내용 | 이 문서 위치 |
|---|---|---|
| 02 9.3 | 전이 표 행마다 단위 테스트, 행 ID를 이름에 | 4.1, 9.2 |
| 03~06 머리말 | AC 전체를 테스트로 연결 | 9.1-① |
| 05 15장 | 12.2 전이 매핑 추적, KPI-6 측정 쿼리 | 4.1(TP), 5.5 |
| 07 14.2 | 9장 트리거·5장 부분 유일 인덱스·CHECK 위반, KPI-5·6 쿼리 | 5.5 |
| 08 6.1, 8.4 | `codes.ts` 스냅샷, 행 × 가드 실패 HTTP 테스트, 이벤트 스키마 파싱, 7장 FR 매핑 확인 | 4.7, 5.1, 5.4, 9.1 |
| 09 16장 | 금지 조합 C1~C12, 합류 경합, stall 1회 저장, 7.4 축소 단계, 9.3 무효화 조건 fake 테스트 | 5.3, 5.2, 4.6, 6장 |
| 10 16장 | 10.3 CI 검사 5종, 스키마별 픽스처(정상 1 + 위반 1 이상), 심각도 표·병합 규칙·아크 계산, 마커 위조 | 3.3, 3.2, 4.7 |
| 11 7.1·12.1 | 비활성 이유 표를 픽스처로, 접근성 확인 방법 | 4.1(가드 순서), 7.3 `a11y.spec.ts` |
| 12-nfr 11장 | "CI" NFR 테스트, "출시 전" NFR 측정 스크립트·합격표 | 5.6, 11.2 |
| 13 7장 | GWT·AC 추적 표, EC 80개 수준 지정(수동 ≤ 5), `aggregateVerdict` 누락 예외, DoD-12 메시지 검사, `dependencies.ts` 위상 정렬 시작 검사 | 10.1~10.3, 4.5, 4.7, 4.2 |

---

## 11. 출시 전 수동 시험·NFR 측정

### 11.1 수동 시험(`docs/manual-tests.md`, 결과를 출시 체크리스트에 첨부)
| ID | 항목 | 절차 요약 | 합격 기준 |
|---|---|---|---|
| MT-01 | EC-SYS-13 DB 연결 불가 | 기준 호스트에서 J3 실행 중 `docker compose stop postgres` → API 호출·`/api/health`·워커 로그 관찰 → `start postgres` | API 500 `INTERNAL_ERROR`, health 503(`details.db = false`), 재기동 후 작업이 stall·타임아웃 경로로 종료, 중복 버전 0 |
| MT-02 | 스크린리더 점검(NVDA 1회) | 11 12.1 "실시간 알림" | 토스트·단계 변화 낭독, 차단 배너 `alert` 낭독 |
| MT-03 | 웹훅 실제 전송(DoD-17) | 워커 중지 45초, 작업 타임아웃 유도 | Slack/Discord 채널 수신 2건 |
| MT-04 | 백업 복원 훈련(DoD-16) | D-169 절차 | 복원 DB 무결성 검증 일치, 보고서 수 일치 |
| MT-05 | 운영 문서 검토(DoD-18) | `docs/` 4종 따라 하기 | 누락 단계 0 |
- EC 대체는 MT-01 1개뿐이다(DoD-03 상한 5). MT-02~05는 EC가 아니라 DoD·접근성 항목이다.

### 11.2 출시 전 NFR 측정(N)
- 12-nfr 1장에서 검증 시점에 "출시 전"이 있는 항목(NFR-101·102·103·104·109·110·111·112·206·407·505·604·703·803·902·903)을 `scripts/nfr/<NFR-ID>.ts`로 측정하고, 결과를 `reports/nfr/<date>.md` 합격표(ID·목표·측정값·합격/불합격)로 남긴다.
- 데이터 시드는 `pnpm nfr:seed`(12-nfr 0.2 기준 규모). 측정은 기준 호스트에서 fake 공급자로 실행하되, LLM 지연은 fake `delayMs`로 운영 p50 수준(09 1.1 예상 시간)을 흉내 낸다. NFR-407은 3.6 인젝션 회귀(L)로 측정한다.
- 불합격 NFR이 하나라도 있으면 출시하지 않는다(12-nfr 0.3).

---

## 12. 이 문서의 결정(decisions.md)
| 번호 | 내용 |
|---|---|
| D-178 | 테스트 이름에 추적 ID(GWT·EC·AC·전이·에러 코드)를 넣고 `scripts/check-traceability.ts`가 CI에서 누락·수준 불일치·수동 대체 5개 초과를 실패 처리 |
| D-179 | 통합 테스트 격리: fork별 템플릿 복제 DB + 파일 단위 TRUNCATE, Redis 키 접두 `nowrite:test:<workerId>:`, 앱 연결은 `nowrite_app` 계정 |
| D-180 | 시간·큐·SSE·알림은 환경 변수가 아니라 팩토리 인자 주입(`Clock`, `QueuePort`, `createSseHandler`, `AlertSink`)으로 테스트 대체, reconciler SQL은 앱 시각 파라미터 사용 |
| D-181 | `FakeLlmClient`는 스크립트 → 픽스처 세트 → default 순으로 응답을 고르고 없으면 실패. 픽스처 녹화는 `pnpm fixtures:record`(로컬, 사람 검토 후 커밋) |
| D-182 | LLM 평가 세트 4종(EV-CR 80·EV-CS 40·EV-GN 20·EV-SM 20)과 합격 기준, `PROMPT_VERSION` 변경 PR·출시 전·모델 변경 시 실행, CI 제외 |
| D-183 | jsdom 컴포넌트 테스트 프로젝트 없음. 화면은 Playwright E2E, 시드는 팩토리 직접 호출(테스트 전용 HTTP 엔드포인트 금지) |
| D-184 | 커버리지 임계값: 판정·전이 핵심 파일 100/100, 도메인 90/85, 작업·LLM 85/80, API 85/75, 전체 80/70(라인/분기) |
| D-185 | EC 수동 대체는 EC-SYS-13 1개. flaky 정책: 단위·통합 재시도 0, E2E 재시도 1 + flaky 표시, 출시 판정 실행은 flaky 0 |
| D-186 | 종단 E2E는 DoD-04 순서(4화 `warn` 확정 → 조정)로 하고 spec-plan의 "조정 → 재승인 → 4화 생성" 순서는 `plan-revision.spec.ts`에서 별도 실행 |

---

## 13. 자기 검증 결과

| 검증 기준(spec-plan Step 15) | 결과 | 근거 |
|---|---|---|
| Step 14의 수용 기준이 모두 테스트 케이스에 매핑된다(추적 표) | 충족 | 10.1 GWT 145행 + 10.2 엣지 교차 8행 = 13의 GWT 153행 전부, 10.3 EC 80개 전부, 10.4 R-EX-CR 1~9, 10.5 DoD-01~18. FR 문서 AC(03: 101, 04: 107, 05: 68, 06: 95개)는 9.1 규칙 ①로 CI가 전수 연결을 강제 |
| LLM 호출이 필요한 테스트와 필요 없는 테스트가 구분되고, CI에서 실제 API 호출 없이 실행 가능한 구성이 정의되어 있다 | 충족 | 1.3 구분표(LLM 불필요 / 고정 응답 대체 / 실제 모델), 3.1 `FakeLlmClient`·fake 검색·임베딩, 9.3 CI에 API 키 없음 + `assert-fake`·네트워크 차단 훅, L 수준은 별도 설정 파일·명령 |
| 저작권 임계값(20자/50자) 경계값 테스트가 포함되어 있다 | 충족 | 8.1 CF-TX-01~06(19·20·21·49·50·51자), 정규화 경계 CF-TX-10·11, 설정 변경 경계 CF-TX-16·17, 설정 범위 CF-TX-18, 인용 W/B 경계 CF-QT-03 |
| spec-plan "포함할 내용" 전부 | 충족 | 피라미드·도구 1.2 / 단위 대상 4장(상태 머신 4.1, stale 4.2, 글자 수 4.3, 텍스트 유사도 4.4, 판정 집계 4.5, 맥락 토큰 예산 4.6) / 통합 5장(작업 체인 5.2, 실패·재시도 5.3, SSE 5.4, API 가드 5.1) / LLM 전략 3장(목·녹화 3.1·3.2, 스키마 계약 3.3, 평가 세트 3.5) / E2E 7장 / 저작권 픽스처 8장 / 추적 표 10장 / CI·커버리지 9.3·9.4 |
| 의존 문서와 모순 없음 | 충족 | 도구·디렉터리·CI 순서는 01 4장·7.10을 유지하고 단계만 추가. 기대값은 02·06·08·09·13의 상태값·에러 코드·수치(허용 범위 4,500~6,600, W 20·B 50, 사유 10~2,000자, 재시도 2/8/30초, 검색 상한 60·타임아웃 60초, 맥락 160,000·400,000 토큰)를 그대로 사용. 새 상태·전이·에러 코드 없음. 테스트 주입 지점(2.4)은 운영 동작을 바꾸지 않는 구현 요구이며 환경 변수를 추가하지 않음 |
