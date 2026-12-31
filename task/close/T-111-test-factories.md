---
id: T-111
title: 테스트 팩토리·시나리오 기반
milestone: M1
size: M
depends_on: [T-106, T-109]
refs: []
branch: test/T-111-test-factories
---

## 목표
이후 도메인 작업이 통합·E2E 테스트를 같은 방식으로 쓰도록 시드 팩토리와 워커 실행 헬퍼를 만든다.

## 범위
- 포함:
  - `tests/helpers/factories.ts`의 `seedOwner`
  - `worker.ts#drainJobs`, `runJobStep`
  - `spawn-worker.ts`
  - `FakeClock`
  - 예제 통합 테스트 3개(드레인·단계 실행·자식 프로세스)
- 제외:
  - 도메인 빌더(`seedProject` 등)는 각 도메인 작업

## 완료 조건
- [x] 예제 통합 테스트 3개(드레인·단계 실행·자식 프로세스)가 통과
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-111
- spec/14-test-plan.md 2.3~2.5
- decisions.md D-183

## 작업 기록
- 2027-01-01 시작 / PR #번호 / 머지 커밋 해시는 다음 작업 브랜치의 decisions.md에 기록
- 2027-01-01 재계획 Step 7: `seedOwner`(`tests/helpers/factories.ts`), `drainJobs`·`runJobStep`(`worker.ts`), 저장 직전 훅(`hooks.ts`, `src/server/jobs/test-hooks.ts`), `spawn-worker.ts`(fork 전용 Redis DB, D-697). `FakeClock`은 기존 `fake-clock.ts`를 재사용. 예제는 `tests/integration/infra/worker-helpers.test.ts`(드레인·단계 실행·자식 프로세스 SIGTERM·SIGKILL).
