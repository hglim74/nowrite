---
id: T-009
title: UI 기반 구성
milestone: M0
size: S
depends_on: [T-001]
refs: []
branch: feat/T-009-ui-foundation
---

## 목표
모든 화면이 같이 쓰는 디자인 시스템, 서버 상태 관리, API 클라이언트를 먼저 갖춘다(D-31·D-152).

## 범위
- 포함:
  - Tailwind 4와 shadcn/ui를 초기화한다.
  - 루트 레이아웃은 `lang="ko"`로 하고 TanStack Query 5 Provider를 넣는다.
  - `lib/api-client.ts`에서 공통 에러 형식을 처리한다.
  - `lib/ui/labels.ts`에 상태 코드를 한국어 라벨로 바꾸는 골격을 만든다.
- 제외:
  - 개별 화면은 15 3장의 각 화면 작업
  - Playwright 설정 자체는 T-007

## 완료 조건
- [x] `pnpm build` 통과
- [x] Playwright 스모크 테스트 1개: `/`에 shadcn `Button`이 렌더됨
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.3 T-009
- spec/design/11-ui-screens.md 1장
- decisions.md D-31·D-152·D-159

## 작업 기록
- 2026-12-29 시작 / PR #15 / 머지 커밋 해시는 머지 후 decisions.md에 기록(D-348 방식)
