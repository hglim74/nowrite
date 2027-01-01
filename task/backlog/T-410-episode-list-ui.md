---
id: T-410
title: "화면: 회차 목록"
milestone: M4
size: M
depends_on: [T-402, T-211]
refs: [FR-201, FR-271]
branch: feat/T-410-episode-list-ui
---

## 목표
작가가 전체 회차의 상태와 다음 행동을 한눈에 보고 진행 중 회차로 바로 이동하도록 회차 목록 화면을 만든다.

## 범위
- 포함:
  - 화면 5.5 회차 목록(FR-201 UI)
  - 50행 페이지, 진행 중 회차가 있는 페이지로 기본 이동(D-71)
  - 폐기 회차 행 토글(FR-271 표시)
  - 문서 보드 배너 8(회차 작업 중 문서 승인 불가, 11 2.4)과 FR-151 "일시 정지" 판정에 진행 중 회차 반영(T-211에서 넘김, D-732)
- 제외:
  - 회차 조정에 따른 폐기·삭제 처리는 T-503
  - 조정 요청 모달·이력 화면은 T-506

## 완료 조건
- [ ] GWT-201-* E2E 통과
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-410, 4.4 P-6
- spec/requirements/04-fr-episodes.md FR-201, FR-271
- spec/design/11-ui-screens.md 5.5, 6.2, 10.2
- spec/design/08-api.md 3.4 E-01
- spec/14-test-plan.md 7.3
- decisions.md D-71

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
