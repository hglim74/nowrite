---
id: T-107
title: 로그인 화면·인증 경계
milestone: M1
size: M
depends_on: [T-106, T-009]
refs: [NFR-401, NFR-405, NFR-406]
branch: feat/T-107-login-auth-boundary
---

## 목표
로그인 화면을 만들고, 로그인 API와 헬스 체크를 뺀 모든 라우트가 세션 없이는 열리지 않게 한다. CSRF·보안 헤더·본문 크기 제한도 함께 적용한다.

## 범위
- 포함:
  - `/login` 화면(11 5.0)
  - `(app)/layout.tsx`의 `requireOwner`
  - Origin 검사
  - 보안 헤더: CSP·`frame-ancestors`·`nosniff`·`Referrer-Policy`·운영 HSTS
  - 요청 본문 1MiB 초과 시 413(NFR-405)
  - 라우트 목록 자동 테스트
- 제외:
  - 인증 도메인·A-01~A-03 API·로그인 실패 제한은 T-106

## 완료 조건
- [x] 라우트 목록 자동 테스트: `/api/auth/login`·`/api/health` 외 전 라우트 무세션 401/리다이렉트(NFR-401)
- [x] Origin 불일치 403
- [x] 1MiB+1B 본문 413
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-107, 4.4 P-2
- spec/design/11-ui-screens.md 5.0
- spec/12-nfr.md 5.1·5.2·5.4
- spec/design/08-api.md 1.3
- spec/01-architecture.md 5.4

## 작업 기록
- 2026-12-31 시작
- 2026-12-31 완료 조건·DoW 확인(D-648), 주제별 커밋 6개 + close 이동. PR #번호 / 머지 커밋 해시는 머지 뒤 적는다
