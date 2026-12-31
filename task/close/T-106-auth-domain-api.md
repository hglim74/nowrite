---
id: T-106
title: 인증 도메인·API
milestone: M1
size: L
depends_on: [T-102, T-004]
refs: [NFR-401, NFR-402, NFR-403]
branch: feat/T-106-auth-domain-api
---

## 목표
단일 소유자 인증(D-05)을 구현한다. 비밀번호·세션 토큰을 안전하게 저장하고, 무차별 대입을 막고, 계정 생성·비밀번호 재설정은 CLI로만 한다.

## 범위
- 포함:
  - `auth` 모듈: argon2id 비밀번호 해시
  - 세션 토큰은 SHA-256으로 저장하고, 소유자당 최대 10개를 유지한다.
  - IP당 15분 5회 로그인 실패 제한
  - A-01 로그인, A-02 로그아웃, A-03 세션 확인
  - `scripts/create-owner.ts`(`pnpm owner:create`)·비밀번호 재설정 CLI
- 제외:
  - 로그인 화면·인증 경계·보안 헤더는 T-107

## 완료 조건
- [x] 통합 테스트: 6번째 실패 로그인 429 — `tests/integration/api/auth.contract.test.ts` "NFR-403 TOO_MANY_LOGIN_ATTEMPTS: 같은 IP 5회 실패 후 6번째 로그인 → 429 + Retry-After"
- [x] 통합 테스트: 세션 11개째 생성 시 가장 오래된 세션 삭제 — `tests/integration/domain/auth-sessions.test.ts` "NFR-402: 세션 11개째 생성 시 created_at 가장 오래된 세션 삭제"
- [x] 통합 테스트: DB에 토큰 원문 0건 — `tests/integration/domain/auth-sessions.test.ts` "NFR-402: users·sessions 행에 비밀번호·토큰 원문 0건"
- [x] `pnpm owner:create owner`로 계정 생성 후 A-01 200 — `tests/integration/scripts/owner-cli.test.ts` "A-01: pnpm owner:create owner로 만든 계정 로그인 → 200"
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-106, 4.4 P-2
- spec/01-architecture.md 5.4
- spec/12-nfr.md 5.1
- spec/design/08-api.md 2.1·3.1 A-01~A-03
- spec/design/07-data-model.md 5.1·5.2
- decisions.md D-05, D-450~D-469, D-566~D-571

## 작업 기록
- 2026-12-30 시작 / PR #20 / 머지 커밋 해시는 머지 후 decisions.md에 기록(D-348 방식)
