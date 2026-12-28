---
id: T-408
title: 상태 기록 뷰어
milestone: M4
size: M
depends_on: [T-407, T-213]
refs: [FR-161, FR-260, FR-261, FR-262]
branch: feat/T-408-story-state-viewer
---

## 목표
작가가 회차별 인물 상태·떡밥 회수 현황·공개 정보와 설정 사전을 한 화면에서 확인하도록 상태 기록 뷰어를 만든다.

## 범위
- 포함:
  - E-18~E-20(상태 기록·인물 변화 이력·회차 요약 조회)
  - 화면 5.7 인물 상태·떡밥 현황·공개 정보
  - 설정 사전 검색 UI(FR-161)
- 제외:
  - (없음)

## 완료 조건
- [ ] `story-state.spec.ts` 통과(GWT-260-1·261-1)
- [ ] FR-260~262 AC 통과
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-408, 4.4 P-7
- spec/requirements/04-fr-episodes.md FR-260~262
- spec/requirements/03-fr-project-documents.md FR-161
- spec/design/08-api.md 2.4, 3.4 E-18~E-20
- spec/design/11-ui-screens.md 5.7, 6.10
- spec/design/07-data-model.md 10.2
- spec/14-test-plan.md 7.3

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
