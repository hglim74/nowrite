---
id: T-008
title: CI 파이프라인
milestone: M0
size: M
depends_on: [T-001, T-007]
refs: [NFR-404, NFR-408]
branch: ci/T-008-ci-pipeline
---

## 목표
모든 작업의 공통 완료 조건(DoW 1)은 "PR이 CI 전체 단계를 통과"하는 것이다. 보안 검사와 레이어 의존 규칙도 CI에서 강제한다.

## 범위
- 포함:
  - `.github/workflows/ci.yml`에 14 9.3의 1~5단계와 7~10단계를 넣는다.
  - `.dependency-cruiser.cjs`로 01 3.3 레이어 규칙을 검사한다.
  - gitleaks 비밀값 검사와 `pnpm audit`을 넣는다.
  - GitHub `main` 브랜치를 보호한다(PR 필수, CI 필수).
- 제외:
  - 14 9.3의 6단계는 T-202에서 추가
  - 14 9.3의 11단계는 T-607에서 추가

## 완료 조건
- [x] 임의의 PR에서 CI가 녹색 — PR #9 실행 52464448531: `static`·`unit`·`integration (1~4)`·`build-e2e`·`ci` 모두 통과
- [x] lint 위반을 넣은 PR에서 CI가 빨강 — PR #10(`console.log`) 실행 52464613117: `static`의 `Lint (3)` 실패 → `ci` 실패, PR 닫고 브랜치 삭제
- [x] `lint:deps`가 01 3.3 위반 import 예제를 실패로 잡음 — 회귀 테스트 `tests/unit/config/dependency-cruiser.test.ts`(D-321) + PR #11 실행 52464617932: `Lint layer rules (3)` 실패 → `ci` 실패
- [x] gitleaks가 테스트용 가짜 키 커밋을 잡음 — 로컬 임시 클론 확인(D-327) + PR #12(무효 `sk-ant-` 키) 실행 52464624388: `Secret scan (5)` 실패 → `ci` 실패, PR 닫고 원격·로컬 브랜치 삭제
- [x] 0.1 공통 완료 조건(DoW) 6개 — CI 전체 단계 통과(1), 새 테스트 이름에 추적 ID(`T-008③`)·skip·only 없음(2·3), 명세 동기화 14 9.3·9.4, 01 3.3·4장·7.8·7.10, 15 2.1(D-320~D-331)(4), 새 환경 변수 없음(5), 커버리지 임계값은 T-607 전이라 경고만(6)

> 주의: 현재 로컬 브랜치는 `master`이고 명세의 기본 브랜치는 `main`이다. 원격을 만들 때 `main`으로 맞춰야 한다.

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 11, 2.3 T-008
- spec/14-test-plan.md 9.3
- spec/01-architecture.md 3.3·7.10

## 작업 기록
- 2026-12-29 시작 / PR #9 / squash 해시 9cba6d3(D-331)
- 2026-12-29 선행 작업 squash 해시(D-330, DoW-1 CI 예외 D-322): T-001 d8aa584(#1), T-002 e4297e9(#2), T-010 69e007a(#3), T-003 e6e397b(#4), T-004 a9c5d5e(#5), T-005 242d7e6(#6), T-006 e7b6a97(#7), T-007 cf5df4a(#8)
- 2026-12-29 `main` ruleset `main-protection`(id 30770850, active): PR 필수(승인 0명, squash만), 필수 상태 검사 `ci`(strict), force push·삭제 금지, 우회 대상 없음. `gh api repos/hglim74/nowrite/rules/branches/main` 응답으로 확인했고 `main` 직접 push는 시험하지 않았다
- 2026-12-29 로컬 CI 재현(D-332): `main` 9cba6d3 새 클론(`~/nowrite-t008-verify`, Node 24.24.0·pnpm 10.34.10)에서 `pnpm install --frozen-lockfile` → `format:check` → `lint` → `lint:deps`(위반 0, 42모듈) → `typecheck` → gitleaks v8.30.1 docker 전체 이력(27커밋, 0건) → `pnpm audit --prod --audit-level high`(취약점 0) → `pnpm test --coverage`(15파일 128건) → compose 기동 후 `test:integration --shard=i/4 --coverage --passWithNoTests`(1번 샤드 7건, 2~4번 빈 샤드) → `build` → `test:e2e`(2건) 모두 종료 코드 0. 포트는 클론의 커밋하지 않는 override(5433·6381)와 명령 앞 환경 변수로만 바꿨다. 커버리지가 `src/db/migrations/*.sql`을 파싱하려다 낸 RolldownError(종료 코드 0)는 `coverage.include`를 `src/**/*.{ts,tsx}`로 좁혀 없앴다. 확인 후 컨테이너·볼륨과 클론을 지웠다
