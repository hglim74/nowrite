---
id: T-101
title: enum·공통 타입·상태/에러 코드 상수
milestone: M1
size: M
depends_on: [T-005, T-010]
refs: [FR-370, DoD-11, DoD-12]
branch: feat/T-101-enums-common-types
---

## 목표
스키마와 도메인 코드가 같은 코드값을 쓰도록 enum, JSON 타입, 상태 코드 상수, 에러 코드 상수를 먼저 정의한다. 명세 표와 코드 상수가 1:1로 맞는지 테스트로 고정한다.

## 범위
- 포함:
  - `src/db/schema/enums.ts`(07 4.3을 그대로 옮김)
  - `src/db/schema/json-types.ts`
  - 02 9.3 상태 코드 상수
  - 에러 코드 상수 `src/server/errors/codes.ts`(08 6.1·6.3)와 메시지 카탈로그
- 제외:
  - 테이블 스키마는 T-102~T-104

## 완료 조건
- [ ] `codes.ts` ↔ 08 6.1·6.3 스냅샷 테스트 통과(DoD-11)
- [ ] 메시지 카탈로그 단위 테스트 통과: 모든 `message` 120자 이하, 13 DoD-12 금지 패턴 0건
- [ ] enum 값 ↔ 02 9.1 1:1 단위 테스트 통과
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-101
- spec/design/07-data-model.md 4.1~4.3, 12.1
- spec/02-state-machines.md 9.1~9.3
- spec/design/08-api.md 6.1~6.3
- spec/13-edge-cases-acceptance.md 3.1, 5.3 DoD-11·DoD-12

## 작업 기록
- 2026-12-29 시작 / PR #번호 / 머지 커밋 해시
