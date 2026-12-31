---
id: T-108
title: 소유자 범위 리포지토리 규약
milestone: M1
size: S
depends_on: [T-102]
refs: [NFR-409, NFR-901]
branch: feat/T-108-owner-scope-repository
---

## 목표
다른 소유자의 데이터에 접근할 수 없도록 모든 조회에 `owner_id` 조건을 강제하는 헬퍼를 만들고, 헬퍼를 거치지 않은 조회를 정적 검사로 막는다.

## 범위
- 포함:
  - 모든 조회에 `owner_id` 조건을 강제하는 리포지토리 헬퍼
  - 헬퍼 없는 `db.select()` 사용을 잡는 ESLint 커스텀 규칙(또는 dependency-cruiser)
  - 사용자 2명 시드 통합 테스트
- 제외:
  - (없음)

## 완료 조건
- [x] 사용자 2명 시드 통합 테스트에서 타 소유자 ID 접근 404 — `tests/integration/db/owner-scope.test.ts` "NFR-409 PROJECT_NOT_FOUND B로 A의 projects 접근 → NotFoundError 404" 외 8건
- [x] ESLint 커스텀 규칙(또는 dependency-cruiser)이 헬퍼 없는 `db.select()` 사용을 실패로 잡음 — `nowrite/no-unscoped-select`(`eslint-rules/`), 회귀 테스트 `tests/unit/config/eslint-owner-scope.test.ts` "T-108② NFR-409 no-unscoped-select: 헬퍼 없는 db.select()를 오류로 잡는다"
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-108, 4.4 P-2
- spec/12-nfr.md 5.8
- spec/01-architecture.md 3.3, 7.8
- decisions.md D-470~D-485, D-573~D-578

## 작업 기록
- 2026-12-30 시작 / 2026-12-31 PR #20(T-106) squash merge 결과 `origin/main` `99d25ab` 위로 rebase(D-476·D-577), PR 번호는 PR을 열 때 기입
