---
id: T-505
title: 되돌리기
milestone: M5
size: M
depends_on: [T-504]
refs: [FR-360, FR-361, FR-362]
branch: feat/T-505-plan-revision-rollback
---

## 목표
가장 최근에 승인한 조정을 되돌려 ④⑤를 조정 전 승인 버전으로 복원하고, 되돌릴 수 없으면 이유를 알린다.

## 범위
- 포함:
  - R-07
  - 최신 승인 조정만(D-78)
  - ④⑤ 복원 버전
  - 롤백 불가 안내
- 제외:
  - 되돌리기 불가 문구의 E2E(GWT-362-1 화면 부분)는 T-506

## 완료 조건
- [ ] FR-360~362 AC 통과
- [ ] 최신이 아닌 조정 되돌리기 시 409 `PLAN_REVISION_NOT_LATEST`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-505
- spec/requirements/05-fr-plan-revision.md FR-360, FR-361, FR-362
- spec/02-state-machines.md 7.2 TP-05
- spec/design/08-api.md 2.5 R-07, 3.5, 4, 6.1
- spec/13-edge-cases-acceptance.md 2.3 EC-PR-09·10·11
- decisions.md D-78

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
