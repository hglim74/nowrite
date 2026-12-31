---
id: T-110
title: SSE 이벤트 전달
milestone: M1
size: M
depends_on: [T-109, T-106]
refs: [NFR-109, NFR-902]
branch: feat/T-110-sse-events
---

## 목표
작업 진행 상황을 프로젝트 단위 SSE로 화면에 전달한다. 연결이 끊겨도 놓친 이벤트를 재생해 화면이 최신 상태를 유지하게 한다.

## 범위
- 포함:
  - S-01 `/api/projects/{projectId}/events`
  - Redis Stream `nowrite:events:{projectId}`
  - `Last-Event-ID` 재생, `retry: 3000`, 30분 연결 종료
  - `use-project-events.ts`, `[projectId]/layout.tsx`에서 연결 1개만 유지
  - `createSseHandler({ maxConnectionMs })` 주입
- 제외:
  - 운영 TLS SSE 버퍼링 off·웹 2인스턴스 SSE 확인(NFR-902)은 T-611
  - SSE 지연(NFR-109)·NFR-902 출시 전 측정은 T-609

## 완료 조건
- [ ] 14 5.4 SSE 이벤트 테스트 통과
- [ ] `createSseHandler({ maxConnectionMs: 1000 })`로 재연결·재생 검증(EC-SYS-12)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-110, 4.4 P-2
- spec/design/08-api.md 2.7 S-01, 5.1~5.6
- spec/design/09-jobs-llm-pipeline.md 6.1
- spec/12-nfr.md 2.4
- spec/14-test-plan.md 5.4
- spec/13-edge-cases-acceptance.md 2.5 EC-SYS-12

## 작업 기록
- 2027-01-01 시작 / PR #번호 / 머지 커밋 해시
