---
id: T-112
title: server-only 진입 파일 가드
milestone: M1
size: S
depends_on: [T-106]
refs: [NFR-401]
branch: chore/T-112-server-only-guard
---

## 목표
01 3.3-5 "`src/server/**`의 모든 진입 파일은 첫 줄에 `import 'server-only'`"를 실제로 적용해, 클라이언트 번들이 서버 코드(DB·Redis·인증)를 끌어오면 Next 빌드에서 막히게 한다. D-291이 "처음 import하는 작업"으로 미뤘으나 맡은 작업이 없어 T-106 검토(D-569)에서 새로 만들었다.

## 범위
- 포함:
  - `server-only` 패키지 설치(정확한 버전, D-314)
  - `src/server/**` 진입 파일(`src/server/domain/*/index.ts`, `src/server/{http,infra,config,errors,jobs,llm}/**` 공개 파일) 첫 줄 `import 'server-only'`. `src/server/domain/*/schemas.ts`는 예외(01 7.4)
  - 워커 번들 tsup alias로 `server-only`를 빈 모듈로 대체(01 3.3-5)
  - Next 밖에서 같은 코드를 로드하는 경로의 대체: Vitest unit·integration alias, `tsx` CLI(`scripts/create-owner.ts`·`scripts/reset-password.ts` 등)
  - `lib-pure`의 `server-only` 위반 예제(D-325에서 미룬 것)
- 제외:
  - `'use client'` 화면·`requireOwner`·Origin 검사(T-107)

## 완료 조건
- [x] `src/server/**` 진입 파일 전부 첫 줄에 `import 'server-only'`(schemas.ts 예외), 누락을 잡는 단위 테스트 또는 lint 규칙
- [x] `pnpm build`·`pnpm test`·`pnpm test:integration`·`pnpm owner:create`가 그대로 통과
- [x] `tests/fixtures/depcruise` `lib-pure` `server-only` 예제 추가
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/01-architecture.md 3.3-5, 7.4
- decisions.md D-291, D-324, D-325, D-569

## 작업 기록
- 2027-01-01 시작 / PR 머지 커밋 해시는 다음 작업 브랜치의 decisions.md에 기록
- 2027-01-01 재계획 Step 8: `server-only@0.0.1`, `src/server/**` 첫 줄 가드(예외 `schemas.ts`·`http/security-headers.ts`), ESLint `nowrite/server-only-first`·`tests/unit/config/eslint-server-only.test.ts`, Vitest 별칭·tsup 플러그인·`scripts/register-server-only.mjs` 로더 훅, `lib-pure` 예제 `bad-server-only.ts`(D-698).
- 2027-01-01 PR #30 CI `check:prompt-version` 실패 → `PROMPT_VERSION` `20270101.1`, 장르 템플릿 `@2`, A_review 스냅샷 갱신(D-700).
