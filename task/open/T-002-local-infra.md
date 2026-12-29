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
- [ ] `docker compose up -d` 후 `postgres`·`redis`가 모두 `healthy`
- [ ] `psql "$DATABASE_MIGRATION_URL" -c "SHOW log_statement"` → `ddl`
- [ ] `SELECT extname FROM pg_extension` 결과에 `vector`·`pg_stat_statements` 포함
- [ ] `psql "$DATABASE_URL" -c "CREATE TABLE x(id int)"`가 `permission denied`로 실패
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 5, 2.2, 2.3 T-002
- spec/01-architecture.md 8.1
- decisions.md D-171·D-174·D-189

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
