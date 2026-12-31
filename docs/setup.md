# 개발 환경 설정

새 개발자가 이 문서만 보고 NoWrite 로컬 개발 환경을 세우는 런북이다. MVP 출시 판정 DoD-18(13 5장)의 설치 항목 증빙으로도 쓴다.

- 예상 소요: 60분 이내(Docker 이미지와 Playwright 브라우저 다운로드 시간 포함)
- 지원 OS: Linux, macOS, Windows(WSL2 안에서 실행)
- 원본 명세: `spec/15-roadmap-tasks.md` 2.1·2.2(셋업 절차), `spec/01-architecture.md` 8장(로컬 개발 환경)·9장(환경 변수). 이 문서와 명세가 다르면 명세가 우선이다.
- 각 단계는 "명령"과 "확인"으로 나뉜다. **확인이 실패하면 다음 단계로 가지 말고 [문제 해결](#문제-해결)을 본다.**

## 목차

- [0. 준비물](#0-준비물)
- [1단계. Node.js·pnpm·Docker 설치](#1단계-nodejspnpmdocker-설치)
- [2단계. 저장소 클론](#2단계-저장소-클론)
- [3단계. 의존성 설치](#3단계-의존성-설치)
- [4단계. 정적 검사](#4단계-정적-검사)
- [5단계. 로컬 인프라 기동](#5단계-로컬-인프라-기동)
- [6단계. 환경 변수](#6단계-환경-변수)
- [7단계. DB 마이그레이션](#7단계-db-마이그레이션)
- [8단계. 웹 서버](#8단계-웹-서버)
- [9단계. 워커](#9단계-워커)
- [10단계. 테스트](#10단계-테스트)
- [`.env` 항목](#env-항목)
- [API 키 없이 실행](#api-키-없이-실행)
- [실제 공급자로 바꾸기](#실제-공급자로-바꾸기)
- [문제 해결](#문제-해결)
- [다음 단계](#다음-단계)

## 0. 준비물

| 항목        | 내용                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Git         | 2.x 이상                                                                                           |
| Docker      | Docker Engine + Compose v2 플러그인(`docker compose`). macOS·Windows는 Docker Desktop을 써도 된다. |
| 디스크 여유 | 약 2GB 이상(PostgreSQL·Redis 이미지, `node_modules`, Playwright Chromium 합계 대략값)              |
| 사용 포트   | `3000`(웹 `pnpm dev`), `3100`(E2E 웹 서버), `5432`(PostgreSQL), `6379`(Redis)                      |
| 인터넷 연결 | npm 패키지·Docker 이미지·Playwright 브라우저 다운로드                                              |

포트가 이미 쓰이고 있으면 [문제 해결](#문제-해결)의 포트 충돌 항목을 먼저 본다.

## 1단계. Node.js·pnpm·Docker 설치

Node.js 버전은 `.nvmrc`(`24`), pnpm 버전은 `package.json`의 `packageManager`(`pnpm@10.34.10`)를 따른다.

**명령**

1. nvm을 설치한다: <https://github.com/nvm-sh/nvm#installing-and-updating>
2. Node.js 24를 설치하고 쓴다. 저장소를 클론한 뒤(2단계)에는 저장소 루트에서 `nvm use`만 실행하면 `.nvmrc`를 따른다.

   ```bash
   nvm install 24 && nvm use 24
   ```

3. corepack으로 pnpm을 활성화한다. 버전은 `packageManager`와 같게 고정한다.

   ```bash
   corepack enable && corepack prepare pnpm@10.34.10 --activate
   ```

4. Docker를 설치한다.
   - Linux: Docker Engine <https://docs.docker.com/engine/install/> + Compose 플러그인 <https://docs.docker.com/compose/install/linux/>
   - macOS·Windows(WSL2): Docker Desktop <https://docs.docker.com/desktop/>
5. Linux에서는 `sudo` 없이 `docker`를 쓰도록 현재 사용자를 `docker` 그룹에 넣고, 로그아웃 후 다시 로그인한다.

   ```bash
   sudo usermod -aG docker "$USER"
   ```

**확인**

```bash
node -v                    # v24.*
pnpm -v                    # 10.*
docker compose version     # Docker Compose version v2 이상(v2.x·v5.x 등)
docker run --rm hello-world   # "Hello from Docker!" 출력 후 종료 코드 0
```

## 2단계. 저장소 클론

Next.js 스캐폴드(15 2.1-2단계)는 이미 저장소에 들어 있다. 클론하는 개발자는 `create-next-app`을 실행하지 않는다.

**명령**

```bash
git clone https://github.com/hglim74/nowrite.git
cd nowrite
nvm use   # .nvmrc(24)를 따른다
```

**확인**

```bash
ls package.json next.config.ts src/app/page.tsx   # 세 파일이 모두 보인다
ls -d spec task                                    # 명세·작업 디렉터리가 보인다
node -v                                            # v24.*
```

## 3단계. 의존성 설치

`pnpm-lock.yaml`로 버전을 고정하고, `.npmrc`의 `save-exact=true`로 새 의존성도 정확한 버전으로 저장한다. `prepare` 스크립트가 husky Git 훅(`.husky/pre-commit` → `lint-staged`)을 설치한다.

**명령**

```bash
pnpm install
```

**확인**

```bash
echo $?                      # 0
git status --short           # 출력 없음(pnpm-lock.yaml이 바뀌지 않음)
git config core.hooksPath    # .husky/_
```

설치 끝에 `Ignored build scripts: esbuild…, msgpackr-extract…` 안내가 나와도 정상이다. 빌드 스크립트 없이도 개발·테스트가 돈다. `pnpm approve-builds`는 실행하지 않는다(lockfile·설정이 바뀐다).

`pnpm-lock.yaml`이 바뀌었다면 pnpm 버전이 다른 것이다. 바뀐 lockfile은 커밋하지 말고 [문제 해결](#문제-해결)의 pnpm 버전 항목을 본다.

## 4단계. 정적 검사

CI의 정적 검사와 같은 명령이다. 이 단계는 Docker나 `.env` 없이 돈다.

**명령**

```bash
pnpm typecheck && pnpm lint && pnpm format:check
```

**확인**

- 세 명령이 모두 끝나고 종료 코드가 0이다(`echo $?` → `0`).
- `pnpm lint`는 경고도 실패로 본다(`--max-warnings 0`).

선택: 레이어 의존 규칙 검사도 돌려 볼 수 있다. CI에서도 실행한다.

```bash
pnpm lint:deps
```

선택: 프롬프트 파일(`src/server/llm/prompts/**` 등)을 바꿨다면 CI 6단계와 같은 버전 검사도 돌린다. `origin/main`과 비교하므로 커밋한 뒤에 실행한다. 감시 경로가 바뀌었는데 `PROMPT_VERSION`을 올리지 않았으면 종료 코드 1이다(spec 10 10.1).

```bash
pnpm check:prompt-version --base origin/main
```

## 5단계. 로컬 인프라 기동

`docker-compose.yml`은 PostgreSQL 17 + pgvector(`pgvector/pgvector:pg17`, 포트 `5432`)와 Redis 7.4(`redis:7.4-alpine`, 포트 `6379`)를 띄운다. 둘 다 healthcheck가 있다. PostgreSQL은 볼륨을 처음 만들 때 `docker/postgres/init.sql`을 실행해 계정을 나누고(`nowrite_owner`는 DDL·마이그레이션, `nowrite_app`은 웹·워커 DML), 테스트 DB `nowrite_test`와 확장(`vector`, `pg_stat_statements`)을 만든다.

호스트에 `psql`·`redis-cli`가 없어도 되도록 확인 명령은 컨테이너 안에서 실행한다.

**명령**

```bash
docker compose up -d --wait   # 두 서비스가 healthy가 될 때까지 기다린다
```

`--wait`를 지원하지 않는 Compose라면 `docker compose up -d` 뒤 `docker compose ps`로 상태를 본다.

**확인**

```bash
docker compose ps --format '{{.Service}} {{.Health}}'
# postgres healthy
# redis healthy

# 계정 분리: 앱 계정은 테이블을 만들 수 없다
docker compose exec -T postgres psql -U nowrite_app -d nowrite -c "CREATE TABLE setup_check(id int)"
# ERROR:  permission denied for schema public  (종료 코드 1이 정상)

# 확장: 기본 plpgsql과 함께 vector, pg_stat_statements가 보인다
docker compose exec -T postgres psql -U nowrite -d nowrite -tA -c "SELECT extname FROM pg_extension ORDER BY 1"

docker compose exec -T redis redis-cli ping   # PONG
```

> **주의**: `init.sql`은 PostgreSQL 볼륨(`pgdata`)을 **처음 만들 때 한 번만** 실행된다. `role "nowrite_app" does not exist`가 나거나 `init.sql`을 고쳤다면 [문제 해결](#문제-해결)의 `init.sql` 재실행 항목을 본다.

## 6단계. 환경 변수

`.env.example`은 그대로 복사하면 바로 시작할 수 있게 채워져 있다. LLM·웹 검색은 `fake`, 표절 검사는 `none`이라 API 키가 없어도 된다. 변수별 설명은 [`.env` 항목](#env-항목)을 본다.

**명령**

```bash
cp .env.example .env
```

5단계에서 포트를 바꿨다면([문제 해결](#문제-해결)의 포트 충돌 항목) `.env`의 DB URL 3개와 `REDIS_URL` 포트도 같이 고친다.

**확인**

앱이 시작할 때와 같은 검증(`src/server/config/env.ts`)을 직접 실행한다.

```bash
pnpm tsx -e "import('./src/server/config/env.ts')"
echo $?   # 0, 출력 없음
```

검증이 실패하면 변수 이름과 사유만 출력하고 종료 코드 1로 끝난다. 예를 들어 `.env`의 `DATABASE_URL=` 값을 비우고 위 명령을 실행하면 다음처럼 나온다(확인 뒤 값을 되돌린다).

```text
[env] 환경 변수 검증 실패
- DATABASE_URL: 필수 값이 없습니다
```

`.env`는 셸에 없는 변수만 채운다. 셸에서 이미 `export`한 값이 있으면 그 값이 `.env`보다 우선한다. `.env`를 고쳤는데 반영되지 않으면 `env | grep -E 'DATABASE|REDIS|PROVIDER'`로 셸 값을 확인한다.

## 7단계. DB 마이그레이션

`drizzle-kit migrate`가 `src/db/migrations/`의 SQL을 순서대로 적용한다. 접속은 DDL 권한이 있는 `DATABASE_MIGRATION_URL`(`nowrite_owner`)을 쓰고, 적용 기록은 `drizzle.__drizzle_migrations` 테이블에 남는다.

**명령**

```bash
pnpm db:migrate
```

**확인**

```bash
echo $?          # 0, 마지막 줄에 "migrations applied successfully!"
pnpm db:migrate  # 다시 실행해도 종료 코드 0(이미 적용한 마이그레이션은 건너뛴다)

# 적용 기록: src/db/migrations/*.sql 파일 수와 같다
docker compose exec -T postgres psql -U nowrite_owner -d nowrite -tA -c "SELECT count(*) FROM drizzle.__drizzle_migrations"
ls src/db/migrations/*.sql | wc -l
```

## 8단계. 웹 서버

터미널 1에서 Next.js 개발 서버를 띄운다. 이 터미널은 9·10단계 동안 그대로 둔다.

**명령**

```bash
pnpm dev   # http://localhost:3000
```

**확인**

다른 터미널에서 헬스체크(`GET /api/health`)를 부른다.

```bash
curl -s -w '\n%{http_code}\n' localhost:3000/api/health
```

워커를 띄우기 전에는 워커 하트비트가 없어서 `status`가 `degraded`, `worker`가 `missing`이다. 상태 코드는 200이다.

```text
{"status":"degraded","db":true,"redis":true,"worker":"missing","workerHeartbeatAt":null,"version":"0.1.0+<커밋>"}
200
```

`db`와 `redis`가 둘 다 `true`이면 이 단계는 통과다. 둘 중 하나라도 실패하면 503이 나온다. 5단계 컨테이너 상태와 6단계 `.env` 접속값을 다시 본다.

## 9단계. 워커

터미널 2에서 작업 큐 워커를 띄운다. `tsx watch`로 실행하므로 코드를 고치면 다시 시작한다.

**명령**

```bash
pnpm dev:worker
```

**확인**

- 로그에 `event: "worker.started"`가 큐마다 한 번씩, 모두 3번(`queue: "generation"`, `"check"`, `"maintenance"`) 나온다. 개발 모드 로그는 pino-pretty 여러 줄 형식이라 메시지 `worker started` 아래에 `event`·`queue` 필드가 한 줄씩 붙는다.
- 워커 하트비트 키가 살아 있다. 워커는 15초마다 키를 쓰고 TTL은 45초다.

  ```bash
  docker compose exec -T redis redis-cli TTL nowrite:worker:heartbeat   # 1~45 사이 값
  ```

- 8단계 헬스체크를 다시 부르면 `status`와 `worker`가 둘 다 `ok`가 된다.

  ```text
  {"status":"ok","db":true,"redis":true,"worker":"ok","workerHeartbeatAt":"2026-…Z","version":"0.1.0+<커밋>"}
  200
  ```

- 터미널 2에서 `Ctrl+C`를 누르면 `worker.stopping` → `worker.stopped` 로그를 남기고 30초 안에 끝난다(진행 중인 작업이 없으면 바로 끝난다). `SIGTERM`도 같게 처리한다. 확인한 뒤 10단계 전에 `pnpm dev:worker`를 다시 띄워 둔다.

## 10단계. 테스트

단위 → 통합 → E2E 순서로 돌린다. 8·9단계의 `pnpm dev`·`pnpm dev:worker`는 꺼지 않아도 된다. E2E는 포트 `3100`, 복제 DB `nowrite_e2e`, Redis DB 14번을 쓰고 통합 테스트는 `nowrite_test_<번호>` DB와 `nowrite:test:<번호>:` 키 접두를 써서 개발 서버(포트 `3000`, Redis DB 0번 하트비트)와 겹치지 않는다(D-306). `pnpm build` 산출물(`.next/`)도 개발 서버 산출물(`.next/dev/`)과 따로 쓴다.

**명령**

```bash
pnpm test                # 단위(unit) 테스트. DB·Redis를 쓰지 않는다
pnpm test:integration    # 통합 테스트. 5단계 컨테이너와 7단계 마이그레이션이 필요하다

# E2E 선행 조건(처음 한 번). Linux는 시스템 라이브러리 설치에 sudo 비밀번호를 물을 수 있다.
pnpm exec playwright install --with-deps chromium
# E2E는 production 빌드(`pnpm start`·`pnpm start:worker`)를 띄우므로 코드를 바꿀 때마다 다시 빌드한다.
pnpm build
pnpm test:e2e
```

**확인**

- 세 테스트 명령 모두 종료 코드 0이고 요약에 실패 0, 건너뜀 0이다(`it.skip`·`test.fixme`·`.only`는 금지, 14 1.1-5).
- 테스트는 실제 LLM·웹 검색·임베딩을 부르지 않는다(14 1.1-1). 공급자 값은 셸 환경 변수만 보고 없으면 `fake`(표절 검사는 `none`)를 쓰며 `.env`의 공급자 값은 무시한다. 셸에 `fake`가 아닌 값이 있으면 테스트를 실행하기 전에 `[assert-fake] fake가 아닌 공급자: …`로 실패한다.

  ```bash
  LLM_PROVIDER=anthropic pnpm test   # [assert-fake] 오류로 즉시 실패하는 것이 정상
  ```

- 통합 테스트가 `permission denied to create database`로 실패하면 [문제 해결](#문제-해결)을 본다.

## `.env` 항목

처음 설정할 때 알아야 할 변수 묶음이다. 모든 변수의 형식·기본값·필수 여부는 `spec/01-architecture.md` 9장 표가 원본이다.

| 묶음         | 변수                                                                                               | 설명                                                                                                                                         |
| ------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 실행 모드    | `NODE_ENV`, `APP_BASE_URL`                                                                         | 개발은 `development`. 웹 포트를 바꾸면 `APP_BASE_URL`도 맞춘다.                                                                              |
| 데이터베이스 | `DATABASE_URL`, `DATABASE_MIGRATION_URL`, `TEST_DATABASE_URL`, `DATABASE_POOL_MAX`                 | 웹·워커는 `nowrite_app`(DML만), 마이그레이션은 `nowrite_owner`(DDL), 통합 테스트는 `nowrite_test` DB를 쓴다. 계정 분리는 5단계에서 확인한다. |
| Redis        | `REDIS_URL`                                                                                        | BullMQ 작업 큐와 워커 하트비트. 끝의 `/0`은 DB 번호다.                                                                                       |
| LLM          | `LLM_PROVIDER`, `ANTHROPIC_API_KEY`, `LLM_MODEL_GENERATION`, `LLM_MODEL_REVIEW`, `LLM_MODEL_LIGHT` | 기본 `fake`. `anthropic`이면 `ANTHROPIC_API_KEY`가 필수다.                                                                                   |
| 웹 검색      | `WEB_SEARCH_PROVIDER`, `WEB_SEARCH_MAX_RESULTS`                                                    | 기본 `fake`. `claude`이면 `ANTHROPIC_API_KEY`를 함께 쓴다.                                                                                   |
| 임베딩       | `EMBEDDING_PROVIDER`, `EMBEDDING_MODEL`, `VOYAGE_API_KEY`, `MODEL_CACHE_DIR`                       | 기본 `local`은 모델을 `MODEL_CACHE_DIR`(`./.model-cache`)에 내려받는다. `voyage`이면 `VOYAGE_API_KEY`가 필수, `fake`는 다운로드 없음.        |
| 저작권 검사  | `PLAGIARISM_PROVIDER`, `COPYRIGHT_TEXT_BLOCK_CHARS`, `COPYRIGHT_TEXT_WARN_CHARS`                   | 표절 검사는 `none`. 문장 일치 임계값은 `WARN < BLOCK`이어야 한다.                                                                            |
| 워커 동시성  | `WORKER_CONCURRENCY_GENERATION`, `WORKER_CONCURRENCY_CHECK`, `WORKER_CONCURRENCY_MAINTENANCE`      | 큐별 동시 처리 수. 개발에서는 기본값을 그대로 둔다.                                                                                          |
| 세션·로그    | `SESSION_TTL_HOURS`, `LOG_LEVEL`                                                                   | 로그 수준은 `debug`·`info`·`warn`·`error`.                                                                                                   |
| 비용·알림    | `LLM_MONTHLY_BUDGET_USD`, `COST_ALERT_JOB_USD`, `ALERT_WEBHOOK_URL`                                | 월 예산 `0`이면 한도를 끈다. 웹훅 URL은 비밀값이다.                                                                                          |

그 밖의 LLM 호출 세부값(`EPISODE_CONTEXT_MAX_INPUT_TOKENS` 등)은 개발에서 바꿀 일이 없으므로 `.env.example` 값을 그대로 둔다.

**비밀값**(`ANTHROPIC_API_KEY`, `VOYAGE_API_KEY`, `ALERT_WEBHOOK_URL`)은 `.env`에만 넣는다. `.env`는 `.gitignore`에 들어 있으며 절대 커밋하지 않는다(NFR-404). CI의 비밀 검사(gitleaks)도 실수로 커밋된 키를 잡는다.

## API 키 없이 실행

API 키가 없어도 웹·워커·테스트를 모두 돌릴 수 있다. `.env.example` 기본값은 다음과 같다.

| 공급자  | 기본값                     | 동작                                                                   |
| ------- | -------------------------- | ---------------------------------------------------------------------- |
| LLM     | `LLM_PROVIDER=fake`        | 미리 정한 응답을 돌려주는 fake 클라이언트. 외부 호출과 비용이 없다.    |
| 웹 검색 | `WEB_SEARCH_PROVIDER=fake` | 고정 검색 결과. 외부 호출이 없다.                                      |
| 표절    | `PLAGIARISM_PROVIDER=none` | 표절 검사를 하지 않는다.                                               |
| 임베딩  | `EMBEDDING_PROVIDER=local` | 키는 필요 없지만 처음 임베딩할 때 모델을 `.model-cache/`에 내려받는다. |

인터넷이 느리거나 모델 다운로드를 피하려면 `.env`에서 임베딩만 `fake`로 바꾼다(D-335). 이렇게 하면 외부 네트워크를 전혀 쓰지 않는다.

```bash
# .env
EMBEDDING_PROVIDER=fake
```

`LLM_PROVIDER`·`WEB_SEARCH_PROVIDER`·`EMBEDDING_PROVIDER` 줄은 지우지 말고 값만 바꾼다. 줄이 없으면 env 스키마 기본값인 실제 공급자(`anthropic`·`claude`·`local`)가 쓰여 키가 없다는 오류로 시작하지 못한다. 테스트는 `.env`와 상관없이 항상 fake만 쓴다(10단계).

## 실제 공급자로 바꾸기

실제 생성 품질을 볼 때만 바꾼다. 실제 호출은 비용이 들므로 `LLM_MONTHLY_BUDGET_USD`·`COST_ALERT_JOB_USD`도 함께 정한다. 변수의 형식과 기본값은 `spec/01-architecture.md` 9장이 원본이다.

```bash
# .env (예시. 키 값은 절대 커밋하지 않는다)
LLM_PROVIDER=anthropic
WEB_SEARCH_PROVIDER=claude
ANTHROPIC_API_KEY=<Anthropic 콘솔에서 발급한 키>

EMBEDDING_PROVIDER=local        # 또는 voyage
# VOYAGE_API_KEY=<voyage일 때만>
```

- `LLM_PROVIDER=anthropic`과 `WEB_SEARCH_PROVIDER=claude`는 같은 `ANTHROPIC_API_KEY`를 쓴다. 키가 비어 있으면 웹·워커가 변수 이름을 출력하고 시작하지 않는다.
- `EMBEDDING_PROVIDER=voyage`이면 `VOYAGE_API_KEY`가 필수다. `local`은 키 없이 `MODEL_CACHE_DIR`에 모델을 내려받는다.
- 바꾼 뒤에는 `pnpm dev`·`pnpm dev:worker`를 다시 시작한다. 셸에 실제 공급자 값을 `export`해 두면 테스트가 assert-fake로 실패하므로 `.env`에만 둔다.

## 문제 해결

항목마다 증상·원인·해결·확인 순서로 적는다. 해결한 뒤에는 막혔던 단계의 확인부터 다시 한다.

### 1. 포트 충돌(3000·3100·5432·6379)

- **증상**: `docker compose up`이 `Bind for 0.0.0.0:6379 failed: port is already allocated`로 실패하거나, `pnpm dev`가 다른 포트로 뜨거나, 테스트가 엉뚱한 Redis·DB에 붙는다.
- **원인**: 다른 프로젝트 컨테이너나 로컬에 설치한 PostgreSQL·Redis가 같은 호스트 포트를 쓴다.
- **해결**: 쓰고 있는 프로세스를 확인한다(macOS는 `lsof -nP -iTCP -sTCP:LISTEN`).

  ```bash
  ss -ltnp | grep -E ':(3000|3100|5432|6379)\b'
  ```

  남의 서비스를 멈출 수 없으면 저장소 루트에 `docker-compose.override.yml`을 만들어 호스트 포트만 바꾼다. 이 파일은 `.gitignore`에 들어 있어 커밋되지 않으며 `docker compose`가 자동으로 합친다.

  ```yaml
  # docker-compose.override.yml (커밋하지 않음)
  services:
    postgres:
      ports: !override
        - '5433:5432'
    redis:
      ports: !override
        - '6380:6379'
  ```

  `.env`의 `DATABASE_URL`·`DATABASE_MIGRATION_URL`·`TEST_DATABASE_URL` 포트를 `5433`으로, `REDIS_URL`을 `redis://localhost:6380/0`으로 고친 뒤 `docker compose up -d --wait`를 다시 실행한다. 셸에 `REDIS_URL` 등을 `export`해 두었다면 그 값이 `.env`보다 우선하므로 함께 고친다(6단계).

  웹 포트 3000이 쓰이고 있으면 `pnpm dev -p 3001`로 띄우고 `.env`의 `APP_BASE_URL`을 `http://localhost:3001`로 맞춘다. E2E 포트 3100은 로컬에서 이미 떠 있는 서버를 재사용하므로(`reuseExistingServer`) 3100을 쓰는 다른 프로세스를 먼저 끈다.

- **확인**: `docker compose ps`에서 바뀐 포트가 보이고 두 서비스가 `healthy`다. 8단계 health 응답에 `"db":true`, `"redis":true`가 있다.

### 2. pnpm 버전 불일치

- **증상**: `pnpm install`이 `ERR_PNPM_BAD_PM_VERSION`과 비슷한 메시지로 실패하거나, 설치 뒤 `git status`에 `pnpm-lock.yaml` 변경이 보인다.
- **원인**: corepack이 아닌 다른 경로(전역 `npm i -g pnpm`, Homebrew 등)로 설치한 pnpm이 PATH 앞에 있어 `packageManager`(`pnpm@10.34.10`)와 다른 버전이 실행된다.
- **해결**:

  ```bash
  which -a pnpm                 # corepack shim보다 앞선 pnpm이 있는지 본다
  corepack enable
  corepack prepare pnpm@10.34.10 --activate
  git checkout -- pnpm-lock.yaml   # 다른 버전이 바꾼 lockfile은 커밋하지 않고 되돌린다
  pnpm install
  ```

  전역 pnpm이 먼저 잡히면 지우거나(`npm rm -g pnpm`) PATH 순서를 바꾼다.

- **확인**: `pnpm -v`가 `10.34.10`이고, `pnpm install` 뒤 `git status --short`가 비어 있다.

### 3. Docker 권한·경로

- **증상**: `permission denied while trying to connect to the Docker daemon socket at unix:///var/run/docker.sock`, 또는 `docker: command not found`.
- **원인**: Linux에서 사용자가 `docker` 그룹에 없거나, 그룹 추가 뒤 다시 로그인하지 않았다. snap으로 설치한 Docker는 실행 파일이 `/snap/bin`에만 있어 셸 PATH에 없을 수 있다.
- **해결**:

  ```bash
  sudo usermod -aG docker "$USER"   # 추가한 뒤 로그아웃·로그인(또는 newgrp docker)
  export PATH="$PATH:/snap/bin"     # snap Docker이고 docker 명령을 찾지 못할 때
  ```

  `/snap/bin`은 PATH 뒤에 붙인다. 앞에 두면 `curl` 등 다른 snap 명령이 시스템 명령보다 먼저 잡힌다. snap Docker는 격리 때문에 `/tmp`처럼 홈 밖의 경로를 읽지 못해 `docker compose`가 `no configuration file provided: not found`로 실패한다. 저장소는 홈 디렉터리 아래에 클론한다.

  `sudo docker …`로 우회하지 않는다. root 소유 파일이 생겨 다음 단계가 꼬인다. rootless 모드는 <https://docs.docker.com/engine/security/rootless/>, Docker Desktop(macOS·Windows WSL2 통합)은 <https://docs.docker.com/desktop/>를 본다.

- **확인**: `id -nG`에 `docker`가 있고 `docker run --rm hello-world`가 sudo 없이 성공한다. 저장소 루트에서 `docker compose config --services`가 `postgres`·`redis`를 출력한다.

### 4. `.model-cache` 모델 다운로드 실패·지연

- **증상**: `EMBEDDING_PROVIDER=local`에서 워커가 처음 임베딩할 때 오래 멈추거나 네트워크·프록시 오류, 손상된 모델 파일 오류로 임베딩 작업이 실패한다(임베딩 어댑터가 들어온 T-209 이후).
- **원인**: 로컬 임베딩은 처음 쓸 때 `EMBEDDING_MODEL`(`Xenova/multilingual-e5-small`)을 `MODEL_CACHE_DIR`(`./.model-cache`)로 내려받는다. 오프라인·프록시 환경이거나 다운로드가 중간에 끊기면 실패하거나 캐시가 깨진다.
- **해결**: 개발에서 임베딩 품질이 필요 없으면 `.env`에서 `EMBEDDING_PROVIDER=fake`로 바꾼다([API 키 없이 실행](#api-키-없이-실행)). 로컬 모델이 필요하면 깨진 캐시를 지우고 워커를 다시 시작해 다시 받는다.

  ```bash
  rm -rf .model-cache
  pnpm dev:worker
  ```

  `.model-cache/`는 `.gitignore`에 들어 있다. 커밋하지 않는다.

- **확인**: 워커 로그에 임베딩 오류가 없고 `.model-cache/` 아래에 모델 파일이 생긴다(`fake`로 바꿨다면 디렉터리가 생기지 않는 것이 정상).

### 5. `init.sql` 재실행

- **증상**: `role "nowrite_app" does not exist`, `database "nowrite_test" does not exist`, 확장 `vector`가 없다는 오류, 또는 `docker/postgres/init.sql`을 고쳤는데 반영되지 않는다.
- **원인**: `init.sql`은 PostgreSQL 볼륨(`pgdata`)을 처음 만들 때만 실행된다. 예전에 만든 볼륨이 남아 있으면 건너뛴다.
- **해결**: 볼륨을 지우고 다시 만든다. **로컬 DB·Redis 데이터가 모두 삭제된다.**

  ```bash
  docker compose down -v
  docker compose up -d --wait
  pnpm db:migrate
  ```

- **확인**: 5단계 확인(계정 분리 `permission denied`, 확장 2종)과 7단계 확인(적용 기록 수)이 다시 통과한다.

### 6. 통합 테스트 `permission denied to create database`

- **증상**: `pnpm test:integration`이 시작하자마자 `permission denied to create database`로 실패한다.
- **원인**: 통합 테스트는 `nowrite_owner`로 테스트 DB를 복제한다(D-303). `init.sql`에 `CREATEDB` 권한이 들어가기 전에 만든 볼륨이라 owner에게 권한이 없다.
- **해결**: 데이터를 지우지 않으려면 권한만 한 번 준다. 데이터를 지워도 되면 5번 항목처럼 볼륨을 다시 만든다.

  ```bash
  docker compose exec -T postgres psql -U nowrite -d nowrite -c 'ALTER ROLE nowrite_owner CREATEDB'
  ```

- **확인**: `pnpm test:integration`이 종료 코드 0으로 끝난다.

### 7. Node.js 버전 불일치

- **증상**: `pnpm install`이 `Unsupported engine` 경고를 내거나, 스크립트가 문법·모듈 오류로 실패한다.
- **원인**: 셸에서 `.nvmrc`(`24`)와 다른 Node.js가 실행된다. 새 터미널을 열면 nvm 기본 버전으로 돌아간다.
- **해결**:

  ```bash
  nvm use              # 저장소 루트에서 .nvmrc를 따른다
  node -v              # v24.*
  pnpm install
  ```

  새 터미널마다 `nvm use`를 하기 싫으면 `nvm alias default 24`로 기본값을 바꾼다. corepack은 Node.js 버전별로 따로 켜야 하므로 Node.js를 새로 설치했다면 1단계의 `corepack enable`부터 다시 한다.

- **확인**: `node -v`가 `v24.*`이고 4단계 정적 검사가 통과한다.

### 8. E2E 브라우저 미설치·빌드 누락

- **증상**: `pnpm test:e2e`가 `browserType.launch: Executable doesn't exist`로 실패하거나, 웹 서버가 `Could not find a production build in the '.next' directory`로 뜨지 않거나, 워커가 `dist/worker/index.js`를 찾지 못한다. 고친 코드가 E2E에 반영되지 않는 것도 같은 원인이다.
- **원인**: Playwright Chromium을 설치하지 않았거나, E2E가 띄우는 production 빌드(`.next/`, `dist/`)가 없거나 낡았다.
- **해결**:

  ```bash
  pnpm exec playwright install --with-deps chromium   # Linux는 sudo 비밀번호를 물을 수 있다
  pnpm build
  pnpm test:e2e
  ```

  `--with-deps`가 `sudo: 암호가 필요합니다`로 실패하면(터미널이 없는 환경 등) 시스템 라이브러리를 이미 설치했는지 보고, 설치되어 있으면 브라우저만 받는다: `pnpm exec playwright install chromium`.

- **확인**: `pnpm test:e2e`가 종료 코드 0이고 실패 0, 건너뜀 0이다.

## 다음 단계

- 12단계(M1 이후, T-106·T-107 완료 뒤): `pnpm owner:create owner`로 비밀번호 12자 이상의 owner 계정을 만들고 `http://localhost:3000/login`에서 로그인하면 `/projects`로 이동한다. 그 전까지 이 명령은 동작하지 않는다.
- 11단계(GitHub `main` 브랜치 보호와 CI 필수 검사)는 저장소 관리자 작업이며 이미 설정되어 있다. 개발자는 작업 브랜치에서 PR을 열고 CI 집계 잡 `ci`가 녹색인지 확인하면 된다(`CLAUDE.md`).
- 운영 배포·백업·복구 문서는 `docs/ops/`에 둔다(T-611).
