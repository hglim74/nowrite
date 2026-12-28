---
id: T-605
title: 모니터링·알림
milestone: M6
size: M
depends_on: [T-006, T-109, T-604]
refs: [NFR-701, NFR-702, NFR-704]
branch: feat/T-605-monitoring-alerts
---

## 목표
워커 중단·반복 실패·예산 도달 같은 운영 이상을 웹훅과 화면 배너로 알려, 단일 운영자가 문제를 놓치지 않게 한다.

## 범위
- 포함:
  - `AlertSink` 웹훅(D-175)
  - 워커 응답 없음 배너(EC-SYS-07)
  - 30분 내 같은 작업 종류 3회 실패 알림
  - 재알림 간격 30분
  - reconciler 5분·60초·1시간 일정
- 제외:
  - 실제 Slack/Discord 수신 확인(MT-03)은 T-613

## 완료 조건
- [ ] `system-banners.spec.ts` 통과(60초 이내 배너)
- [ ] fake 웹훅 수신 ≤ 60초·재알림 ≥ 30분(NFR-704)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-605
- spec/12-nfr.md 8.1, 8.2, 8.3
- spec/13-edge-cases-acceptance.md 2.5 EC-SYS-02·07, 4.5 GWT-EC-SYS-07, 5.4 DoD-17
- spec/design/11-ui-screens.md 2.4
- spec/14-test-plan.md 7.3 `system-banners.spec.ts`, 10.2
- decisions.md D-175

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
