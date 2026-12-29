---
id: T-005
title: Drizzle 설정과 마이그레이션 파이프라인
milestone: M0
size: S
depends_on: [T-004]
refs: []
branch: chore/T-005-drizzle-migrations
---

## 목표
M1에서 테이블 25개와 트리거를 마이그레이션해야 한다. 마이그레이션은 DDL 계정으로만 실행하도록 Drizzle 설정과 파이프라인을 갖춘다.

## 범위
- 포함:
  - `drizzle.config.ts`는 `DATABASE_MIGRATION_URL`을 쓰고, `casing: 'snake_case'`로 설정한다(D-25).
  - `pnpm db:generate`·`db:migrate` 스크립트가 동작하게 한다.
  - 초기 마이그레이션은 확장이 있는지만 확인한다.
- 제외:
  - 실제 스키마(enum·테이블·트리거)는 T-101~T-104

## 완료 조건
- [x] `pnpm db:migrate` 1회차·2회차 모두 종료 코드 0(멱등)
- [x] 스키마가 바뀌지 않았을 때 `pnpm db:generate`가 새 파일을 만들지 않음
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 7, 2.3 T-005
- decisions.md D-04·D-25·D-174

## 작업 기록
- 2026-12-29 시작 / PR #6 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-29 Step 1: `drizzle-kit@0.31.11`을 정확한 버전으로 devDependency에 설치했다. `drizzle-kit --version`이 `drizzle-orm: v0.45.4`를 함께 보고했고 peer 경고는 없었다. esbuild 빌드 스크립트 무시 경고는 D-254와 같이 둔다.
- 2026-12-29 Step 2: `src/server/config/dotenv.ts`(D-282)·`migration-env.ts`(D-279)와 단위 테스트를 추가했다.
- 2026-12-29 Step 3: `drizzle.config.ts`(07 12.2 설정 값)와 빈 스키마 진입점 `src/db/schema/index.ts`를 추가했다(D-283).
- 2026-12-29 Step 4: `drizzle-kit generate --custom --name=extensions`로 `0000_extensions.sql`을 만들었고, 다시 generate해도 새 파일이 생기지 않았다(D-284).
- 2026-12-29 Step 5: 07 12.2·12.3, 01 4장과 대조해 01 4장 트리에 `dotenv.ts`·`migration-env.ts` 두 줄을 추가했다. 그 밖의 명세 변경은 없다(D-285).
- 2026-12-29 완료 조건 확인·통합 검증(Step 6)
  - 인프라: `docker compose ps` postgres(`pgvector/pgvector:pg17`)·redis healthy. 계정 분리 후 볼륨이라 `down -v` 불필요. 이 셸에는 `pnpm`·`psql`이 PATH에 없어 `node_modules/.bin`을 쓰는 임시 `pnpm` shim(D-284)과 `docker compose exec -T postgres psql`로 실행
  - ① `pnpm db:migrate`(`nowrite`, `nowrite_owner`) 1회차 exit 0, 2회차 exit 0. `pg_extension`에 `vector`·`pg_trgm`(+`plpgsql`·`pg_stat_statements`), `drizzle.__drizzle_migrations` 1행. PASS
  - ① 테스트 DB: `DATABASE_MIGRATION_URL=…/nowrite_test pnpm db:migrate` 1·2회차 모두 exit 0, 확장 동일, 기록 1행. PASS
  - D-174 계정 분리: `nowrite_app`으로 `CREATE TABLE x(id int)` → `permission denied for schema public`(exit 1). PASS
  - ② `pnpm db:generate` → `No schema changes, nothing to migrate`(exit 0), `git status --porcelain src/db/migrations` 빈 출력. PASS
  - 정적 검사: `typecheck`·`lint`·`format:check`·`test`(8파일 84/84)·`build` 모두 exit 0. `.only`·`it.skip`·`test.fixme` grep 0건
- DoW(15 0.1)
  - 1 보류: 브랜치 `chore/T-005-drizzle-migrations`에서 작업 중. 원격이 없어 PR·CI·squash merge 대기(D-213)
  - 2 충족: 커밋 5개 본문 모두 `Refs: T-005`(eddc763~9b694ec, 이번 기록 커밋도 동일)
  - 3 충족: 새 테스트 이름에 D-174·NFR-404·T-005(D-281)
  - 4 충족: 01 4장 트리에 `dotenv.ts`·`migration-env.ts` 추가, D-278~D-286 기록
  - 5 해당 없음: 새 환경 변수 없음(`DATABASE_MIGRATION_URL`은 기존)
  - 6 경고 단계: 커버리지 임계값은 T-607 이전이라 경고만, 커버리지 설정은 T-007
  - PR·squash merge·`close/` 이동(`git mv task/in-progress/T-005-drizzle-migrations.md task/close/`)은 원격 생성·push 승인 뒤로 미룬다(D-213)
