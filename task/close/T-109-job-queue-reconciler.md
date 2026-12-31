---
id: T-109
title: 작업 등록·실행 기반
milestone: M1
size: L
depends_on: [T-104, T-006]
refs: [NFR-303, NFR-304, NFR-305]
branch: feat/T-109-job-queue-reconciler
---

## 목표
작업을 DB 커밋 후에만 큐에 넣고, 워커가 죽거나 Redis가 비워져도 작업이 끝내 종료 상태에 이르도록 등록·복구 기반을 만든다. 작업 조회·취소 API도 함께 만든다.

## 범위
- 포함:
  - `jobs/queue.ts`: 커밋 후 `queue.add`
  - `payloads.ts`
  - reconciler: 60초마다 재등록, 타임아웃 처리
  - J-01 작업 단건 조회, J-02 프로젝트 작업 목록, J-03 작업 취소
  - `QueuePort`·`Clock` 주입
- 제외:
  - SSE 전달(S-01)은 T-110
  - 테스트 헬퍼(`drainJobs`·`runJobStep`·`spawn-worker.ts`)는 T-111

## 완료 조건
- [x] 통합 테스트: 워커 SIGKILL 후 `running` 작업이 (타임아웃+180초) 안에 종료 상태(FakeClock)
- [x] 통합 테스트: `FLUSHALL` 후 `queued` 120초 안 재등록
- [x] 통합 테스트: 취소 API 202 + `job.failed(status=canceled)`
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-109, 4.4 P-2
- spec/design/09-jobs-llm-pipeline.md 1.13, 2장, 5.2~5.7
- spec/12-nfr.md 4.2
- spec/design/08-api.md 2.7·3.7 J-01~J-03
- spec/design/07-data-model.md 5.24
- spec/14-test-plan.md 2.4, 5.3

## 작업 기록
- 2027-01-01 시작 / PR #28 / 머지 커밋 해시는 다음 작업 브랜치의 decisions.md에 기록
- 2027-01-01 A 단계(재계획 Step 5): payload 스키마, `createJobRow`·`dispatchJobs`, jobs 행 전이 헬퍼, `QueuePort`·`Clock` 주입, J-01~J-03 라우트·서비스와 계약 테스트(D-692·D-693). 취소 API 202 + `job.failed(status=canceled)` 통합 테스트는 `tests/integration/api/jobs.contract.test.ts`. 남은 것: reconciler·SIGKILL·`FLUSHALL` 회복(B 단계).
- 2027-01-01 B 단계(재계획 Step 6): reconciler(`src/server/jobs/reconciler.ts`, 60초 재등록·타임아웃 처리)를 워커에 연결(D-694). SIGKILL·`FLUSHALL` 회복 통합 테스트는 `tests/integration/chaos/worker-kill.test.ts`·`redis-flush.test.ts`(FakeClock, D-695). 닫으면서 T-203·T-111·T-110·T-209를 `open/`으로 옮겼다.
