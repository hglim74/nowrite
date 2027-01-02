---
id: T-402
title: 회차 조회 API
milestone: M4
size: M
depends_on: [T-401, T-203]
refs: [FR-201, FR-202]
branch: feat/T-402-episode-query-api
---

## 목표
회차 목록과 회차 에디터 화면이 쓸 데이터를 한 번에 받도록 회차 목록·단건 조회 API를 만든다. 다음 행동과 버튼 활성 여부는 서버가 계산해 내려준다.

## 범위
- 포함:
  - E-01 회차 목록(페이지 번호 방식 50행, D-111)
  - E-02 회차 에디터 데이터(FR-202)
  - `nextAction` 12값(D-157)
  - `allowedActions`·`disabledReasons`
  - `discarded` 회차 기본 제외
- 제외:
  - 회차 목록 화면은 T-410
  - 회차 에디터 화면은 T-411

## 완료 조건
- [x] FR-201·202 AC 통과
- [x] E-01 응답에서 `discarded` 회차 기본 제외 테스트 통과
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-402
- spec/requirements/04-fr-episodes.md FR-201, FR-202
- spec/design/08-api.md 1.6, 2.4, 3.4 E-01·E-02
- spec/design/11-ui-screens.md 5.5(`nextAction` 12값), 7.2
- spec/02-state-machines.md 6.2, 6.3
- spec/14-test-plan.md 5.1
- decisions.md D-111, D-157

## 작업 기록
- 2027-01-02 시작. E-01·E-02 라우트, `nextAction` 12값·`allowedActions` 13값(D-748). 단위 `tests/unit/episode/editor-actions.test.ts`, 통합 `tests/integration/episode/list-order.test.ts`(AC-201-1~4, AC-202-1~3, GWT-202-1).
