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
- [ ] 사용자 2명 시드 통합 테스트에서 타 소유자 ID 접근 404
- [ ] ESLint 커스텀 규칙(또는 dependency-cruiser)이 헬퍼 없는 `db.select()` 사용을 실패로 잡음
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-108, 4.4 P-2
- spec/12-nfr.md 5.8
- spec/01-architecture.md 3.3, 7.8

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
