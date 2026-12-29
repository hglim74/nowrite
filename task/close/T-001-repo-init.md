---
id: T-001
title: 저장소 초기화와 도구 체인 구성
milestone: M0
size: M
depends_on: []
refs: [NFR-408]
branch: chore/T-001-repo-init
---

## 목표
저장소에는 명세 문서만 있고 코드가 없다. 이후 모든 작업이 기댈 Next.js 16 + TypeScript 단일 패키지 저장소와 린트·포맷 도구, 스크립트 체계를 먼저 갖춘다.

## 범위
- 포함:
  - Node.js 24, pnpm 10(corepack), Docker Compose v2 버전을 확인한다(15 2.1 단계 1).
  - `/tmp/nowrite-scaffold`에 `create-next-app@16`(App Router, src 디렉터리, Tailwind, ESLint, `@/*` 경로 별칭)을 만든 뒤 `rsync -a --exclude .git`으로 옮긴다. `spec/`과 `task/`는 건드리지 않는다(D-191).
  - 다음 설정 파일을 작성한다.
    - `.nvmrc`(`24`), `.npmrc`(`save-exact=true`)
    - `package.json`의 `packageManager`·`engines.node >=24`
    - `tsconfig.json`(01 7.2), `.prettierrc.json`, `.prettierignore`(`spec/**`), `eslint.config.mjs`(01 7.8), `.gitignore`
  - 01 4.1 스크립트 표 전체를 `package.json`에 등록한다. 대상 파일이 아직 없는 스크립트는 해당 작업에서 동작하게 한다.
  - husky와 lint-staged를 설정해 커밋할 때 검사가 돌게 한다.
- 제외:
  - 로컬 인프라(`docker-compose.yml`, `init.sql`)는 T-002
  - 환경 변수 로더는 T-003
  - 테스트 설정은 T-007, CI는 T-008, shadcn/ui·TanStack Query 초기화는 T-009

## 완료 조건
- [ ] `node -v` → `v24.*`, `pnpm -v` → `10.*`, `docker compose version` → `v2.*`
- [x] `pnpm install`이 성공하고 `pnpm-lock.yaml`이 생성됨
- [x] `pnpm typecheck && pnpm lint && pnpm format:check`가 종료 코드 0
- [x] lint 위반 파일을 커밋하면 lint-staged가 커밋을 거부함
- [x] `pnpm build`가 종료 코드 0
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 1~4, 2.3 T-001
- spec/01-architecture.md 4장·4.1·7.2·7.8
- decisions.md D-27·D-191

## 작업 기록
- 2026-12-28 시작 / PR #1 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-28 도구 체인 확인(Step 1): `node -v` → `v24.24.0`(nvm 0.42.0, `nvm alias default 24`, 시스템 Node v26.7.0은 유지), `pnpm -v` → `10.34.10`(corepack), `docker compose version` → 미설치
- 사용자 조치 필요: Docker Engine + Compose v2 설치(sudo 권한 없음, D-212). 설치 후 `docker compose version`이 `v2.*`인지 확인한다
- 2026-12-28 새 클론 통합 검증(Step 10): `git clone -b chore/T-001-repo-init` 후 `pnpm install --frozen-lockfile && pnpm typecheck && pnpm lint && pnpm format:check && pnpm build` 종료 코드 0. 첫 시도에서 `.next/types`가 없어 `layout.tsx`의 `LayoutProps`가 TS2304로 실패해 props 타입을 직접 적도록 고쳤다(D-218 정정). 원 저장소 `pnpm build` 종료 코드 0, `git diff --stat master -- spec` 결과 없음
- 2026-12-28 lint-staged 거부 확인(Step 9): `export const x: any = 1;` 커밋이 `@typescript-eslint/no-explicit-any`로 거부됨
- DoW 점검: 1 브랜치 `chore/T-001-repo-init`는 만들었으나 GitHub 원격이 없어 PR·squash merge 미완(D-213) / 2 `master..HEAD` 커밋 4개 모두 `Refs: T-001` / 3·6 새 테스트 없음(테스트 설정은 T-007) / 4 명세와의 차이는 `build` 임시값(D-206)뿐이고 T-006 작업 파일로 인계 / 5 새 환경 변수 없음
- 남은 조치: (1) Docker Engine + Compose v2 설치 후 완료 조건 1 확인 (2) GitHub 원격 생성·push·PR·squash merge 여부를 사용자가 승인하면 같은 PR에서 `git mv task/in-progress/T-001-repo-init.md task/close/`
