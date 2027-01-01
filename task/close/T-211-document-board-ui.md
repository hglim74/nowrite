---
id: T-211
title: "화면: 문서 보드·프로젝트 설정 시트"
milestone: M2
size: M
depends_on: [T-208, T-110, T-210]
refs: [FR-106, FR-141, FR-150, FR-151]
branch: feat/T-211-document-board-ui
---

## 목표
사용자가 기획 문서 6종의 상태와 집필 게이트를 한눈에 보도록 문서 보드와 프로젝트 설정 시트를 만든다. SSE 이벤트로 카드가 바로 갱신된다.

## 범위
- 포함:
  - 화면 5.3 문서 보드
  - 화면 5.3.1 프로젝트 설정 시트(FR-106 UI)
  - 배너 우선순위(11 2.4)
  - stale 표시(FR-141)
  - 집필 게이트 표시(FR-151)
- 제외:
  - 문서 에디터 화면은 T-212
  - 입력 필터 보드 배너는 T-302
  - 사용량 보드 머리글 요약은 T-604

## 완료 조건
- [x] `document-board.spec.ts` 통과(GWT-150-1·141-1)
- [x] SSE `entity.updated` 수신 후 2초 이내 카드 갱신(AC-150-2)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-211
- spec/design/11-ui-screens.md 2.3, 2.4, 5.3, 5.3.1, 6.1, 6.4, 9.1
- spec/requirements/03-fr-project-documents.md FR-106, FR-141, FR-150, FR-151
- spec/design/08-api.md 5.3, 5.6
- spec/14-test-plan.md 7.3

## 작업 기록
- 2027-01-01 시작. 결정 D-732. 로컬 CI(format·lint·lint:deps·typecheck·prompt-version·unit 2240·integration 542·db:generate 변경 없음·build·e2e 38) 통과. 배너 8·일시 정지 보강은 T-410, `plan_revision` 숫자는 T-506으로 넘김.
