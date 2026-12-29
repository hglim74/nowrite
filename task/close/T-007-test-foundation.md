---
id: T-007
title: 테스트 기반 구성
milestone: M0
size: M
depends_on: [T-004]
refs: []
branch: test/T-007-test-foundation
---

## 목표
명세는 테스트 이름에 추적 ID를 붙이고(D-178), 단위 테스트에서 I/O를 막고, 테스트에서 실제 LLM 호출을 금지하도록 요구한다. 이 장치를 처음에 깔아야 이후 작업의 완료 조건을 판정할 수 있다.

## 범위
- 포함:
  - 테스트 설정 파일을 만든다: `vitest.config.ts`(unit·integration 프로젝트), `vitest.llm.config.ts`, `playwright.config.ts`.
  - `tests/helpers/`에 다음을 만든다.
    - `no-io.ts`: 단위 테스트에서 DB·네트워크 사용 시 예외
    - `assert-fake.ts`: 실제 공급자 설정이면 테스트를 즉시 실패
    - 네트워크 차단
    - `integration-global.ts`: 템플릿 DB 복제·TRUNCATE를 `DATABASE_MIGRATION_URL` 계정으로 수행
    - Redis 키 접두 `nowrite:test:<workerId>:`
  - 명령별 예제 테스트를 1개 이상 둔다.
- 제외:
  - CI 파이프라인은 T-008
  - 추적성 검사·커버리지 강제는 T-607

## 완료 조건
- [x] `pnpm test && pnpm test:integration && pnpm test:e2e`가 모두 종료 코드 0 — 2026-12-29 한 줄 실행 종료 코드 0: unit 14파일·118개, integration 1파일·7개, E2E(Chromium) 2개
- [x] 단위 테스트에서 `new pg.Pool()`을 호출하면 예외 — `no-io.test.ts` `T-007② D-179 단위 테스트에서 new pg.Pool() → [no-io] 예외` 통과(Client·Redis·Cluster·net.connect 포함 4개)
- [x] `LLM_PROVIDER=anthropic`으로 테스트를 실행하면 즉시 실패 — `pnpm test`·`test:integration`·`test:e2e` 모두 globalSetup의 `[assert-fake] fake가 아닌 공급자: LLM_PROVIDER=anthropic`으로 테스트 파일 실행 전 종료 코드 1
- [x] 0.1 공통 완료 조건(DoW) 6개 — format:check·lint·typecheck·test·build 통과, 새 테스트 이름에 추적 ID 있음, skip·only 없음, 명세 동기화(D-300~D-314), 새 환경 변수 없음(Redis 접두는 헬퍼, D-180), 커버리지 임계값은 T-607 전이라 경고만. PR·머지는 PR 단계에서

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 10, 2.3 T-007
- spec/14-test-plan.md 0장·2.2
- decisions.md D-178~D-181·D-183

## 작업 기록
- 2026-12-29 시작 / PR #8 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-29 명세 갱신: 14 2.1·2.2·7.1, 01 4장·8.1, 15 2.2 (D-300~D-314)
- 2026-12-29 전체 검증(`REDIS_URL=redis://localhost:6380/0`, D-277): 완료 조건 ①~③ 통과, `vitest.llm.config.ts` 실행 종료 코드 0(테스트 0개), `.env`·`.next/`·`dist/`·`test-results/`는 무시 목록에 있음.
