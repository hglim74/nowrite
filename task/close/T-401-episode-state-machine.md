---
id: T-401
title: 회차 상태 머신·순차 규칙
milestone: M4
size: M
depends_on: [T-101, T-204]
refs: [FR-203, FR-251]
branch: feat/T-401-episode-state-machine
---

## 목표
회차가 비트 → 본문 → 검사 → 확정 순서로만 진행되고 앞 회차 확정 전에는 다음 회차를 시작할 수 없도록 회차 상태 머신과 순차 규칙을 구현한다.

## 범위
- 포함:
  - `episode/state-machine.ts` 전이 TE-00~20
  - `G-ORDER` 순차 진행 가드(FR-203)
  - `G-STATE-READY` 이전 회차 상태 기록 준비 가드(D-41)
  - `locked`·`discarded` 종료 상태(확정 취소 없음, FR-251)
  - T-204 직후 시작 가능(4.4 P-4)
- 제외:
  - 회차 조회 API는 T-402
  - 근거 문서 변경에 따른 리셋 연동(TD-11 → TE-18)은 T-409
  - 회차 조정에 따른 회차 추가·폐기·삭제(TE-00/19/20 실행)는 T-503

## 완료 조건
- [x] TE-00~20 전이 행마다 단위 테스트
- [x] `episode/state-machine.ts` 파일 커버리지 100/100(라인/분기)
- [x] FR-203·251 AC 통과(`EPISODE_ORDER_VIOLATION`·`STORY_STATE_NOT_READY`)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-401, 4.4 P-4
- spec/requirements/04-fr-episodes.md FR-203, FR-251
- spec/02-state-machines.md 1.3, 1.4, 5.1~5.4, 9.2
- spec/design/07-data-model.md 5.9, 6.3, 6.6
- spec/13-edge-cases-acceptance.md 2.2, 4.2
- spec/14-test-plan.md 4.1, 9.4
- decisions.md D-41, D-184

## 작업 기록
- 2026-12-31 시작
- 2026-12-31 완료: 전이 TE-00~20(TE-04 없음) 단위 테스트 489건, `episode/state-machine.ts`·`beats-guard.ts` 라인·분기·함수 100/100, AC-203-1~4·AC-251-1~2 통과, 로컬 CI 전 단계 통과(D-675). 결정 D-650~D-676.
- PR #번호 / 머지 커밋 해시
