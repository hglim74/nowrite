---
id: T-506
title: "화면: 조정 요청 모달·이력·전후 비교"
milestone: M5
size: L
depends_on: [T-503, T-505, T-213, T-211]
refs: [FR-271, FR-351, FR-352, FR-373]
branch: feat/T-506-plan-revision-ui
---

## 목표
작가가 총 회차 조정을 요청하고, 이력과 조정 전후 비교를 보며 승인·거절·되돌리기를 할 수 있는 화면을 만든다.

## 범위
- 포함:
  - 화면 5.9.1~5.9.3
  - 300ms 디바운스 미리보기
  - 비교 탭
  - 조정 diff 진입점(FR-373)
  - 폐기 회차 표시(FR-271 UI)
  - `plan-revision.spec.ts`의 spec-plan 순서 시나리오 "3화 확정 후 늘리기 조정 → ④⑤ 재승인 → 4화 생성"(D-186)
  - 보드 카드 `plan_revision` stale 한 줄에 이전·이후 총 회차 숫자 표시(11 6.4, T-211에서 넘김, D-732)
- 제외:
  - 두 버전 diff 계산·표시 화면은 T-213
  - DoD-04 순서 종단 E2E(`main-flow.spec.ts`)는 T-608

## 완료 조건
- [ ] `plan-revision.spec.ts` 통과(GWT-352-1·362-1, spec-plan 순서 시나리오 D-186)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-506
- spec/requirements/05-fr-plan-revision.md FR-351, FR-352, FR-373
- spec/requirements/04-fr-episodes.md FR-271
- spec/design/11-ui-screens.md 5.9.1, 5.9.2, 5.9.3, 6.2, 9.2, 9.3
- spec/design/08-api.md 2.5
- spec/14-test-plan.md 7.2, 7.3
- decisions.md D-81, D-186

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
