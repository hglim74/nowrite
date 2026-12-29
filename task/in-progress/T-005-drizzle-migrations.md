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
- [ ] `pnpm db:migrate` 1회차·2회차 모두 종료 코드 0(멱등)
- [ ] 스키마가 바뀌지 않았을 때 `pnpm db:generate`가 새 파일을 만들지 않음
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 7, 2.3 T-005
- decisions.md D-04·D-25·D-174

## 작업 기록
- 2026-12-29 시작 / PR #번호 / 머지 커밋 해시
- 2026-12-29 Step 1: `drizzle-kit@0.31.11`을 정확한 버전으로 devDependency에 설치했다. `drizzle-kit --version`이 `drizzle-orm: v0.45.4`를 함께 보고했고 peer 경고는 없었다. esbuild 빌드 스크립트 무시 경고는 D-254와 같이 둔다.
