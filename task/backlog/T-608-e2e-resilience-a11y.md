---
id: T-608
title: 종단·회복성·접근성 E2E
milestone: M6
size: L
depends_on: [T-506, T-602, T-603]
refs: [DoD-04, DoD-13, NFR-103]
branch: test/T-608-e2e-resilience-a11y
---

## 목표
프로젝트 생성부터 회차 조정까지의 종단 흐름, SSE·세션 회복, 주요 화면 접근성을 E2E로 검증한다.

## 범위
- 포함:
  - `main-flow.spec.ts` DoD-04 순서(D-186)
  - `sse-resilience.spec.ts`(EC-SYS-10·11)
  - `session.spec.ts`(EC-SYS-15, D-176)
  - `a11y.spec.ts` 8화면 axe 0
- 제외:
  - 실제 Claude API 스모크는 T-613

## 완료 조건
- [ ] 세 파일 + `a11y.spec.ts` CI 통과
- [ ] flaky 0(출시 판정 실행 D-185)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-608
- spec/14-test-plan.md 7.1, 7.2, 7.3, 9.5
- spec/13-edge-cases-acceptance.md 2.5 EC-SYS-10·11·15, 5.1 DoD-04, 5.3 DoD-13
- spec/design/11-ui-screens.md 12.1
- spec/12-nfr.md 2.1
- spec/15-roadmap-tasks.md 4.4 P-9
- decisions.md D-185, D-186

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
