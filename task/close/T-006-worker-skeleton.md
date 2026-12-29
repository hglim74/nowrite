---
id: T-006
title: 워커 프로세스 골격
milestone: M0
size: M
depends_on: [T-004]
refs: [NFR-305, NFR-701]
branch: feat/T-006-worker-skeleton
---

## 목표
생성과 검사는 모두 BullMQ 워커에서 비동기로 처리한다(C-4, D-03). 워커는 웹과 분리된 별도 프로세스로 띄우고, 안전하게 종료되며, 살아 있는지 확인할 수 있어야 한다.

## 범위
- 포함:
  - `worker/index.ts`가 큐 3개(`generation`·`check`·`maintenance`)를 등록하고, `registry.ts`로 작업 핸들러를 매핑한다.
  - SIGTERM을 받으면 진행 중인 작업을 최대 30초 기다린 뒤 종료한다.
  - 하트비트를 15초마다 기록한다. 키는 `nowrite:worker:heartbeat`, TTL은 45초다.
  - `tsup.config.ts`로 `dist/worker/index.js`를 빌드하고, `pnpm dev:worker`를 지원한다.
  - `package.json` `build`를 `next build && tsup`으로 복원한다(D-206).
- 제외:
  - 작업 등록·reconciler는 T-109
  - 모니터링·알림(`AlertSink`)은 T-605

## 완료 조건
- [x] `pnpm dev:worker` 로그에 `worker.started`가 큐마다 1줄씩, 모두 3줄 — 2026-12-29 실측: `generation`(2)·`check`(4)·`maintenance`(2) 각 1줄, 모두 3줄
- [x] Redis 하트비트 키 TTL ≤ 45초 — 실측 TTL 35·34초, 값에 `at`·`version`·`queues` 3개, 15초 뒤 `at` 갱신(02:28:15.806Z → 02:28:30.816Z), `/api/health` `worker: "ok"`
- [x] `kill -TERM` 후 30초 안에 종료 코드 0으로 끝남 — `node dist/worker/index.js` 종료 코드 0·0.03초, `tsx worker/index.ts` 종료 코드 0·0.08초, `tsx watch`(dev)도 `worker.stopped` 후 종료
- [x] `pnpm build` 후 `dist/worker/index.js` 존재 — `rm -rf dist && pnpm build` 종료 코드 0, `dist/worker/index.js` 18,813바이트, `/api/health` ƒ 유지
- [x] 0.1 공통 완료 조건(DoW) 6개 — typecheck·lint·format:check·test(101개) 통과, 새 테스트 이름에 추적 ID 있음, skip·only 없음, 명세 동기화(Step 7), 새 환경 변수 없음, 커버리지 임계값은 T-607 전이라 경고만

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 9, 2.3 T-006
- spec/01-architecture.md 2.4
- spec/design/09-jobs-llm-pipeline.md 1장
- decisions.md D-134·D-175

## 작업 기록
- 2026-12-29 시작 / PR #7 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-29 실제 Redis(6380, D-277) 검증: 완료 조건 ①~④ 통과. dev 로그는 pino-pretty 형식이라 `event: "worker.started"` 줄로 셌다.
