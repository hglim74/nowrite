---
id: T-503
title: 조정 승인·거절·영향
milestone: M5
size: L
depends_on: [T-502, T-409]
refs: [FR-143, FR-271, FR-331, FR-332, FR-340, FR-343, FR-350]
branch: feat/T-503-plan-revision-approval
---

## 목표
작가가 조정안을 승인·거절하고, 승인하면 총 회차·회차 행·④⑤ 상태가 함께 바뀌며 집필이 멈추도록 한다.

## 범위
- 포함:
  - R-05·R-06
  - TD-15 ④⑤ stale
  - TE-00/19/20 회차 추가·폐기·삭제
  - 집필 중지
  - `PlanRevision` 기록
- 제외:
  - ④⑤ 남은 구간 재구성은 T-504
  - 회차 목록의 폐기 회차 표시(FR-271 UI)는 T-410·T-506

## 완료 조건
- [ ] FR-143·271·331·332·340·343·350 AC 통과
- [ ] 100→120 승인 → 101~120화 `pending` 추가
- [ ] 41화 `in_review`·N=40 승인 → 41화 `discarded`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-503
- spec/requirements/05-fr-plan-revision.md FR-331, FR-332, FR-340, FR-343, FR-350
- spec/requirements/03-fr-project-documents.md FR-143
- spec/requirements/04-fr-episodes.md FR-271
- spec/02-state-machines.md 2.3 TD-15, 5.2 TE-00·TE-19·TE-20, 7.2 TP-03·04, 7.3
- spec/design/08-api.md 2.5 R-05·R-06, 3.5, 4
- spec/design/07-data-model.md 5.16, 5.17, 9.2, 9.3
- spec/13-edge-cases-acceptance.md 2.3 EC-PR-01·04·05·06·15

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
