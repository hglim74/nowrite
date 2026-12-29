---
id: T-003
title: 환경 변수 로더와 .env.example
milestone: M0
size: S
depends_on: [T-001]
refs: [NFR-404]
branch: feat/T-003-env-loader
---

## 목표
워커와 웹이 같은 설정을 쓰고, 설정이 잘못되면 시작하자마자 실패해야 한다. 환경 변수를 zod 스키마 한 곳(`src/server/config/env.ts`)에서 관리한다.

## 범위
- 포함:
  - `src/server/config/env.ts`에서 zod로 검증하고, 실패하면 누락되거나 잘못된 변수 이름을 출력한 뒤 종료 코드 1로 끝낸다.
  - `.env.example`에는 01 9장, 09 13장, 12-nfr 11장 추가분의 키를 전부 넣는다.
  - 교차 검증을 넣는다: `COPYRIGHT_TEXT_WARN_CHARS < COPYRIGHT_TEXT_BLOCK_CHARS`.
  - fake 공급자를 지원한다: `LLM_PROVIDER`·`WEB_SEARCH_PROVIDER`·`EMBEDDING_PROVIDER=fake`.
- 제외:
  - 실제 DB 스키마는 T-101~T-104
  - 01 9장 본문에 환경 변수를 추가하는 명세 개정은 T-010

## 완료 조건
- [x] 단위 테스트: 필수 값이 없으면 변수 이름을 출력하고 종료 코드 1
- [x] 단위 테스트: 경고 기준값 ≥ 차단 기준값이면 실패
- [x] 단위 테스트: `.env.example` 키 집합 = zod 스키마 키 집합
- [x] `pnpm tsx -e "import('./src/server/config/env.ts')"`가 종료 코드 0
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 6, 2.3 T-003
- spec/01-architecture.md 9장
- spec/design/09-jobs-llm-pipeline.md 13장
- spec/12-nfr.md 11장

## 작업 기록
- 2026-12-29 시작 / PR #4 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-29 완료 조건 확인(Step 6)
  - ① `tests/unit/config/env.test.ts` `NFR-404 T-003①`: 필수 4개 누락·빈 문자열·형식 오류에서 이름 출력 + `exit(1)`, 값(센티널) 출력 0회. PASS
  - ② `NFR-404 T-003②`: (20,20)·(50,20) 실패(path `COPYRIGHT_TEXT_WARN_CHARS`), (19,20) 성공. PASS
  - ③ `NFR-404 T-003③`: `.env.example` 키 = `envSchema` 키 = 01 9장 표 키(39개, D-257). PASS
  - ④ `cp .env.example .env && pnpm tsx -e "import('./src/server/config/env.ts')"` 종료 코드 0, `DATABASE_URL` 줄을 지우면 `- DATABASE_URL: 필수 값이 없습니다` 출력 후 종료 코드 1. PASS
  - `pnpm test` 25/25 통과, `pnpm format:check` 종료 코드 0
- DoW(15 0.1)
  - 1 보류: 브랜치 `feat/T-003-env-loader`에서 작업 중. 원격이 없어 PR·CI·squash merge 대기(D-213)
  - 2 충족: 커밋 본문 `Refs: T-003`(323c4c7, 이후 Step 7 커밋도 동일)
  - 3 충족: 새 테스트 이름 전부 `NFR-404 T-003…`(D-253)
  - 4 충족: 01 8.2-3·9와 9장(`ANTHROPIC_API_KEY` 필수 조건, 빈 문자열·`.env.example` fake 머리말)을 고치고 D-249~D-251·D-259에 기록
  - 5 해당 없음: 새 변수 없음(01 9장 키 39개 그대로)
  - 6 경고 단계: 커버리지 임계값은 T-607 이전이라 경고만, 커버리지 설정은 T-007
- 2026-12-29 통합 검증(Step 7)
  - `pnpm install --frozen-lockfile` 후 `typecheck`·`lint`·`format:check`·`test`(25/25)·`build` 모두 종료 코드 0. `build`에 Next 경고 없음
  - 15 2.1 단계 6 재현: 완료 조건 ④와 같은 결과(0 / `DATABASE_URL` 출력 후 1)
  - 비밀값: 추적 파일 `git grep "sk-ant-[A-Za-z0-9]"` 0건(테스트의 가짜 센티널 `sk-ant-SENTINEL`만 해당), `.env`는 ignored
  - PR·squash merge·`close/` 이동은 원격 생성·push 승인 뒤로 미룬다(D-213)
