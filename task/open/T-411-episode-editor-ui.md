---
id: T-411
title: "화면: 회차 에디터"
milestone: M4
size: L
depends_on: [T-406, T-407, T-410, T-213, T-308]
refs: [FR-204]
branch: feat/T-411-episode-editor-ui
---

## 목표
작가가 비트 검토부터 본문 편집·검사 결과 확인·확정까지 한 화면에서 하도록 회차 에디터를 만든다.

## 범위
- 포함:
  - 화면 5.6 회차 에디터
  - 비트 패널·드래그 정렬
  - 본문 편집
  - 검사 결과 탭
  - `LengthIndicator`
  - 버전 목록
  - 맥락 보기
  - 확정 모달
- 제외:
  - 저작권 검토 패널 자체는 T-308

## 완료 조건
- [ ] `episode-editor.spec.ts` 통과(GWT-204-1·234-1·250-2·270-1)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-411, 4.4 P-7
- spec/requirements/04-fr-episodes.md FR-204
- spec/design/11-ui-screens.md 5.6, 6.9, 7.2, 7.3, 8.2, 8.4, 9.6, 12.3
- spec/design/08-api.md 3.4 E-02
- spec/02-state-machines.md 6.3
- spec/14-test-plan.md 7.3

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
