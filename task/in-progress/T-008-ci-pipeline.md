---
id: T-008
title: CI 파이프라인
milestone: M0
size: M
depends_on: [T-001, T-007]
refs: [NFR-404, NFR-408]
branch: ci/T-008-ci-pipeline
---

## 목표
모든 작업의 공통 완료 조건(DoW 1)은 "PR이 CI 전체 단계를 통과"하는 것이다. 보안 검사와 레이어 의존 규칙도 CI에서 강제한다.

## 범위
- 포함:
  - `.github/workflows/ci.yml`에 14 9.3의 1~5단계와 7~10단계를 넣는다.
  - `.dependency-cruiser.cjs`로 01 3.3 레이어 규칙을 검사한다.
  - gitleaks 비밀값 검사와 `pnpm audit`을 넣는다.
  - GitHub `main` 브랜치를 보호한다(PR 필수, CI 필수).
- 제외:
  - 14 9.3의 6단계는 T-202에서 추가
  - 14 9.3의 11단계는 T-607에서 추가

## 완료 조건
- [ ] 임의의 PR에서 CI가 녹색
- [ ] lint 위반을 넣은 PR에서 CI가 빨강
- [ ] `lint:deps`가 01 3.3 위반 import 예제를 실패로 잡음
- [ ] gitleaks가 테스트용 가짜 키 커밋을 잡음
- [ ] 0.1 공통 완료 조건(DoW) 6개

> 주의: 현재 로컬 브랜치는 `master`이고 명세의 기본 브랜치는 `main`이다. 원격을 만들 때 `main`으로 맞춰야 한다.

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 11, 2.3 T-008
- spec/14-test-plan.md 9.3
- spec/01-architecture.md 3.3·7.10

## 작업 기록
- 2026-12-29 시작 / PR #번호 / 머지 커밋 해시
