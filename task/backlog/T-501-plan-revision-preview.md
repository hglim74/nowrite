---
id: T-501
title: 조정 상태 머신·미리보기
milestone: M5
size: M
depends_on: [T-401, T-407, T-204]
refs: [FR-301, FR-302, FR-303, FR-304, FR-321]
branch: feat/T-501-plan-revision-preview
---

## 목표
총 회차 조정의 상태 머신(TP-00~05)과 LLM 없이 영향 범위를 보여 주는 미리보기를 만들어, 조정 요청이 확정 구간을 해치지 않도록 막는다.

## 범위
- 포함:
  - `plan-revision/state-machine.ts` TP-00~05
  - 가드 ⑥(D-74)
  - R-01 LLM 없는 미리보기(D-81)
  - 남은 구간 경계(D-73)
  - 미회수 떡밥 목록
- 제외:
  - 조정안 생성 J4(R-02~R-04)는 T-502
  - 승인·거절(R-05·R-06)과 그 영향은 T-503
  - 조정 요청 모달의 300ms 디바운스 미리보기 화면은 T-506

## 완료 조건
- [ ] 전이 행 단위 테스트(`tests/unit/plan-revision/state-machine.test.ts`)
- [ ] FR-301~304·321 AC 통과
- [ ] N < L 요청 시 422 `TOTAL_BELOW_LOCKED_COUNT`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-501, 4.4 P-7
- spec/requirements/05-fr-plan-revision.md FR-301, FR-302, FR-303, FR-304, FR-321
- spec/02-state-machines.md 7.1, 7.2 TP-00~05
- spec/design/08-api.md 2.5 R-01, 3.5, 4
- spec/design/07-data-model.md 5.16
- spec/13-edge-cases-acceptance.md 2.3 EC-PR-02·03·07·08
- spec/14-test-plan.md 4.1
- decisions.md D-73, D-74, D-81

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
