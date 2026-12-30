---
id: T-613
title: 출시 판정
milestone: M6
size: M
depends_on: [T-607, T-608, T-609, T-610, T-612, T-310, T-412]
refs: [DoD-01, DoD-02, DoD-03, DoD-04, DoD-05, DoD-06, DoD-07, DoD-08, DoD-09, DoD-10, DoD-11, DoD-12, DoD-13, DoD-14, DoD-15, DoD-16, DoD-17, DoD-18]
branch: docs/T-613-release-readiness
---

## 목표
수동 시험과 DoD-01~18 증빙을 모으고 미결 사항 상태를 갱신해 MVP 출시 여부를 판정한다.

## 범위
- 포함:
  - `docs/manual-tests.md` MT-01~05
  - `docs/release-checklist.md` DoD-01~18 증빙
  - 실제 Claude API 스모크 1회
  - 15 7장 미결 사항 상태 갱신: 법률 L-1·L-4~L-9(출시 전 필수, M2 종료 시 질의 발송), 외부 확인 X-01~X-03
  - 법률 답변이 없으면 "기본값 유지 + 고지 강화" 결정을 `decisions.md`에 기록(RK-04)
- 제외:
  - (없음)

## 완료 조건
- [ ] `docs/release-checklist.md`의 DoD-01~18이 전부 "충족" + 증빙 링크
- [ ] 7장 법률 항목 중 "출시 전 필수" 표시 항목이 "답변 반영" 또는 "기본값 유지 결정" 상태
- [ ] X-01~X-03 출시 전 확인 결과를 작업 기록에 남김
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-613
- spec/14-test-plan.md 3.6, 10.5, 11.1
- spec/13-edge-cases-acceptance.md 5
- spec/15-roadmap-tasks.md 1, 6 RK-04, 7.1, 7.2
- spec/requirements/06-fr-copyright.md 13

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
