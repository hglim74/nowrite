# 15. 구현 로드맵·작업 분해

> **목적**: Step 1~15 명세를 실제 개발 순서와 작업 단위(task)로 분해해, `task/{backlog,open,in-progress,close}/` 기반 진행에 바로 넣을 수 있게 한다. 마일스톤 M0~M6, 마일스톤별 작업 목록(작업 ID·제목·관련 FR/NFR·선행 작업·완료 조건·예상 규모), 작업 의존 그래프와 병렬화 구간, 2단계 백로그, 리스크와 완화책, 법률 검토·외부 확인이 필요한 미결 사항을 한곳에 둔다.
>
> **의존 문서**: Step 1~15 전체 — `00-overview`(범위 5.1·가정·제약 C-1·KPI), `01-architecture`(스택·디렉터리 4장·스크립트 4.1·CI 7.10·로컬 환경 8장·환경 변수 9장·커밋/브랜치 7.9), `02-state-machines`(TD/TE/TP 전이·가드), `requirements/03~06`(MVP FR 122개), `design/07-data-model`(테이블·트리거·스키마 파일 12.1), `design/08-api`(엔드포인트 A/P/D/E/R/C/J/S), `design/09-jobs-llm-pipeline`(작업 J1~J12·환경 변수 13장), `design/10-prompts-templates`(프롬프트·장르 템플릿·사전 9장·버전 관리 10장), `design/11-ui-screens`(화면 5장), `12-nfr`(NFR 55개·인계 11장), `13-edge-cases-acceptance`(DoD-01~18), `14-test-plan`(테스트 파일·CI 9.3·수동 시험 11장).
>
> **이 문서가 새로 만드는 동작 규칙은 없다.** 기능·수치·코드값은 모두 의존 문서에서 가져온다. 이 문서가 정하는 것은 작업 순서·작업 경계·완료 판정 방법·작업 파일 형식이다. 의존 문서와 다르면 의존 문서가 우선한다.

---

## 0. 표기 규칙

| 항목 | 형식 | 예 |
|---|---|---|
| 마일스톤 ID | `M0`~`M6` | `M2` |
| 작업 ID | `T-<마일스톤 번호><2자리 일련번호>`. M0은 `T-001`~`T-099`, M1은 `T-101`~, … M6은 `T-601`~ | `T-203` |
| 2단계 백로그 ID | `B-<2자리>` | `B-03` |
| 리스크 ID | `RK-<2자리>` | `RK-02` |
| 미결 사항 ID | 법률 `L-<n>`(06 13장 ID 그대로), 외부 확인 `X-<2자리>` | `L-1`, `X-03` |
| 규모 | **S** = 1작업일, **M** = 3작업일, **L** = 5작업일(1인·집중 작업 기준, 리뷰·CI 대기 포함). 5작업일을 넘는 작업은 만들지 않고 쪼갠다 | `L` |
| 관련 FR/NFR | 03~06의 FR ID, 12-nfr의 NFR ID. 엔드포인트는 08 ID(`P-01`), 작업 종류는 09 ID(`J5`), 전이는 02 ID(`TD-11`) | `FR-130, NFR-504` |
| 완료 조건 | 사람이 아니라 **명령·테스트·SQL 결과로 확인 가능한 조건**만 쓴다. "관련 AC 통과"는 해당 FR의 `AC-*`·`GWT-*`가 이름에 붙은 테스트(14 0장 명명 규칙)가 CI에서 실패 0·건너뜀 0이라는 뜻이다 | `pnpm test:integration` 중 `GWT-130-*` 전부 통과 |

### 0.1 모든 작업에 공통인 완료 조건(DoW, Definition of Work)
각 작업의 "완료 조건" 열에 더해 아래 6개를 **항상** 만족해야 `close/`로 옮긴다.

1. 브랜치 `<type>/<task-id>-<설명>`(01 7.9)에서 작업하고, PR이 CI 전체 단계(14 9.3 중 그 시점에 존재하는 단계)를 통과한 뒤 squash merge되었다.
2. 커밋 본문에 `Refs: <task-id>`가 있다(01 7.9).
3. 새로 쓴 테스트 이름에 추적 ID(GWT·AC·EC·전이·엔드포인트·R-EX-CR)가 붙어 있다(D-178).
4. 명세와 다르게 구현한 부분이 있으면 해당 명세 문서와 `decisions.md`를 같은 PR에서 고쳤다(01 1.2-3과 같은 원칙).
5. 새 환경 변수가 생기면 `src/server/config/env.ts`·`.env.example`·`01-architecture` 9장을 같은 PR에서 고쳤다.
6. 9.4 커버리지 임계값(D-184)을 떨어뜨리지 않았다(M6 T-607 이전에는 경고만, 이후에는 실패).

---

## 1. 마일스톤 요약

| 마일스톤 | 이름 | 목표(끝났을 때 되는 것) | 작업 수 | 규모 합계(작업일) | 종료 조건(DoD 연결) |
|---|---|---|---|---|---|
| **M0** | 저장소·인프라 셋업 | 빈 저장소에서 `pnpm dev`·`pnpm dev:worker`·`/api/health`·CI가 동작하고, 명세 개정 인계가 반영되어 있다 | 11 | 23 | 2.1 셋업 절차 1~12단계가 새 클론에서 그대로 성공 + CI 1~5·7~10단계 통과(DoD-14 기반) |
| **M1** | 데이터 모델·인증 | 07의 25개 테이블·트리거가 마이그레이션되고, 로그인·세션·작업 등록·reconciler·SSE가 동작한다 | 11 | 37 | append-only 11개 테이블 트리거 테스트 통과(DoD-08 앞부분), NFR-401~403·409·501·504 통합 테스트 통과, NFR-303~305 통과 |
| **M2** | 문서 파이프라인 | 프로젝트 생성 → ①~⑥ AI 생성·편집·버전·제출·검사(골격)·승인·stale·집필 게이트가 API·화면으로 동작한다 | 13 | 55 | FR-101~161(36개) AC 전부 통과(검사 항목은 `FakeCopyrightItem` 주입, D-187), `document-board.spec.ts` 통과 |
| **M3** | 저작권 게이트 | 6개 검사 항목·입력 필터·차단 해소가 실제 구현으로 돌아 ①~⑥이 `FakeCopyrightItem` 없이 승인된다 | 10 | 32 | FR-401~492 중 M3 담당 FR AC 전부 + CF-* 픽스처 전부 통과, R-EX-CR-1~9 테스트 통과(DoD-07), EV-CR 합격(D-182) |
| **M4** | 회차 루프 | 비트 → 본문 → 자동 검사 → 사람 검토 → 확정 → 요약·상태 기록 → 다음 회차가 순서대로 동작한다 | 12 | 44 | FR-201~271(34개) AC 전부 통과, `episode-editor.spec.ts`·`story-state.spec.ts` 통과, EV-CS·EV-GN·EV-SM 합격 |
| **M5** | 회차 조정 | 늘리기·줄이기·승인·④⑤ 재구성·되돌리기·버전 비교가 동작한다 | 6 | 26 | FR-301~373(26개) AC 전부 통과, `plan-revision.spec.ts` 통과 |
| **M6** | 검토 기록·마감 | 검토 기록·내보내기·무결성 검증·사용량/운영·NFR 측정·운영 문서가 갖춰져 MVP 출시 판정을 받는다 | 13 | 45(조건부 T-610 3 포함) | **DoD-01~18 전부 충족**(13 5장), `docs/release-checklist.md` 전 항목 증빙 첨부 |
| 합계 | | | **76** | **262** | |

- 마일스톤 순서는 **완료 판정 순서**다. 선행 작업만 끝났으면 다음 마일스톤의 작업도 먼저 시작할 수 있다(예: M6의 T-603·T-604·T-605는 M3·M2 직후 시작 가능, 4장).
- 1인 개발 기준 약 262작업일(월 20작업일 기준 약 13개월), 2인 병렬 시 임계 경로(4.3) 94작업일이 하한이다. 일정 버퍼는 리스크 RK-07(6장)에서 다룬다.

---

## 2. M0 — 저장소·인프라 셋업

### 2.1 빈 저장소에서의 셋업 절차(M0 완료 시 `docs/setup.md`가 되는 런북)
현재 저장소에는 `spec/`, `task/`, `decisions.md`, `spec-plan.md`만 있다(spec-plan "코드베이스 분석 결과"). 아래 순서대로 하면 개발 환경이 선다. 각 단계 오른쪽의 "확인"이 실패하면 다음 단계로 가지 않는다.
클론하는 개발자용 절차와 문제 해결은 `docs/setup.md`(T-011)이며, 이미 저장소에 반영된 2~4단계는 `git clone`·`pnpm install`·정적 검사(`pnpm typecheck && pnpm lint && pnpm format:check`)로 대응한다(D-334).

| 단계 | 명령·작업 | 확인 | 담당 작업 |
|---|---|---|---|
| 1 | Node.js 24 설치(`nvm install 24 && nvm use 24`), `corepack enable && corepack prepare pnpm@10 --activate`, Docker Engine + Compose v2 설치 | `node -v` → `v24.*`, `pnpm -v` → `10.*`, `docker compose version` → `v2.*` | T-001 |
| 2 | Next.js 스캐폴드를 **임시 디렉터리**에 만든 뒤 옮긴다(create-next-app은 `spec/`·`task/`가 있는 디렉터리를 거부할 수 있어서다, D-191): `pnpm create next-app@16 /tmp/nowrite-scaffold --typescript --app --src-dir --tailwind --eslint --import-alias "@/*" --use-pnpm --skip-install` → `rsync -a --exclude .git /tmp/nowrite-scaffold/ ./` | 저장소 루트에 `package.json`, `src/app/page.tsx`, `next.config.ts`가 생기고 `spec/`·`task/`는 그대로 | T-001 |
| 3 | 01 4장 트리의 설정 파일 작성: `.nvmrc`(`24`), `.npmrc`(`save-exact=true`), `package.json`의 `packageManager: "pnpm@10.x.x"`·`engines.node: ">=24"`, `tsconfig.json`(01 7.2), `.prettierrc.json`·`.prettierignore`(`spec/**`), `eslint.config.mjs`(01 7.8), `.gitignore`(01 4장 주석의 항목) | `pnpm install` 성공, `pnpm-lock.yaml` 생성 | T-001 |
| 4 | 01 4.1 스크립트 표 전부를 `package.json`에 등록(아직 대상 파일이 없는 `dev:worker`·`db:*`·`owner:create`·`test:*`는 해당 작업에서 동작하게 됨) | `pnpm typecheck && pnpm lint && pnpm format:check` 종료 코드 0 | T-001 |
| 5 | `docker-compose.yml`·`docker/postgres/init.sql` 작성(2.2의 확장본) | `docker compose up -d` 후 `docker compose ps`에서 `postgres`·`redis` 둘 다 `healthy` | T-002 |
| 6 | `.env.example` 작성(01 9장 + 09 13장 + 12-nfr 11장 추가분 전체), `cp .env.example .env` | `pnpm tsx -e "import('./src/server/config/env.ts')"` 종료 코드 0. `DATABASE_URL`을 지우면 변수 이름을 출력하고 종료 코드 1 | T-003 |
| 7 | `pnpm db:migrate`(초기 마이그레이션: 확장 확인만) | 종료 코드 0, 두 번째 실행도 0(멱등) | T-005 |
| 8 | `pnpm dev` | `curl -s localhost:3000/api/health` → `200`, 본문 `db: true`, `redis: true` | T-004 |
| 9 | `pnpm dev:worker` | 로그에 `worker.started`가 큐 3개(`generation`·`check`·`maintenance`)에 대해 1줄씩, Redis 키 `nowrite:worker:heartbeat` TTL ≤ 45초 | T-006 |
| 10 | `pnpm test && pnpm test:integration`, E2E 선행으로 `pnpm exec playwright install --with-deps chromium`·`pnpm build`(14 7.1) 후 `pnpm test:e2e` | 세 명령 모두 종료 코드 0(각 1개 이상 예제 테스트) | T-007 |
| 11 | GitHub에 `main` 기본 브랜치 + 브랜치 보호(PR 필수, 필수 상태 검사는 CI 집계 잡 `ci`, 14 9.3), `.github/workflows/ci.yml` push | 임의 PR에서 CI 녹색, `pnpm lint` 위반을 넣은 PR은 빨강 | T-008 |
| 12 | (M1 이후) `pnpm owner:create owner` → 비밀번호 12자 이상 입력 → `http://localhost:3000/login` 로그인 | 로그인 후 `/projects`로 이동 | T-106·T-107 |

- API 키 없이 확인할 때는 `.env`에 `LLM_PROVIDER=fake`, `WEB_SEARCH_PROVIDER=fake`, `EMBEDDING_PROVIDER=fake`(01 8.2-9).

### 2.2 로컬 인프라 확장 사항(01 8.1 + 12-nfr D-171·D-174 반영)
01 8.1의 `docker-compose.yml`·`init.sql`에 아래를 더한다(D-189). 이 내용은 T-002가 만들고 T-010이 01 8.1에 반영한다.

```yaml
# docker-compose.yml 의 postgres 서비스에 추가
    command: ["postgres", "-c", "shared_preload_libraries=pg_stat_statements", "-c", "log_statement=ddl"]
```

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

| 환경 변수 | 로컬 기본값 |
|---|---|
| `DATABASE_URL` | `postgres://nowrite_app:nowrite_app@localhost:5432/nowrite` |
| `DATABASE_MIGRATION_URL` | `postgres://nowrite_owner:nowrite_owner@localhost:5432/nowrite` |
| `TEST_DATABASE_URL` | `postgres://nowrite_app:nowrite_app@localhost:5432/nowrite_test` |

- 통합 테스트 `globalSetup`의 템플릿 DB 생성·TRUNCATE(14 2.2-1·3)는 `DATABASE_MIGRATION_URL`의 계정(`nowrite_owner`)으로 같은 서버에 접속해 수행한다. 새 환경 변수는 만들지 않는다(D-189). 템플릿 생성에는 `nowrite_owner`의 `CREATEDB`가 필요하며, 그 전에 만든 볼륨은 `docker compose exec -T postgres psql -U nowrite -c 'ALTER ROLE nowrite_owner CREATEDB'`를 1회 실행한다(D-303).
- 확인: `psql "$DATABASE_URL" -c "CREATE TABLE x(id int)"`가 `permission denied`로 실패해야 한다(앱 계정 DDL 불가).

### 2.3 M0 작업 목록

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-001 | 저장소 초기화·도구 체인(Next.js 16 스캐폴드, TS·ESLint·Prettier·husky·lint-staged, `package.json` 스크립트) | NFR-408 | 없음 | 2.1의 1~4단계 확인 통과. `git commit` 시 lint-staged 실행(위반 파일 커밋 거부). `pnpm build` 종료 코드 0 | M |
| T-002 | 로컬 인프라(`docker-compose.yml`, `init.sql`, DB 계정 분리) | NFR-505, NFR-803 | 없음 | 2.1의 5단계 + 2.2 마지막 확인. `psql "$DATABASE_MIGRATION_URL" -c "SHOW log_statement"` → `ddl`, `SELECT extname FROM pg_extension`에 `vector`·`pg_stat_statements` | S |
| T-003 | 환경 변수 로더(`src/server/config/env.ts`)·`.env.example` | NFR-404 | T-001 | 단위 테스트: ① 필수 값 누락 시 이름 출력 + 종료 코드 1 ② `COPYRIGHT_TEXT_WARN_CHARS ≥ COPYRIGHT_TEXT_BLOCK_CHARS`면 실패 ③ `.env.example` 키 집합 = zod 스키마 키 집합 | S |
| T-004 | 인프라 클라이언트·공통 HTTP 골격(`db/client.ts`, `infra/redis.ts`·`logger.ts`·`events.ts`, `server/errors.ts`·`errors/codes.ts`, `http/route.ts` `withRoute`, A-04 `/api/health`) | NFR-601, NFR-602(redact) | T-002, T-003 | 2.1의 8단계. `docker compose stop redis` 후 `/api/health` → 503 `details.redis = false`. 로그가 JSON 한 줄·12-nfr 7.1 필수 필드 포함(단위 테스트) | M |
| T-005 | Drizzle 설정·마이그레이션 파이프라인(`drizzle.config.ts`는 `DATABASE_MIGRATION_URL` 사용) | — | T-004 | 2.1의 7단계. `pnpm db:generate`가 빈 diff에서 새 파일을 만들지 않음 | S |
| T-006 | 워커 프로세스 골격(`worker/index.ts`, 큐 3개, `registry.ts`, SIGTERM 30초 대기, 하트비트 15초·TTL 45초, `tsup.config.ts`) | NFR-305, NFR-701(하트비트 기록) | T-004 | 2.1의 9단계. `kill -TERM` 후 30초 안에 종료 코드 0. `pnpm build` 결과 `dist/worker/index.js` 존재 | M |
| T-007 | 테스트 기반(`vitest.config.ts` unit·integration, `vitest.llm.config.ts`, `playwright.config.ts`, `tests/helpers/` `no-io.ts`·`assert-fake.ts`·네트워크 차단·`integration-global.ts`·Redis 접두) | — | T-004 | 2.1의 10단계. 단위 테스트에서 `new pg.Pool()` 시 예외(no-io), `LLM_PROVIDER=anthropic`으로 테스트 실행 시 즉시 실패(assert-fake) | M |
| T-008 | CI 파이프라인(`.github/workflows/ci.yml`, `.dependency-cruiser.cjs`, gitleaks, `pnpm audit`) | NFR-404, NFR-408 | T-001, T-007 | 14 9.3의 1~5·7~10단계가 PR에서 실행·통과. 6단계(T-202)·11단계(T-607)는 해당 작업에서 추가. `lint:deps`가 01 3.3 위반 import 예제를 실패로 잡음 | M |
| T-009 | UI 기반(Tailwind 4·shadcn/ui 초기화, 루트 레이아웃 `lang="ko"`, TanStack Query Provider, `lib/api-client.ts`, `lib/ui/labels.ts` 골격) | — | T-001 | `pnpm build` 통과, `/` 페이지에 shadcn `Button` 렌더(Playwright 스모크 1개) | S |
| T-010 | 명세 개정 인계 반영(부록 B의 인계 항목 23개를 해당 명세 문서에 반영) | — | 없음 | 부록 B 표의 "반영 확인" 열 grep이 23개 전부 일치. `decisions.md`에 반영 완료 한 줄 | M |
| T-011 | 개발 환경 문서 `docs/setup.md`(2.1 런북 + 문제 해결 5개 이상: 포트 충돌·pnpm 버전·Docker 권한·`.model-cache` 다운로드·`init.sql` 재실행) | DoD-18(설치) | T-005, T-006, T-009 | 팀원 1명(또는 새 디렉터리 클론)이 문서만 보고 2.1 1~10단계를 60분 안에 마침(소요 시간을 PR 본문에 기록) | S |

**M0 종료 조건**: T-001~T-011 전부 `close/`, 2.1 1~11단계가 새 클론에서 통과, CI 녹색.

---

## 3. M1~M6 작업 목록

### 3.1 M1 — 데이터 모델·인증

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-101 | enum·공통 타입(`db/schema/enums.ts` 07 4.3, `json-types.ts`, 02 9.3 상태 코드 상수, 에러 코드 상수 `errors/codes.ts`) | FR-370(코드값), DoD-11, DoD-12 | T-005, T-010 | `codes.ts` ↔ 08 6.1·6.3 스냅샷 테스트 통과(DoD-11), 메시지 카탈로그 단위 테스트(모든 `message` 120자 이하·13 DoD-12 금지 패턴 0건) 통과, enum 값 ↔ 02 9.1 1:1 단위 테스트 통과 | M |
| T-102 | 스키마: `users`·`sessions`·`projects`·`project_settings_revisions`·`documents`·`document_versions`·`document_chunks`·`dictionary_entries` | FR-125, NFR-901 | T-101 | `pnpm db:generate && pnpm db:migrate` 성공, 07 5.1~5.8의 컬럼·CHECK·인덱스가 `information_schema` 조회 테스트와 일치 | M |
| T-103 | 스키마: `episodes`·`episode_beats_versions`·`episode_versions`·`episode_chunks`·`consistency_check_results`·`episode_summaries`·`story_states` | FR-222, NFR-901 | T-101 | 같은 방식으로 07 5.9~5.15 일치. `story_states (project_id, as_of_episode)` 유일 제약 존재 | M |
| T-104 | 스키마: `plan_revisions`·`approvals`·`copyright_reports`·`copyright_findings`·`copyright_settings_history`·`text_index_sources`·`text_shingles`·`proper_noun_search_cache`·`jobs`·`review_log_exports` | FR-470, NFR-901 | T-101 | 07 5.16~5.25 일치, `jobs` 부분 유일 인덱스(D-96) 존재 | M |
| T-105 | DB 트리거·제약(append-only 11개, `plan_revisions` 제한 갱신, `projects`·`documents` DELETE 금지, `episodes` `pending`만 DELETE, `approvals` 게이트 트리거 D-95) | FR-471, NFR-501, NFR-502, NFR-504 | T-102, T-103, T-104 | `tests/integration/db/triggers.test.ts`: 11개 테이블 각각 `nowrite_app`으로 UPDATE·DELETE → `append_only_table` 오류(EC-CR-18), `block` 보고서 대상 `approvals` INSERT 거부, 사유 9자 `warn` 승인 INSERT 거부 | L |
| T-106 | 인증 도메인·API(`auth` 모듈, argon2id, 세션 SHA-256 저장·최대 10개, IP당 15분 5회 제한, A-01~A-03, `scripts/create-owner.ts`·비밀번호 재설정 CLI) | NFR-401, NFR-402, NFR-403 | T-102, T-004 | 통합 테스트: 6번째 실패 로그인 429, 세션 11개째 생성 시 가장 오래된 세션 삭제, DB에 토큰 원문 0건. `pnpm owner:create owner`로 계정 생성 후 A-01 200 | L |
| T-107 | 로그인 화면·인증 경계(`/login` 5.0, `(app)/layout.tsx` `requireOwner`, Origin 검사, 보안 헤더 CSP·`frame-ancestors`·`nosniff`·`Referrer-Policy`·운영 HSTS, 요청 본문 1MiB 413) | NFR-401, NFR-405(413), NFR-406 | T-106, T-009 | 라우트 목록 자동 테스트: `/api/auth/login`·`/api/auth/logout`·`/api/health` 외 전 라우트 무세션 401/리다이렉트(NFR-401), Origin 불일치 403, 1MiB+1B 본문 413 | M |
| T-108 | 소유자 범위 리포지토리 규약(모든 조회에 `owner_id` 조건을 강제하는 헬퍼 + 정적 검사) | NFR-409, NFR-901 | T-102 | 사용자 2명 시드 통합 테스트에서 타 소유자 ID 접근 404, ESLint 커스텀 규칙(또는 dependency-cruiser)이 헬퍼 없는 `db.select()` 사용을 실패로 잡음 | S |
| T-109 | 작업 등록·실행 기반(`jobs/queue.ts` 커밋 후 `queue.add`, `payloads.ts`, reconciler 60초 재등록·타임아웃 처리, J-01~J-03 조회·취소, `QueuePort`·`Clock` 주입) | NFR-303, NFR-304, NFR-305 | T-104, T-006 | 통합 테스트: 워커 SIGKILL 후 `running` 작업이 (타임아웃+180초) 안에 종료 상태(FakeClock), `FLUSHALL` 후 `queued` 120초 안 재등록, 취소 API 202 + `job.failed(status=canceled)` | L |
| T-110 | SSE(S-01, Redis Stream `nowrite:events:{projectId}`, `Last-Event-ID` 재생, `retry: 3000`, 30분 연결 종료, `use-project-events.ts`·`[projectId]/layout.tsx` 연결 1개) | NFR-109, NFR-902 | T-109, T-106 | 14 5.4 SSE 이벤트 테스트 통과, `createSseHandler({ maxConnectionMs: 1000 })`로 재연결·재생 검증(EC-SYS-12) | M |
| T-111 | 테스트 팩토리·시나리오 기반(`tests/helpers/factories.ts` `seedOwner`, `worker.ts#drainJobs`, `runJobStep`, `spawn-worker.ts`, `FakeClock`) | — | T-106, T-109 | 예제 통합 테스트 3개(드레인·단계 실행·자식 프로세스)가 통과. 이후 빌더(`seedProject` 등)는 각 도메인 작업에서 추가한다 | M |
| T-112 | `server-only` 진입 파일 가드(01 3.3-5: `src/server/**` 진입 파일 첫 줄 `import 'server-only'`, `schemas.ts` 예외, tsup·Vitest·tsx 대체, D-569) | NFR-401 | T-106 | `src/server/**` 진입 파일 누락 0건을 자동 검사하고 `pnpm build`·`test`·`test:integration`·`owner:create`가 통과 | S |

**M1 종료 조건**: T-101~T-112 전부 `close/`, NFR-303·304·305·401·402·403·405·406·409·501·504 통합 테스트 통과.

### 3.2 M2 — 문서 파이프라인

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-201 | LLM 클라이언트(`LlmClient` 09 12.1, Anthropic 구현, `retry.ts` 2·8·30초, `models.ts` 라우팅 D-16, `caching.ts` D-123, 대체 모델 D-131, `usage`·`pricing.ts`, `fake-client.ts` D-181, `llm.call` 로그) | NFR-204, NFR-205, NFR-301, NFR-603 | T-003, T-007 | 단위: 심사·경량 `LlmTask`가 Opus로 라우팅되지 않음(NFR-204). 통합: fake 일시 오류 2회 후 성공 시 대기 2·8초(FakeClock), fake 호출 수 = `llm.call` 로그 수(NFR-603). 14 6장 캐시 무효화 fake 테스트 통과 | L |
| T-202 | 프롬프트 체계(`prompts/` 렌더러, 블록 A·A_review·A_light, `copyright-rules.ko.ts` FR-413 원문, 프로젝트 설정 블록, `sanitizeUserText` D-144, `PROMPT_VERSION`, 장르 템플릿 4종 D-11·D-146, `scripts/check-prompt-version.ts` → CI 6단계) | FR-413 | T-201 | 14 3.3 스키마 계약 테스트(스키마별 정상 1 + 위반 1 이상) 통과, 마커 위조 입력 테스트 통과, 프롬프트 파일 변경 + `PROMPT_VERSION` 미변경 PR에서 CI 6단계 실패 | L |
| T-203 | 프로젝트 도메인·API(P-01~P-06, 문서 6행·회차 행 생성 TD-00·TE-00, 설정 리비전 D-58·D-101, TD-14, 총 회차 사전 변경 D-50, 보관 D-51, `seedProject` 빌더). J7 등록 지점 함수만 두고 핸들러 연결은 T-301 | FR-101(API), FR-102, FR-103, FR-104(API), FR-105, FR-106(API), FR-107, FR-108, NFR-405 | T-105, T-108, T-109 | FR-102~108 AC 전부 통과, P-01 201 후 문서 6개 `draft`·회차 `total`개 `pending`(GWT-103-*) | L |
| T-204 | 문서 상태 머신·의존 그래프(`document/state-machine.ts` TD-00~15 순수 함수, `dependencies.ts` 위상 정렬 시작 검사, stale 전파 D-34, 집필 게이트 판정) | FR-120, FR-140, FR-141(데이터), FR-142(규칙), FR-151(판정) | T-101 | `tests/unit/document/state-machine.test.ts` 전이 행마다 1개 이상(행 ID 이름), stale 전파 4.2 단위 테스트 통과, 해당 파일 커버리지 100/100(D-184) | M |
| T-205 | 문서 버전·편집·되돌리기·파서(`document_versions` 저장 규칙, D-04 편집 저장, D-05~D-07 버전·되돌리기, `parseDocument` 6종 D-138, 구조 검사 FR-110~116, `created_by`·`source` 기록) | FR-110, FR-111, FR-112, FR-113, FR-114, FR-115, FR-116, FR-124, FR-125, FR-126, FR-370, FR-490(원천 데이터) | T-203, T-204 | 해당 FR AC 전부 통과. 같은 해시 저장 시 `200 { changed: false }`(D-53), 버전 행 UPDATE 경로 0(트리거 테스트 재사용) | L |
| T-206 | 문서 생성 작업 J1(`document-context.ts` D-55·D-128, P-DOC-01~06·P-DOC-RV, ⑤ 분할 생성 D-127·D-139, D-03, 진행 이벤트·취소) | FR-121, FR-122, FR-123, NFR-108 | T-202, T-205, T-110 | FR-121~123 AC 통과, ⑤ 120화 fake 생성이 분할 3회 호출 후 버전 1개로 병합, 취소 시 `jobs.status = canceled`·문서 상태 불변 | L |
| T-207 | 저작권 검사 골격(J5 오케스트레이션, 검사 항목 레지스트리, `verdict.ts` `aggregateVerdict` 누락 예외, 보고서·발견 사항 저장, `report_hash`·`prev_report_hash` D-87, D-08 제출·D-09 재확인, TD-06~10 결과 반영). 검사 항목 6종은 M3에서 구현하고 이 작업의 테스트는 `FakeCopyrightItem` 주입(D-187) | FR-127, FR-128, FR-142(재확인), FR-401(골격), FR-402, FR-403, FR-460, FR-470, FR-471(해시 체인) | T-205, T-201, T-105 | FR-127·128·402·403·460·470 AC 통과, 항목 1개 실패 시 보고서 0건·상태 복귀(GWT-402-*), 4.5 판정 집계 단위 테스트 100/100 | L |
| T-208 | 승인 도메인·문서 승인(`approval` 모듈, D-10~D-12, `warn` 사유 10~2,000자, `approvalImpact`, 설정 사전 결정적 파싱 D-52, D-13 사전 검색, TD-11 부수효과로 J10·J11 등록) | FR-130, FR-131, FR-132, FR-160, FR-161(API), FR-461(문서) | T-207, T-204 | FR-130~132·160·161 AC 통과, `seedApprovedDocs` 빌더로 ①~⑥ 승인 후 `writingGate.open = true`(통합), 사유 9자 422 `WARN_REASON_REQUIRED` | L |
| T-209 | 임베딩 어댑터·J11(`EmbeddingProvider` local-e5·fake·voyage, 청크 600자 D-100, HNSW, 차원 384 검사) | NFR-802 | T-201, T-102, T-103, T-109 | 통합: 문서 승인 → `document_chunks` 생성, `EMBEDDING_MODEL` 차원 불일치 시 워커 시작 실패, 기본 구현의 외부 네트워크 호출 0(NFR-802) | M |
| T-210 | 화면: 프로젝트 목록·생성 마법사(5.1·5.2, 임시 저장, 외부 전송 고지 NFR-801) | FR-101, FR-104, FR-108(UI), NFR-801 | T-203, T-107 | `wizard.spec.ts`·`project-list.spec.ts` 통과(GWT-101-1·104-1) | M |
| T-211 | 화면: 문서 보드·프로젝트 설정 시트(5.3·5.3.1, 배너 우선순위 2.4, stale 표시) | FR-106(UI), FR-141(표시), FR-150, FR-151(표시) | T-208, T-110, T-210 | `document-board.spec.ts` 통과(GWT-150-1·141-1), SSE `entity.updated` 수신 후 2초 이내 카드 갱신(AC-150-2) | M |
| T-212 | 화면: 문서 에디터(5.4, CodeMirror 6 D-153, AI 수정 요청 패널, 버전 목록·되돌리기, 승인 모달 7.3, 버튼 활성 7.2, 저장 안 한 변경 시 전이 버튼 비활성 D-161) | FR-123(UI), FR-126(UI), FR-152 | T-206, T-208, T-211, T-213 | GWT-152-1 통과, 7.2 버튼 규칙 표 픽스처 테스트 통과 | L |
| T-213 | 버전 diff(`lib/diff.ts` D-79, `diff.worker.ts` D-155, `VersionDiff` 컴포넌트, 문서·stale "무엇이 바뀌었나" 진입점) | FR-370, FR-371, FR-372, FR-373(문서·stale·본문·비트), NFR-111(diff) | T-205, T-009 | FR-371·372 AC 통과, 7줄 이상 무변경 접기 단위 테스트, 175,000자 두 버전 diff ≤ 2,000ms(Playwright `performance.mark`) | M |

**M2 종료 조건**: T-201~T-213 전부 `close/`, FR-101~161 AC 전부 통과(검사 항목 `FakeCopyrightItem`), `document-board.spec.ts` 통과.

### 3.3 M3 — 저작권 게이트

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-301 | 입력 필터(L1 결정적 규칙 + `lexicon.ko.json` 300항목 이상 10 9장, L2 P-IF, J7 핸들러, P-07·P-08 미리보기, `input_filter_result` 기록 D-82·D-145) | FR-410, FR-411, NFR-407 | T-202, T-207, T-203 | CF-IF-* 전부 통과, 입력 필터 최대 `warn`(차단 0), 사전 스키마 검증 `entries ≥ 300` 통과 | M |
| T-302 | 입력 필터 경고 UX(입력창 인라인 경고, 전송 확인 모달, 보드 배너, 숨기기 P-09 D-156) | FR-412 | T-301, T-212 | GWT-412-1 통과, 배너 숨기기 후 새로고침해도 유지(E2E) | M |
| T-303 | 고유명사 충돌(후보 추출 D-83, `WebSearchProvider` claude·fake `web_search_20260209` max_uses 1, 60개 상한 D-86, 캐시 30일, 판정 규칙표) | FR-420, FR-421, NFR-802 | T-207, T-202 | CF-PN-* 전부 통과, 61번째 후보는 미검사 기록 + 항목 최소 `warn`, 웹 검색 질의에 고유명사 외 문장 0(NFR-802) | L |
| T-304 | 설정·플롯 유사도(LLM 심사, 비관용 일치 요소 수·범주 결정적 판정 D-91, pgvector 후보 탐색) | FR-430 | T-207, T-202, T-209 | CF-PL-* 전부 통과(3개+순서 일치 → `block`, 2개 → `warn`) | M |
| T-305 | 텍스트 유사도(정규화 D-84, J10 shingle 색인 D-99, 최대 연속 일치, 코퍼스 규칙, 색인 대기 120초 D-129, 기준값 설정 C-04·C-05·`copyright_settings_history` D-85) | FR-440, FR-441, FR-442(API), NFR-112 | T-207, T-208 | CF-TX-01~18 전부 통과(19·20·21·49·50·51자 경계), 경고 ≥ 차단 저장 시 400 | L |
| T-306 | 인용·상표·실존 인물(R-QT·R-TP 규칙 D-90) | FR-450, FR-451 | T-207, T-202 | CF-QT-*·CF-TP-* 전부 통과(가사 1행 → `block`, 실존 인물 범죄 묘사 → `block`) | M |
| T-307 | 차단 해소·게이트 완성(`G-NOT-BLOCKED-HASH` D-36·D-104, 회피 지시 블록 D-89, 적용 매트릭스 완성, R-EX-CR-1~9, 운영 레지스트리에서 `FakeCopyrightItem` 제거) | FR-401(완성), FR-462 | T-301, T-303, T-304, T-305, T-306 | CF-GT-* 통과, 10.4 R-EX-CR 테스트 전부 통과(DoD-07), `grep -r FakeCopyrightItem src/` 0건(테스트 디렉터리만 허용), `seedApprovedDocs`가 실제 항목 + fake 어댑터로 동작 | M |
| T-308 | 화면: 저작권 검토 패널·무보장 고지(문서·회차 공용 패널 FR-472, 걸린 구간 강조 11 8.2, 차단 안내 7.5, 고지 문구 FR-491) | FR-472, FR-491 | T-307, T-212 | `copyright-panel.spec.ts` 통과(GWT-472-1), 패널·경고 승인 모달에 고지 표시 | M |
| T-309 | 외부 표절 검사 어댑터(`PlagiarismChecker` + `none` 구현, 보고서 "외부 표절 검사 미실시") | FR-492 | T-207 | FR-492 AC 통과, `PLAGIARISM_PROVIDER=none` 외 값이면 시작 실패 | S |
| T-310 | 저작권 평가 세트 EV-CR 80건 구성·실행(`tests/llm-eval/`, `vitest.llm.config.ts`) | NFR-407 | T-307 | 실제 API로 1회 실행해 14 3.5 합격 기준 충족, 결과를 `reports/llm-eval/<date>.md`에 커밋 | M |

**M3 종료 조건**: T-301~T-310 전부 `close/`, CF-* 전부 통과, DoD-07 충족, EV-CR 합격.

### 3.4 M4 — 회차 루프

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-401 | 회차 상태 머신·순차 규칙(`episode/state-machine.ts` TE-00~20, `G-ORDER`, `G-STATE-READY` D-41, `locked` 종료 상태) | FR-203, FR-251 | T-101, T-204 | 전이 행마다 단위 테스트, 파일 커버리지 100/100, FR-203·251 AC 통과(`EPISODE_ORDER_VIOLATION`·`STORY_STATE_NOT_READY`) | M |
| T-402 | 회차 조회 API(E-01 페이지 번호 50행 D-111, E-02, `nextAction` 12값 D-157, `allowedActions`·`disabledReasons`) | FR-201(API), FR-202 | T-401, T-203 | FR-201·202 AC 통과, `discarded` 기본 제외 | M |
| T-403 | 비트(J2 비트 생성·재생성, 비트 형식 D-60, E-03~E-08, 비트 승인 `G-BEATS`, 다시 열기 TE-16, `outline_missing` D-62, `basis_outdated` D-130) | FR-210, FR-211, FR-212, FR-213, FR-243 | T-402, T-202, T-209 | FR-210~213·243 AC 통과, 비트 2개 승인 422 `BEATS_INVALID` | L |
| T-404 | 본문 생성 J3(`episode-context.ts` 예산·6단계 축소 D-63·D-64, 비트 구간 `<<<BEAT k>>>` D-61, 분량 검사·재조정 최대 2회 D-65, 비트 단위·전체 재생성 E-09·E-10) | FR-220, FR-221, FR-222, FR-223, FR-231, FR-232, FR-241, FR-242, NFR-105 | T-403, T-209 | 해당 FR AC 통과, 4.6 토큰 예산 단위 테스트(AC-221-5), 4,499자 → `below`, 비트 k 재생성 시 k 밖 구간 바이트 동일 | L |
| T-405 | 일관성 검사 J6·검사 합류(11개 항목 D-66, 심각도 코드 표 D-142, J5∥J6 합류 D-122, TE-11/12/13) | FR-230, FR-233, FR-234, FR-235, NFR-106 | T-404, T-307 | FR-230·233~235 AC 통과, 합류 경합(두 작업 동시 완료) 테스트에서 전이 1회만 실행 | L |
| T-406 | 본문 편집·되돌리기·재검사(E-11~E-15, `editing` 상태 D-38, 되돌리기 D-70, 30,000자 상한) | FR-240, FR-244, FR-245 | T-405 | FR-240·244·245 AC 통과, 구간 수 다른 버전 되돌리기 422 `EPISODE_VERSION_INCOMPATIBLE` | M |
| T-407 | 확정·요약·상태 기록(E-16 TE-17, `warn` 사유 확정, J8 요약, J9 결정적 병합 D-67·D-68, 동일인 판정 D-143, E-17 재실행, 확정본 J10·J11 등록) | FR-250, FR-252, FR-253, FR-254, FR-461(회차) | T-405, T-305, T-209, T-208 | FR-250·252~254 AC 통과, 확정 후 `as_of_episode = n` 스냅샷 1행, 요약 실패 → n+1화 비트 생성 422 → 재실행 성공 후 가능 | L |
| T-408 | 상태 기록 뷰어(E-18~E-20, 화면 5.7 인물 상태·떡밥 현황·공개 정보, 설정 사전 검색 UI) | FR-161(UI), FR-260, FR-261, FR-262 | T-407, T-213 | `story-state.spec.ts` 통과(GWT-260-1·261-1), FR-260~262 AC 통과 | M |
| T-409 | 근거 문서 변경의 회차 영향(TD-11 → TE-18 리셋 D-40, `EPISODE_JOB_RUNNING` 거절, 리셋 배너) | FR-270 | T-401, T-208 | FR-270 AC 통과, 회차 작업 실행 중 문서 승인 409 `EPISODE_JOB_RUNNING` | S |
| T-410 | 화면: 회차 목록(5.5, 50행 페이지·진행 중 페이지 기본 이동 D-71, 폐기 행 토글) | FR-201(UI), FR-271(표시) | T-402, T-211 | GWT-201-* E2E 통과 | M |
| T-411 | 화면: 회차 에디터(5.6, 비트 패널·드래그 정렬, 본문 편집, 검사 결과 탭, `LengthIndicator`, 버전, 맥락 보기, 확정 모달) | FR-204 | T-406, T-407, T-410, T-213, T-308 | `episode-editor.spec.ts` 통과(GWT-204-1·234-1·250-2·270-1) | L |
| T-412 | 회차 평가 세트 EV-CS 40·EV-GN 20·EV-SM 20 구성·실행 | NFR-201(측정 보조) | T-405, T-407 | 실제 API 1회 실행으로 14 3.5 합격 기준 충족, `reports/llm-eval/<date>.md` 커밋 | M |

**M4 종료 조건**: T-401~T-412 전부 `close/`, FR-201~271 AC 전부 통과, EV-CS·EV-GN·EV-SM 합격.

### 3.5 M5 — 회차 조정

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-501 | 조정 상태 머신·미리보기(`plan-revision/state-machine.ts` TP-00~05 + 가드 ⑥ D-74, R-01 LLM 없는 미리보기 D-81, 남은 구간 경계 D-73, 미회수 떡밥 목록) | FR-301, FR-302, FR-303, FR-304, FR-321 | T-401, T-407, T-204 | 전이 행 단위 테스트, FR-301~304·321 AC 통과, N < L 422 `TOTAL_BELOW_LOCKED_COUNT` | M |
| T-502 | 조정안 생성 J4(늘리기 1안·줄이기 압축안 2~3개 D-75, 떡밥 처리 4종 D-77, R-02~R-04, 진행·취소·실패) | FR-310, FR-311, FR-320, FR-322, FR-330 | T-501, T-202 | 해당 FR AC 통과, 확정 구간 아크 변경 조정안 → 출력 스키마 오류 재요청 | L |
| T-503 | 조정 승인·거절·영향(R-05·R-06, TD-15 ④⑤ stale, TE-00/19/20 회차 추가·폐기·삭제, 집필 중지, `PlanRevision` 기록) | FR-143, FR-271, FR-331, FR-332, FR-340, FR-343, FR-350 | T-502, T-409 | 해당 FR AC 통과, 100→120 승인 → 101~120화 `pending` 추가, 41화 `in_review`·N=40 승인 → 41화 `discarded` | L |
| T-504 | ④⑤ 남은 구간 재구성(확정 구간 보존 검사 D-76 `LOCKED_RANGE_MODIFIED`, ⑤ 1~L화 원문 + (L+1)~N화 결정적 병합) | FR-341, FR-342 | T-503, T-206 | FR-341·342 AC 통과, ⑤ 재구성본 1~L화 항목 바이트 동일 | L |
| T-505 | 되돌리기(R-07, 최신 승인 조정만 D-78, ④⑤ 복원 버전, 롤백 불가 안내) | FR-360, FR-361, FR-362 | T-504 | FR-360~362 AC 통과, 최신 아닌 조정 되돌리기 409 `PLAN_REVISION_NOT_LATEST` | M |
| T-506 | 화면: 조정 요청 모달·이력·전후 비교(5.9.1~5.9.3, 300ms 디바운스 미리보기, 비교 탭, 조정 diff 진입점) | FR-271(UI), FR-351, FR-352, FR-373(조정 진입점) | T-503, T-505, T-213, T-211 | `plan-revision.spec.ts` 통과(GWT-352-1·362-1, spec-plan 순서 시나리오 D-186) | L |

**M5 종료 조건**: T-501~T-506 전부 `close/`, FR-301~373 AC 전부 통과.

### 3.6 M6 — 검토 기록·마감

| 작업 ID | 제목 | 관련 FR/NFR | 선행 작업 | 완료 조건 | 규모 |
|---|---|---|---|---|---|
| T-601 | 검토 기록 API·화면(C-01~C-04·C-07, 화면 5.8·5.8.1, 기준값 설정 탭, 버전 출처 라벨 `created_by`·`source`, 고지) | FR-442(UI), FR-480, FR-490(표기), FR-491 | T-307, T-208, T-503 | FR-480 AC 통과, `notices.spec.ts` 4곳 고지 스냅샷 통과(DoD-09) | M |
| T-602 | 검토 기록 내보내기 J12(C-08~C-10, JSON·CSV zip 7파일 D-88, 매니페스트·해시, `EXPORT_DIR` 0600, 24시간 만료 삭제 D-135) | FR-481, NFR-803(파일) | T-601 | FR-481 AC 통과, 내보낸 보고서 해시 = DB `report_hash`, 만료 후 다운로드 410 | M |
| T-603 | 무결성 검증(C-06 동기 API D-113, reconciler 03:30 일일·7일 전체 검증 D-173, 불일치 알림) | FR-471(검증), NFR-110, NFR-503 | T-207, T-109 | 1,000건 시드 C-06 일치 보고(DoD-08), 행 1건 변조(트리거 비활성 상태에서 owner 계정으로) 후 검증 → 불일치 + error 로그 | M |
| T-604 | 사용량·비용(`GET /api/usage/summary`·`/api/ops/metrics`, `/usage` 화면, 보드 머리글 요약, 월 예산 80%·100% 배너 D-168, 작업당 $10 경보 D-167) | NFR-203, NFR-206, NFR-207, NFR-703 | T-201, T-110 | `usage.spec.ts` 통과(화면 합계 = SQL, $0.01 이내), 가짜 사용량 주입으로 80% 배너 5분 이내(NFR-207) | L |
| T-605 | 모니터링·알림(`AlertSink` 웹훅 D-175, 워커 응답 없음 배너, 30분 내 3회 실패 알림, 재알림 간격 30분, reconciler 5분·60초·1시간 일정) | NFR-701, NFR-702, NFR-704 | T-006, T-109, T-604 | `system-banners.spec.ts` 통과(60초 이내 배너), fake 웹훅 수신 ≤ 60초·재알림 ≥ 30분(NFR-704) | M |
| T-606 | 보안 강화 검사(번들 비밀값 검사, 요청 퍼징 50케이스, 로그 센티널 원고 20자 검사, 인젝션 회귀 `pnpm test:llm-injection` 24건) | NFR-404, NFR-405, NFR-407, NFR-602 | T-411, T-506 | 퍼징 50케이스 400/413만 반환, 센티널 테스트 0건(DoD-15), 인젝션 24건 3개 조건 0(NFR-407, 실제 API 1회) | M |
| T-607 | 추적·커버리지 강제(`scripts/check-traceability.ts`, `report-transition-coverage.ts`, `merge-coverage.ts`, CI 11단계, 커버리지 임계값 실패 전환 D-184) | DoD-01, DoD-02, DoD-03, DoD-05 | T-506, T-602 | CI 11단계 통과: FR 122개 전부 테스트 연결, 전이 TD-00~15·TE-00~20·TP-00~05 전부 1회 이상, EC 수동 대체 ≤ 5(현재 1), 커버리지 임계값 충족 | M |
| T-608 | 종단·회복성·접근성 E2E(`main-flow.spec.ts` DoD-04 순서 D-186, `sse-resilience.spec.ts`, `session.spec.ts`, `a11y.spec.ts` 8화면 axe 0) | DoD-04, DoD-13, NFR-103 | T-506, T-602, T-603 | 세 파일 + `a11y.spec.ts` CI 통과, flaky 0(출시 판정 실행 D-185) | L |
| T-609 | 출시 전 NFR 측정(`scripts/nfr/<NFR-ID>.ts` 16종, `pnpm nfr:seed` 500화 중 300화 확정 시드, `reports/nfr/<date>.md` 합격표) | NFR-101, NFR-102, NFR-103, NFR-104, NFR-109, NFR-110, NFR-111, NFR-112, NFR-206, NFR-407, NFR-505, NFR-604, NFR-703, NFR-803, NFR-902, NFR-903 | T-506, T-603, T-604, T-605 | 14 11.2의 16개 NFR 전부 "합격"인 합격표 커밋(DoD-10). 불합격이 있으면 원인 작업을 새 작업으로 등록하고 이 작업은 열어 둔다 | L |
| T-610 | (조건부) C-06 무결성 검증 작업 전환(`maintenance` 큐 작업 + 결과 조회) — T-609에서 NFR-110 10,000건 > 5초일 때만 수행(D-166) | NFR-110 | T-609 | 조건 미충족이면 T-609 합격표 링크를 붙여 "수행 안 함"으로 `close/`. 수행 시 10,000건 검증이 작업으로 완료되고 C-06 응답 ≤ 500ms(NFR-102) | M |
| T-611 | 배포 구성·운영 문서(`Dockerfile` web·worker 타깃, 운영 compose `restart: unless-stopped`·포트 비공개·로그 500MB, TLS SSE 버퍼링 off, `docs/ops/deploy.md`·`secrets.md`·`maintenance-log.md`·비밀번호 재설정) | NFR-307, NFR-604, NFR-803, NFR-902, DoD-18 | T-605 | 기준 호스트에서 운영 compose 기동 → `/api/health` 200, 웹 2인스턴스 세션·SSE 정상(NFR-902), 외부에서 5432·6379 접속 불가 | M |
| T-612 | 백업·복원(`scripts/ops/backup.sh` `pg_dump -Fc` + age 암호화, 14일·12개월 보관, 크기 50% 감소 경고, `docs/ops/restore.md`) | NFR-306, NFR-506, DoD-16 | T-611, T-603 | 복원 훈련 1회(MT-04): 2시간 안에 복원, 복원 DB 무결성 검증 일치·보고서 수 일치, 기록을 `docs/ops/maintenance-log.md`에 남김 | M |
| T-613 | 출시 판정(`docs/manual-tests.md` MT-01~05, `docs/release-checklist.md` DoD-01~18 증빙, 실제 Claude API 스모크 1회, 미결 사항 7장 상태 갱신) | DoD-01~DoD-18 | T-607, T-608, T-609, T-610, T-612, T-310, T-412 | `docs/release-checklist.md`의 DoD-01~18이 전부 "충족" + 증빙 링크, 7장 법률 항목 중 "출시 전 필수" 표시 항목이 "답변 반영" 또는 "기본값 유지 결정" 상태 | M |

**M6 종료 조건(= MVP 출시)**: T-601~T-613 전부 `close/`(T-610은 조건 미충족 시 "수행 안 함" 종료), DoD-01~18 전부 충족.

---

## 4. 작업 의존 그래프와 병렬화

### 4.1 마일스톤 수준 그래프

```mermaid
flowchart LR
  M0[M0 저장소·인프라] --> M1[M1 데이터 모델·인증]
  M1 --> M2[M2 문서 파이프라인]
  M2 --> M3[M3 저작권 게이트]
  M2 --> M4a[M4 전반: T-401·402·403·404·409·410]
  M3 --> M4b[M4 후반: T-405~408·411·412]
  M4a --> M4b
  M4b --> M5[M5 회차 조정]
  M2 --> M6a[M6 선행 가능: T-603·T-604·T-605]
  M3 --> M6b[M6: T-601·T-602]
  M5 --> M6b
  M5 --> M6c[M6 마감: T-606~T-613]
  M6a --> M6c
  M6b --> M6c
```

### 4.2 작업 수준 그래프(핵심 경로 중심, 전체 선행 관계는 3장 표가 원본)

```mermaid
flowchart TD
  T001[T-001] --> T003[T-003] --> T004[T-004]
  T002[T-002] --> T004
  T004 --> T005[T-005] --> T101[T-101]
  T010[T-010] --> T101
  T004 --> T006[T-006] --> T109[T-109]
  T004 --> T007[T-007] --> T201[T-201] --> T202[T-202]
  T101 --> T102[T-102] & T103[T-103] & T104[T-104]
  T102 & T103 & T104 --> T105[T-105]
  T104 --> T109
  T105 --> T203[T-203] --> T205[T-205] --> T207[T-207] --> T208[T-208]
  T101 --> T204[T-204] --> T205
  T208 --> T305[T-305]
  T207 --> T301[T-301] & T303[T-303] & T304[T-304] & T306[T-306]
  T301 & T303 & T304 & T305 & T306 --> T307[T-307]
  T204 --> T401[T-401] --> T402[T-402] --> T403[T-403] --> T404[T-404]
  T307 --> T405[T-405]
  T404 --> T405 --> T407[T-407] --> T501[T-501] --> T502[T-502] --> T503[T-503] --> T504[T-504] --> T505[T-505] --> T506[T-506]
  T506 --> T608[T-608] & T609[T-609]
  T609 --> T610[T-610]
  T608 & T610 --> T613[T-613]
```

### 4.3 임계 경로(규모 합계 기준)
`T-001(3) → T-003(1) → T-004(3) → T-005(1) → T-101(3) → T-102(3) → T-105(5) → T-203(5) → T-205(5) → T-207(5) → T-208(5) → T-305(5) → T-307(3) → T-405(5) → T-407(5) → T-501(3) → T-502(5) → T-503(5) → T-504(5) → T-505(3) → T-506(5) → T-609(5) → T-610(3) → T-613(3)` = **94작업일**.
- T-610이 "수행 안 함"이면 91작업일. 임계 경로 밖 작업은 아래 병렬 구간에서 소화한다.
- 임계 경로 작업은 동시 진행 중(in-progress) 작업 중 최우선으로 잡는다(5.3-3).

### 4.4 병렬화 가능 구간

| 구간 | 동시에 진행 가능한 작업 묶음 | 합류 지점 | 조건·주의 |
|---|---|---|---|
| P-0 | {T-001→T-003·T-009}, {T-002}, {T-010} | T-004 | T-010은 코드와 무관한 명세 작업이라 처음부터 병렬 |
| P-1 | {T-102}, {T-103}, {T-104} | T-105 | 세 스키마 파일은 서로 다른 파일(07 12.1)이라 충돌 없음. 마이그레이션 SQL 생성은 순서대로 머지 후 `db:generate` 재실행 |
| P-2 | {T-106→T-107}, {T-108}, {T-109→T-110} | T-111·M1 종료 | 인증과 작업 기반은 독립 |
| P-3 | LLM 트랙 {T-201→T-202}, 도메인 트랙 {T-203→T-205}, 상태 머신 {T-204}, UI 기반 {T-210} | T-206·T-207 | T-201은 T-105를 기다리지 않는다(DB 미사용 계층) |
| P-4 | {T-209}, {T-213}, {T-401→T-402} | T-212·T-403 | T-401은 M4 작업이지만 T-204 직후 시작 가능 |
| P-5 | T-207 이후 검사 항목 {T-301}, {T-303}, {T-304}, {T-306}, (T-208 이후){T-305}, {T-309} | T-307 | 항목별 파일이 분리(06 FR별 모듈)되어 있어 2~3명이 나눠 맡기 좋은 구간 |
| P-6 | {T-403→T-404}(M3과 병렬), {T-409}, {T-410} | T-405 | T-404까지는 검사 없이 본문 생성만 검증 |
| P-7 | {T-408}, {T-411}, {T-412}, {T-501} | M4 종료·T-502 | T-501은 T-407만 기다린다 |
| P-8 | M2 종료 후 {T-603}, {T-604→T-605}, M5와 병렬로 {T-601→T-602} | T-606~T-613 | 운영·관측 작업은 기능 완료를 기다리지 않는다 |
| P-9 | {T-606}, {T-607}, {T-608}, {T-609}, {T-611→T-612} | T-613 | 출시 직전 묶음. T-609는 기준 호스트(12-nfr 0.2)가 있어야 한다 |

---

## 5. `task/` 폴더 운영 규칙

### 5.1 작업 파일 형식
- 파일 위치·이름: `task/<상태 폴더>/<작업 ID>-<kebab-case 설명>.md`(예: `task/backlog/T-203-project-domain-api.md`). 설명은 브랜치 이름의 설명과 같게 쓴다.
- 처음에는 3장 표의 76개 작업을 모두 `task/backlog/`에 만든다. 선행 작업이 없는 T-001·T-002·T-010은 바로 `task/open/`으로 옮긴다.

```markdown
---
id: T-203
title: 프로젝트 도메인·API
milestone: M2
size: L            # S | M | L
depends_on: [T-105, T-108, T-109]
refs: [FR-101, FR-102, FR-103, FR-104, FR-105, FR-106, FR-107, FR-108, NFR-405]
branch: feat/T-203-project-domain-api
---

## 목표
(3장 표 "제목" 열을 한두 문장으로 풀어 쓴다)

## 범위
- 포함: (명세 절 번호와 함께 — 예: 03 FR-103, 08 P-01, 02 TD-00·TE-00)
- 제외: (다른 작업으로 넘긴 것 — 예: J7 핸들러는 T-301)

## 완료 조건
- [ ] (3장 표 "완료 조건"을 항목별 체크박스로)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/requirements/03-fr-project-documents.md FR-101~108
- spec/design/08-api.md 3.2

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
```

### 5.2 상태 폴더 이동 규칙

| 이동 | 조건 | 방법 |
|---|---|---|
| `backlog/` → `open/` | `depends_on`의 작업이 **전부** `close/`에 있다 | `git mv`, 커밋 `chore(spec): open T-xxx` 대신 작업 브랜치 첫 커밋에 포함해도 된다 |
| `open/` → `in-progress/` | 작업 브랜치를 만들었다. 1인당 동시 `in-progress`는 최대 2개 | `git mv` + 작업 기록에 시작일 |
| `in-progress/` → `close/` | 완료 조건 체크박스 전부 체크 + PR 머지 | 머지되는 PR 안에서 `git mv`(squash 커밋에 포함) |
| `in-progress/` → `open/` | 막힘(외부 확인 대기 등) 3작업일 이상 | 작업 기록에 막힌 이유와 미결 사항 ID(7장) |
| 새 작업 추가 | 구현 중 발견한 누락·NFR 불합격·버그 | 다음 빈 번호로 `backlog/`에 추가하고 이 문서 3장 표에 행을 추가(같은 PR) |

### 5.3 작업 선택 순서
1. `open/`에 있는 작업 중 **임계 경로(4.3)** 작업을 먼저 잡는다.
2. 그다음 다른 작업의 `depends_on`에 가장 많이 등장하는 작업(예: T-207은 8개 작업의 선행)을 잡는다.
3. 같은 조건이면 작업 ID가 작은 것부터.

---

## 6. 리스크 목록과 완화책

| ID | 리스크 | 영향 | 조기 징후(측정 지표·임계값) | 완화책 | 담당 작업 |
|---|---|---|---|---|---|
| RK-01 | **LLM 품질 편차**: 장르·회차에 따라 본문 품질, 분량 적중, 비트 구간 마커 준수가 흔들린다 | 사람 수정 시간 증가(KPI-1·2 미달), 재생성 비용 증가 | 분량 최초 적중률 < 70%(D-20 KPI-3), 출력 스키마 오류 재요청 비율 > 10%(7일), EV-GN 합격 기준 미달 | ① 평가 세트 4종(D-182)을 `PROMPT_VERSION` 변경 PR·모델 변경 시마다 실행 ② 분량 재조정 최대 2회(D-65)·출력 검증 재요청 2회(D-119) ③ 장르 템플릿 버전 분리(D-146)로 장르별 수정 ④ 모델 ID 환경 변수 교체(01 1.2-6) | T-202, T-310, T-412 |
| RK-02 | **비용 초과**: 긴 맥락(최대 160,000·400,000 토큰)·재조정·웹 검색으로 회차당 비용이 목표를 넘는다 | 월 예산(기본 $200) 초과 | 회차 1편 비용 p90 > $4.00(NFR-201), 생성 호출 캐시 읽기 비율 < 30%(NFR-205), 작업당 > $10 경보 1건 이상(NFR-203) | ① 모델 분담(D-16)·Opus 사용 0 검사(NFR-204) ② 프롬프트 캐싱 1시간 TTL(D-123) ③ 맥락 6단계 축소(D-64) ④ 월 예산 80%·100% 배너(D-168) ⑤ 고유명사 검색 60개 상한·캐시 30일(D-86) | T-201, T-404, T-604 |
| RK-03 | **저작권 검사 오탐/미탐**: 오탐이면 정상 원고가 `block`되어 진행이 막히고, 미탐이면 증빙 신뢰가 떨어진다 | 오탐: 차단율 > 5%(KPI-4)로 사용 포기. 미탐: 법적 위험 | 저작권 차단율 > 5%(D-20), EV-CR 정밀도·재현율이 14 3.5 기준 미달, 사용자 재생성 반복(같은 대상 `block` 3회 이상) | ① 결정적 판정(D-91 요소 수, D-29 shingle)으로 LLM 점수 의존 축소 ② 경계값 픽스처 CF-*(14 8장) ③ 기준값 프로젝트 설정 변경 가능(D-85, 이력 보존) ④ 한계 고지(FR-491, LM-1~6) ⑤ `block` 재심사 우회 금지(D-36)는 유지하고 회피 지시 자동 첨부(D-89)로 해소 경로 제공 | T-305, T-307, T-310 |
| RK-04 | **법률 검토 지연**: L-1~L-10 답변이 출시 전까지 오지 않는다 | 기준값·고지 문구를 확정하지 못해 출시 판정 보류 | 7장 "출시 전 필수" 항목이 M5 종료 시점까지 "질의 중" | ① 모든 항목에 MVP 기본값이 이미 있음(06 13장) → 기본값으로 구현하고 변경은 설정값·문구 상수 교체로 끝나게 설계(기준값 D-85, 문구 상수 FR-491) ② M2 종료 시점에 질의서 발송(7.1 기한) ③ 답변이 없으면 T-613에서 "기본값 유지 + 고지 강화" 결정을 `decisions.md`에 기록하고 출시 | T-613 |
| RK-05 | **외부 API 변경·가용성**: Claude API 모델 ID·`web_search` 도구 버전·가격이 바뀌거나 장애가 난다 | 작업 실패율 증가, 비용 계산 오류 | `LLM_UNAVAILABLE`·`CHECK_INCOMPLETE` 최종 실패율 > 2%(NFR-301), 응답 모델 ≠ 요청 모델 비율 증가(D-131 기록) | ① 모델 ID·가격표 한 곳 관리(`models.ts`·`pricing.ts`) ② 재시도·대체 모델(D-119·D-131) ③ 검사 실패 시 보고서 0건·승인 불가(R-EX-CR)로 게이트 무결성 유지 ④ 월 1회 X-01~X-03 재확인 | T-201, T-303 |
| RK-06 | **로컬 임베딩 성능**: 워커 내 `multilingual-e5-small`이 기준 호스트(4 vCPU)에서 느려 색인이 밀린다 | 맥락 발췌·설정 유사 후보 탐색 지연 | J11 p90 > 600초 타임아웃의 50%(300초), `maintenance` 큐 정체 알림 | ① `EmbeddingProvider` 어댑터로 Voyage 전환 가능(D-22) ② J11은 `maintenance` 우선순위 3(D-134)으로 사용자 작업을 막지 않음 ③ T-609에서 실측 | T-209, T-609 |
| RK-07 | **일정 초과(1인 개발)**: 262작업일 추정이 과소평가다 | 출시 지연 | 마일스톤별 실제 소요가 3장 규모 합계의 130% 초과 | ① 마일스톤 종료마다 실제/추정 비율을 이 문서 1장 표 옆에 기록하고 남은 추정에 곱한다 ② 임계 경로 외 작업(T-412·T-604 화면 일부)은 순서를 뒤로 미룬다 ③ 5작업일 초과 작업 금지(0장) | 전 작업 |
| RK-08 | **증빙 무결성 훼손**: 운영 중 트리거 비활성화·백업 누락으로 보고서 체인이 깨진다 | 분쟁 증빙 효력 상실 | 일일 체인 검증 불일치 1건 이상(NFR-503), 백업 크기 50% 이상 감소 | ① DB 계정 분리·DDL 로그(D-174) ② 일일 검증·알림(D-173) ③ 월 1회 복원 훈련(D-169) | T-002, T-603, T-612 |

---

## 7. 법률 검토·외부 확인이 필요한 미결 사항

### 7.1 법률 검토(06 13장 L-1~L-10)
"출시 전 필수"는 답변(또는 기본값 유지 결정)이 없으면 T-613(출시 판정)을 닫을 수 없는 항목이다. 질의서는 **M2 종료 시점**에 일괄 발송한다(RK-04).

| ID | 항목 | MVP 기본값(구현 대상) | 영향받는 작업 | 답변 시 변경 지점 | 출시 전 필수 |
|---|---|---|---|---|---|
| L-1 | 텍스트 유사도 기준값 | 연속 50자 차단·20자 경고(D-07) | T-305 | 환경 변수 `COPYRIGHT_TEXT_*`·프로젝트 설정(D-85), 코드 변경 없음 | 예 |
| L-2 | 플랫폼별 AI 사용 고지 문구 | MVP 미제공(2단계) | B-05 | 원고 내보내기(2단계) 설계 | 아니오 |
| L-3 | 사람의 창작 기여분 산정 | 원천 데이터만 저장(D-14) | T-205, B-02 | 사람 수정 비율 산출(2단계) | 아니오 |
| L-4 | 시·가사 보호 기간 판단 | 사망 연도 + 70 < 검사 연도면 `pass`(D-90) | T-306 | R-QT-2 규칙 상수 | 예 |
| L-5 | 실존 인물 사용 범위 | 사망 후 100년 기준, 근현대 부정적 맥락 `block`(D-90) | T-306 | R-TP-1~5 규칙 상수 | 예 |
| L-6 | 상표 사용 범위 | 가상 조직명 사용 `warn`, 결함·범죄·비하 연결 `block` | T-306 | R-TP-6~8 규칙 상수 | 예 |
| L-7 | 제목 충돌 | 기존 작품 제목 완전 일치 `block`(R-PN-2) | T-303 | R-PN-2 규칙 상수 | 예 |
| L-8 | 보고서 내 개인정보 보존 | 실존 인물 이름·검색 발췌 무기한 보존(FR-471) | T-105, T-603 | 보존 정책(append-only 트리거와 충돌 시 별도 설계 필요) | 예 |
| L-9 | 웹 검색 발췌 저장 | 제목·URL·발췌 ≤ 300자 저장(FR-421) | T-303 | 발췌 길이 상수 | 예 |
| L-10 | 증빙 효력(타임스탬프 인증 등) | 해시 체인·매니페스트(D-87·D-88) | T-602, T-603 | 외부 타임스탬프 연동은 2단계 후보(B-08) | 아니오 |

### 7.2 외부 확인(법률 외)

| ID | 확인 사항 | 현재 명세 값 | 확인 시점·방법 | 미확인 시 기본 동작 | 영향받는 작업 |
|---|---|---|---|---|---|
| X-01 | Claude API 가격표 | `pricing.ts` 2026-10-06 기준 값(D-126) | T-201 착수 시 + 출시 전(T-613), Anthropic 공식 가격 페이지 | 기존 값 사용, 비용 표시에 `pricingVersion` 노출 | T-201, T-604 |
| X-02 | 웹 검색 서버 도구 버전·한도 | `web_search_20260209`, max_uses 1(D-132) | T-303 착수 시, API 문서 | 도구 호출 실패는 `CHECK_INCOMPLETE`로 처리(보고서 0건) | T-303 |
| X-03 | 모델 ID·서버 측 대체 모델 기능 | `claude-opus-5-5`/`claude-sonnet-5-5`/`claude-haiku-5-5`(D-16), `fallbacks: "default"`(D-131) | T-201 착수 시, API 문서 | `LLM_REFUSAL_FALLBACK=off`로 운영 | T-201 |
| X-04 | Claude API 데이터 보존·학습 사용 정책(외부 전송 고지 문구 근거) | 12-nfr 9.1 전송 범위 표 | T-210 착수 시, Anthropic 상용 약관 | 고지 문구에 "공급자 약관에 따름"과 약관 링크만 표시 | T-210(2027-01-01 확인, 학습 미사용 문장 + 약관 링크 반영, D-731) |
| X-05 | 임베딩 모델 라이선스(`Xenova/multilingual-e5-small`) | 로컬 기본 구현(D-22) | T-209 착수 시, 모델 카드 | 라이선스가 상용 사용을 막으면 Voyage 구현으로 기본값 전환 결정 필요 | T-209 |
| X-06 | 입력 필터 사전(`lexicon.ko.json`) 300항목의 출처 | 10 9장 선정 절차 | T-301 착수 시 | 공개 정보(작가명·작품명)만 수록, 설명 문구 미수록 | T-301 |

### 7.3 운영 후 재검토(출시 차단 아님)
| 항목 | 조건 | 근거 |
|---|---|---|
| KPI 목표치 재조정 | MVP 운영 4주 후 | D-20 |
| J1 작업 타임아웃 상향 | 운영 `JOB_TIMEOUT` 비율 > 1%(7일) | D-165 |
| 마지막 확정 회차 잠금 해제 | 운영 중 확정 후 오류 수정 요청이 반복될 때 | D-69 |

---

## 8. 2단계 백로그

MVP 범위 밖(00-overview 5.1 "2단계")이며 M6 이후에 착수한다. MVP에서 미리 해 둔 연결 지점만 적는다(00 5.2 규칙: 그 이상 미리 만들지 않는다).

| ID | 항목 | 출처 | MVP에서 준비된 연결 지점 | 착수 전 선행 조건 | 예상 규모(작업 수 × 규모) |
|---|---|---|---|---|---|
| B-01 | 외부 표절 검사 API 연동 | 00 5.1, D-08, 06 14.2 | `PlagiarismChecker` 인터페이스·`none` 구현·`PLAGIARISM_PROVIDER`(T-309) | 공급자 선정·계약, 원고 외부 전송 고지 갱신(NFR-801) | 2 × M |
| B-02 | 사람 수정 비율 추적(산출·표시) | 00 5.1, D-14, FR-490 | 모든 버전의 `created_by`·`source`·원문(T-205·T-406), jsdiff(T-213) | L-3 답변 | 2 × M |
| B-03 | 문단 단위 부분 재생성 | 00 5.1, D-12 | 비트 구간 단위 재생성 구조(D-61, T-404) | 구간 안 문단 좌표 설계(본문 버전 형식 확장) | 2 × L |
| B-04 | 여러 버전 비교(3개 이상) | 00 5.1, D-13 | 두 버전 diff Web Worker(T-213) | 화면 설계(11 개정) | 1 × L |
| B-05 | 원고 내보내기(txt/docx/플랫폼 양식) + AI 표기 | 00 5.1, 06 14.2 | 확정본 `episode_versions.body`(D-97) | L-2 답변 | 2 × M |
| B-06 | 검토 기록 Markdown 내보내기 | D-88, 06 14.2 | JSON·CSV 매니페스트 형식(T-602) | 없음 | 1 × S |
| B-07 | 생성 중 원고 스트리밍 미리보기 | D-154 | SSE `outputChars` 진행 이벤트(T-110) | SSE 페이로드 정책(08 5.2 원고 미포함) 개정 | 1 × M |
| B-08 | 외부 타임스탬프 인증 연동 | L-10 | `report_hash` 체인(T-207) | L-10 답변 | 1 × M |
| B-09 | 입력 필터 사용자 사전 계층 | 06 14.2 | 시스템 사전 `lexicon.ko.json`(T-301) | 없음 | 1 × M |

---

## 9. 추적 표

### 9.1 MVP FR → 작업(Step 4~7, 122개)

| FR | 작업 | FR | 작업 | FR | 작업 | FR | 작업 |
|---|---|---|---|---|---|---|---|
| FR-101 | T-203, T-210 | FR-201 | T-402, T-410 | FR-301 | T-501 | FR-401 | T-207, T-307 |
| FR-102 | T-203 | FR-202 | T-402 | FR-302 | T-501 | FR-402 | T-207 |
| FR-103 | T-203 | FR-203 | T-401 | FR-303 | T-501 | FR-403 | T-207 |
| FR-104 | T-203, T-210 | FR-204 | T-411 | FR-304 | T-501 | FR-410 | T-301 |
| FR-105 | T-203 | FR-210 | T-403 | FR-310 | T-502 | FR-411 | T-301 |
| FR-106 | T-203, T-211 | FR-211 | T-403 | FR-311 | T-502 | FR-412 | T-302 |
| FR-107 | T-203 | FR-212 | T-403 | FR-320 | T-502 | FR-413 | T-202 |
| FR-108 | T-203, T-210 | FR-213 | T-403 | FR-321 | T-501 | FR-420 | T-303 |
| FR-110 | T-205 | FR-220 | T-404 | FR-322 | T-502 | FR-421 | T-303 |
| FR-111 | T-205 | FR-221 | T-404 | FR-330 | T-502 | FR-430 | T-304 |
| FR-112 | T-205 | FR-222 | T-103, T-404 | FR-331 | T-503 | FR-440 | T-305 |
| FR-113 | T-205 | FR-223 | T-404 | FR-332 | T-503 | FR-441 | T-305 |
| FR-114 | T-205 | FR-230 | T-405 | FR-340 | T-503 | FR-442 | T-305, T-601 |
| FR-115 | T-205 | FR-231 | T-404 | FR-341 | T-504 | FR-450 | T-306 |
| FR-116 | T-205 | FR-232 | T-404 | FR-342 | T-504 | FR-451 | T-306 |
| FR-120 | T-204 | FR-233 | T-405 | FR-343 | T-503 | FR-460 | T-207 |
| FR-121 | T-206 | FR-234 | T-405 | FR-350 | T-503 | FR-461 | T-208, T-407 |
| FR-122 | T-206 | FR-235 | T-405 | FR-351 | T-506 | FR-462 | T-307 |
| FR-123 | T-206, T-212 | FR-240 | T-406 | FR-352 | T-506 | FR-470 | T-104, T-207 |
| FR-124 | T-205 | FR-241 | T-404 | FR-360 | T-505 | FR-471 | T-105, T-207, T-603 |
| FR-125 | T-102, T-205 | FR-242 | T-404 | FR-361 | T-505 | FR-472 | T-308 |
| FR-126 | T-205, T-212 | FR-243 | T-403 | FR-362 | T-505 | FR-480 | T-601 |
| FR-127 | T-207 | FR-244 | T-406 | FR-370 | T-101, T-205, T-213 | FR-481 | T-602 |
| FR-128 | T-207 | FR-245 | T-406 | FR-371 | T-213 | FR-490 | T-205, T-601 |
| FR-130 | T-208 | FR-250 | T-407 | FR-372 | T-213 | FR-491 | T-308, T-601 |
| FR-131 | T-208 | FR-251 | T-401 | FR-373 | T-213, T-506 | FR-492 | T-309 |
| FR-132 | T-208 | FR-252 | T-407 | | | | |
| FR-140 | T-204 | FR-253 | T-407 | | | | |
| FR-141 | T-204, T-211 | FR-254 | T-407 | | | | |
| FR-142 | T-204, T-207 | FR-260 | T-408 | | | | |
| FR-143 | T-503 | FR-261 | T-408 | | | | |
| FR-150 | T-211 | FR-262 | T-408 | | | | |
| FR-151 | T-204, T-211 | FR-270 | T-409 | | | | |
| FR-152 | T-212 | FR-271 | T-503, T-410, T-506 | | | | |
| FR-160 | T-208 | | | | | | |
| FR-161 | T-208, T-408 | | | | | | |

FR 수: FR-1xx 36 + FR-2xx 34 + FR-3xx 26 + FR-4xx 26 = **122**(13 DoD-01과 같다). 매핑되지 않은 FR 0개.

### 9.2 NFR → 작업(55개)

| NFR | 작업 | NFR | 작업 | NFR | 작업 |
|---|---|---|---|---|---|
| NFR-101 | T-609 | NFR-301 | T-201 | NFR-501 | T-105 |
| NFR-102 | T-609, T-610 | NFR-302 | T-201(측정 로그), 운영 | NFR-502 | T-105 |
| NFR-103 | T-608, T-609 | NFR-303 | T-109 | NFR-503 | T-603 |
| NFR-104 | T-609 | NFR-304 | T-109 | NFR-504 | T-105 |
| NFR-105 | T-404(측정 로그), 운영 | NFR-305 | T-006, T-109 | NFR-505 | T-002, T-609 |
| NFR-106 | T-405(측정 로그), 운영 | NFR-306 | T-612 | NFR-506 | T-612 |
| NFR-107 | T-405(측정 로그), 운영 | NFR-307 | T-611 | NFR-601 | T-004 |
| NFR-108 | T-206(측정 로그), 운영 | NFR-401 | T-106, T-107 | NFR-602 | T-004, T-606 |
| NFR-109 | T-110, T-609 | NFR-402 | T-106 | NFR-603 | T-201 |
| NFR-110 | T-603, T-609, T-610 | NFR-403 | T-106 | NFR-604 | T-611, T-609 |
| NFR-111 | T-213, T-609 | NFR-404 | T-003, T-008, T-606 | NFR-701 | T-006, T-605 |
| NFR-112 | T-305, T-609 | NFR-405 | T-107, T-203, T-606 | NFR-702 | T-605 |
| NFR-201 | T-412(측정 보조), 운영 | NFR-406 | T-107 | NFR-703 | T-604, T-609 |
| NFR-202 | T-206(측정 로그), 운영 | NFR-407 | T-301, T-310, T-606 | NFR-704 | T-605 |
| NFR-203 | T-604 | NFR-408 | T-001, T-008 | NFR-801 | T-210 |
| NFR-204 | T-201 | NFR-409 | T-108 | NFR-802 | T-209, T-303 |
| NFR-205 | T-201 | | | NFR-803 | T-002, T-602, T-611 |
| NFR-206 | T-604, T-609 | | | NFR-901 | T-102, T-103, T-104, T-108 |
| NFR-207 | T-604 | | | NFR-902 | T-110, T-611 |
| | | | | NFR-903 | T-609 |

- "운영"은 검증 시점이 "운영"뿐인 NFR(12-nfr 0.4)로, 작업은 측정에 필요한 로그·SQL을 남기는 데까지이고 합격 판정은 출시 후 운영 데이터로 한다.

### 9.3 DoD → 작업(13 5장)

| DoD | 작업 | DoD | 작업 | DoD | 작업 |
|---|---|---|---|---|---|
| DoD-01 | T-607 | DoD-07 | T-307 | DoD-13 | T-608 |
| DoD-02 | T-607 | DoD-08 | T-105, T-603 | DoD-14 | T-008 |
| DoD-03 | T-607, T-613(MT-01) | DoD-09 | T-601 | DoD-15 | T-606 |
| DoD-04 | T-608, T-613(실제 API 스모크) | DoD-10 | T-609 | DoD-16 | T-612 |
| DoD-05 | T-607 | DoD-11 | T-101 | DoD-17 | T-605, T-613(MT-03) |
| DoD-06 | T-105, T-208 | DoD-12 | T-101(메시지 카탈로그 검사) | DoD-18 | T-011, T-611, T-612, T-613(MT-05) |

### 9.4 spec-plan Step 16 "포함할 내용" → 위치

| 포함할 내용 | 위치 |
|---|---|
| 마일스톤(M0 저장소·인프라 → M1 데이터 모델·인증 → M2 문서 파이프라인 → M3 저작권 게이트 → M4 회차 루프 → M5 회차 조정 → M6 검토 기록·마감) | 1장 |
| 마일스톤별 작업 목록(작업 ID, 제목, 관련 FR/NFR, 선행 작업, 완료 조건, 예상 규모) | 2.3, 3.1~3.6 |
| 작업 의존 그래프와 병렬화 가능 구간 | 4.1~4.4 |
| 2단계 백로그(외부 표절 API, 사람 수정 비율, 문단 단위 재생성, 다중 버전 비교, 원고 내보내기) | 8장 B-01~B-05(+ B-06~B-09) |
| 리스크 목록과 완화책(LLM 품질 편차, 비용, 저작권 검사 오탐/미탐, 법률 검토 지연) | 6장 RK-01~RK-04(+ RK-05~RK-08) |
| 법률 검토·외부 확인이 필요한 미결 사항 목록 | 7장 |

---

## 부록 A. 의존 문서 인계 항목 → 이 문서 위치

| 인계 출처 | 인계 내용 | 이 문서 위치 |
|---|---|---|
| 01 4장·7.9 | `task/` 작업 형식, 작업 ID를 브랜치·커밋 `Refs:`에 사용 | 0장, 5장 |
| 12-nfr 11장 | 측정 스크립트·백업 스크립트·운영 문서(`docs/ops/*`) 작업, NFR-110 결과에 따른 C-06 조건부 작업 | T-609, T-612, T-611, T-610 |
| 13 7장 | DoD-01~18을 마일스톤 종료 조건으로 사용, `docs/release-checklist.md` 작성 작업 | 1장 종료 조건, 9.3, T-613 |
| 14 9.3·11장 | CI 단계 추가 시점, 수동 시험 MT-01~05, NFR 측정 16종 | T-008·T-202·T-607, T-613, T-609 |
| 00 8.1 | `spec/15-roadmap-tasks.md` = 마일스톤·`task/` 작업 단위 | 이 문서 |

## 부록 B. 명세 개정 인계 항목(T-010 대상)

Step 9~15 문서가 "개정 인계"로 남긴 항목 중 아직 원 문서에 반영되지 않은 것이다. T-010이 아래를 모두 반영해야 M1 스키마 작업(T-101)이 시작된다.

> T-010에서 23개 모두 반영 완료(D-234). 출처 문서의 "후속 문서 인계" 표는 작성 당시 기록으로 두고 고치지 않았다(D-232).

| # | 대상 문서 | 반영 내용 | 출처 | 반영 확인(grep 대상 문자열) |
|---|---|---|---|---|
| 1 | 01 9장 | 09 13장 환경 변수 9개 추가 | 09 16장 | `EPISODE_CONTEXT_MAX_INPUT_TOKENS` |
| 2 | 01 9장 | `LLM_MONTHLY_BUDGET_USD`·`COST_ALERT_JOB_USD`·`ALERT_WEBHOOK_URL`·`DATABASE_MIGRATION_URL`·`NFR_MEASURE` | 12-nfr 11장 | `DATABASE_MIGRATION_URL` |
| 3 | 01 6.2 | `LlmClient` 인터페이스를 09 12.1로 교체 | 09 16장, D-132 | `countTokens` |
| 4 | 01 7.3 | `GoneError`(410) | 08 9.2, D-112 | `GoneError` |
| 5 | 01 4장 | `json-types.ts`, 07 12.1 스키마 파일 배치 | 07 14.2 | `json-types.ts` |
| 6 | 01 4장 | `[projectId]/layout.tsx`, `reviews/[reportId]`, `plan-revisions/[revisionId]`, `src/lib/query/`, `labels.ts`, `offsets.ts`, `diff.worker.ts`, UI 의존성 7종 | 11 14.2 | `diff.worker.ts` |
| 7 | 01 7.5 | redact에 `*.webhookUrl` | 12-nfr 11장 | `webhookUrl` |
| 8 | 01 7.7 | append-only 목록을 07 1.3 분류로 교체(`plan_revisions` 제한 갱신) | 07 14.2, D-94 | `제한 갱신` |
| 9 | 01 2.4 | `maintenance` 큐에 `embedding_index`·`text_index` 명시 | 07 14.2 | `embedding_index` |
| 10 | 01 7.10 | CI에 gitleaks·`pnpm audit`·번들 비밀값 검사(14 9.3 순서) | 12-nfr 11장, 14 9.3 | `gitleaks` |
| 11 | 01 8.1·8.3 | `init.sql` DB 계정 분리·`pg_stat_statements`·`log_statement=ddl`(이 문서 2.2), 운영 포트 비공개·`restart: unless-stopped` | 12-nfr 11장, D-171·D-174 | `nowrite_app` |
| 12 | 02 7.2 | TP-03 가드 ⑥ "④⑤ status ∈ {approved, stale}" | 05, D-74 | `PLAN_REVISION_PREREQUISITE` |
| 13 | 00 3.2 | KPI-6 MVP 정의 변경 | 05 11장, D-80 | `evidence` |
| 14 | 05 AC-350-1 | 갱신 허용 컬럼에 `model`·`input_filter_result`·`failed_at` | 07 14.2 | `failed_at` |
| 15 | 06 FR-470 | `engine.promptVersions`에 `genreTemplate` 키 | 10 12장 | `genreTemplate` |
| 16 | 06 FR-442 | 요청 필드명 `textWarnChars`·`textBlockChars` | 08 9.2, D-112 | `textWarnChars` |
| 17 | 07 5.24 | `jobs.usage` 확장 필드, `jobs.result.notes` | 09 16장, 10 12장, D-126·D-137 | `cacheWrite1hTokens` |
| 18 | 07 5.3 | `projects.input_filter_dismissed_report_id` | 11 14.2, D-156 | `input_filter_dismissed_report_id` |
| 19 | 08 6.3 | 작업 오류 코드 `INTERNAL`, `JobSucceeded.result.skipped` | 09 16장, D-133 | `INTERNAL` |
| 20 | 08 2장·3장 | P-09 입력 필터 숨기기, `approvalImpact`·`structureWarningCount`·버전 `instruction`·`JobSummary.mode`·`EpisodeRow.nextAction` | 11 14.2, D-156·D-157 | `P-09` |
| 21 | 08 2장·6.1 | `GET /api/usage/summary`·`GET /api/ops/metrics`·프로젝트 `usage`, A-04 `worker` 필드, `413 PAYLOAD_TOO_LARGE` | 12-nfr 11장, D-167·D-172 | `PAYLOAD_TOO_LARGE` |
| 22 | 09 8.2·5장 | 심사·경량 `max_tokens`(D-148), reconciler 일정 4종·하트비트 15초·`cost.job_exceeded` | 10 12장, 12-nfr 11장 | `cost.job_exceeded` |
| 23 | 10 10.3·11 화면 | 인젝션 회귀 결과 첨부 규칙, `/usage` 화면·월 예산·워커 배너·데이터 처리 섹션 | 12-nfr 11장 | `test:llm-injection` |

---

## 부록 C. 이 문서의 결정(decisions.md)

| 번호 | 내용 |
|---|---|
| D-187 | 문서 승인에 저작권 보고서가 필요하므로 검사 골격(J5·집계·보고서·승인 게이트)은 M2(T-207)에 두고, 검사 항목 6종은 M3에서 구현한다. M2 테스트는 팩토리 주입 `FakeCopyrightItem`(환경 변수 없음, D-180 방식)으로 하고 T-307에서 운영 레지스트리의 fake를 제거한다 |
| D-188 | 작업 ID `T-<마일스톤><2자리>`, 규모 S=1·M=3·L=5작업일(5일 초과 금지), 작업 파일 `task/<상태>/<ID>-<설명>.md` + YAML 머리글, `backlog→open`은 선행 작업 전부 `close` 시 |
| D-189 | 로컬 DB 계정 `nowrite_owner`/`nowrite_app`(비밀번호 = 계정명, 로컬 전용)을 `init.sql`에서 만들고 Postgres를 `shared_preload_libraries=pg_stat_statements`·`log_statement=ddl`로 띄운다. 통합 테스트의 owner 접속은 `DATABASE_MIGRATION_URL`을 재사용(새 환경 변수 없음) |
| D-190 | Step 9~15의 명세 개정 인계 23건은 M0 작업 T-010으로 묶어 코드 착수(T-101) 전에 반영한다 |
| D-191 | Next.js 스캐폴드는 `spec/`·`task/`와의 충돌을 피하려고 임시 디렉터리에 만든 뒤 `rsync`로 옮긴다 |

---

## 10. 자기 검증 결과

| 검증 기준(spec-plan Step 16) | 결과 | 근거 |
|---|---|---|
| Step 4~7의 모든 MVP FR이 최소 하나의 작업에 매핑된다 | 충족 | 9.1 표에 FR 122개(03: 36, 04: 34, 05: 26, 06: 26) 전부와 담당 작업이 있다. 각 작업 행의 "관련 FR/NFR" 열과 9.1이 일치하도록 대조했다 |
| 모든 작업에 선행 작업과 확인 가능한 완료 조건이 있다 | 충족 | 76개 작업 전부 "선행 작업" 열이 채워져 있다(선행이 없는 T-001·T-002·T-010은 "없음"으로 명시). 완료 조건은 명령 종료 코드·테스트 ID(GWT/AC/CF/EC)·SQL·grep·측정값으로만 적었고, 0.1 공통 완료 조건을 추가했다. 선행 작업 참조는 모두 존재하는 ID이며 순환이 없다(4.3 임계 경로 계산으로 확인) |
| 첫 마일스톤(M0)만 보고도 빈 저장소에서 개발 환경을 셋업할 수 있다 | 충족 | 2.1이 도구 설치 → 스캐폴드 → 설정 파일 → 인프라 → 환경 변수 → 마이그레이션 → 웹·워커 실행 → 테스트 → CI 순서의 명령과 단계별 확인 방법을 담고, 2.2가 01 8.1에 없던 DB 계정 분리·확장·로컬 접속 문자열을 구체 값으로 준다. 나머지 파일 내용은 01 4장·7장·8장·9장의 절 번호로 연결했다 |
| spec-plan "포함할 내용" 전부 | 충족 | 9.4 표 |
| 의존 문서와 모순 없음 | 충족 | 마일스톤 순서·이름은 spec-plan 그대로. 스택·스크립트·CI 순서·환경 변수·디렉터리는 01·14를 따르고 새 동작 규칙·상태·에러 코드·환경 변수를 만들지 않았다. M2/M3 경계는 D-187로, 로컬 DB 계정 값은 D-189로 기록했다(12-nfr D-174를 구체화한 것). 작업 종류·엔드포인트·화면 ID는 08·09·11의 ID를 그대로 썼다 |
