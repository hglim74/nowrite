---
id: T-002
title: 로컬 인프라 구성 (PostgreSQL·Redis, DB 계정 분리)
milestone: M0
size: S
depends_on: []
refs: [NFR-505, NFR-803]
branch: chore/T-002-local-infra
---

## 목표
개발과 테스트에 PostgreSQL(pgvector)과 Redis가 필요하다. 증빙 데이터가 훼손되지 않도록 DDL 계정과 앱 계정을 처음부터 나눈다(D-174).

## 범위
- 포함:
  - `docker-compose.yml`에 `postgres`(pgvector 이미지)와 `redis` 서비스를 정의하고 healthcheck를 붙인다.
  - postgres를 `shared_preload_libraries=pg_stat_statements`, `log_statement=ddl`로 띄운다(D-171·D-189).
  - `docker/postgres/init.sql`을 15 2.2 내용 그대로 작성한다.
    - 계정 `nowrite_owner`(DDL)과 `nowrite_app`(DML)을 만든다.
    - DB `nowrite`와 `nowrite_test`를 만들고 각각 `vector`·`pg_stat_statements` 확장과 기본 권한을 설정한다.
- 제외:
  - 환경 변수 로더·`.env.example`은 T-003
  - Drizzle 설정·마이그레이션은 T-005
  - 운영 compose 구성(포트 비공개·`restart: unless-stopped`)은 T-611

## 완료 조건
- [x] `docker compose up -d` 후 `postgres`·`redis`가 모두 `healthy`
- [x] `psql "$DATABASE_MIGRATION_URL" -c "SHOW log_statement"` → `ddl`
- [x] `SELECT extname FROM pg_extension` 결과에 `vector`·`pg_stat_statements` 포함
- [x] `psql "$DATABASE_URL" -c "CREATE TABLE x(id int)"`가 `permission denied`로 실패
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 5, 2.2, 2.3 T-002
- spec/01-architecture.md 8.1
- decisions.md D-171·D-174·D-189

## 작업 기록
- 2026-12-28 시작 / PR #2 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-28 도구 확인: snap Docker `/snap/bin/docker`(Engine 29.10.0, Compose v5.7.2)를 `export PATH=/snap/bin:$PATH`로 사용(D-224). 호스트 `psql`이 없어 `docker compose exec -T postgres psql "<URL>"`로 검증(D-223)
- 2026-12-28 포트 충돌: 다른 프로젝트 `hermes_redis`가 호스트 6379를 점유해, 커밋하지 않는 `docker-compose.override.yml`로 redis만 `6380:6379`로 띄움. 커밋된 `docker-compose.yml`은 명세대로 `6379:6379`(D-222)
- 2026-12-28 빈 볼륨 재기동 검증(`docker compose down -v && docker compose up -d`): `/docker-entrypoint-initdb.d/init.sql` 실행 로그 확인, 오류 없음
  - 완료 조건 1: `docker compose ps` → `postgres healthy`, `redis healthy`. redis `CONFIG GET maxmemory-policy` → `noeviction`
  - 완료 조건 2: `psql "$DATABASE_MIGRATION_URL" -tAc "SHOW log_statement"` → `ddl`. `shared_preload_libraries`는 슈퍼유저로 확인해 `pg_stat_statements`(D-227)
  - 완료 조건 3: `nowrite`·`nowrite_test` 모두 `pg_stat_statements`, `plpgsql`, `vector`
  - 완료 조건 4: `psql "$DATABASE_URL" -c "CREATE TABLE x(id int)"` → `ERROR: permission denied for schema public`, 종료 코드 1. `$TEST_DATABASE_URL`도 같음
  - 권한 경로: owner가 만든 `t002_probe(id serial)`에 app이 `INSERT … RETURNING id`(=1)·`SELECT` 성공(기본 권한·시퀀스), owner `ALTER TABLE … DISABLE TRIGGER ALL`이 postgres 로그에 `LOG: statement:`로 남음(NFR-505). 두 DB 모두 소유자 `nowrite_owner`
- 2026-12-28 새 클론 검증: `git clone -b chore/T-002-local-infra` 후 `docker compose -p nowrite-t002 config -q` 종료 코드 0, init.sql 마운트 경로 성립, redis 포트 `6379`(override 없음). snap Docker는 `/tmp`·숨김 디렉터리를 읽지 못해 클론은 `~/nowrite-t002-clone`에 두고 확인 후 삭제(D-228). `git diff master -- spec` 결과 없음
- DoW 점검: 1 브랜치 `chore/T-002-local-infra`는 만들었으나 GitHub 원격이 없어 PR·squash merge 미완(D-213·D-225) / 2 커밋 모두 `Refs: T-002` / 3·6 새 테스트 없음(테스트 설정은 T-007, 완료 조건은 수동 명령으로 확인) / 4 명세와의 차이 없음(Prettier 따옴표·줄바꿈만, D-226) / 5 새 환경 변수 없음
- 남은 조치: GitHub 원격 생성·push·PR·squash merge 여부를 사용자가 승인하면 같은 PR에서 `git mv task/in-progress/T-002-local-infra.md task/close/`. 컨테이너는 T-004·T-005를 위해 띄워 둠
