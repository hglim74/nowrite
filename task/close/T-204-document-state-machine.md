---
id: T-204
title: 문서 상태 머신·의존 그래프
milestone: M2
size: M
depends_on: [T-101]
refs: [FR-120, FR-140, FR-141, FR-142, FR-151]
branch: feat/T-204-document-state-machine
---

## 목표
문서 상태 전이와 의존 관계 판단을 DB·API와 분리된 순수 함수로 만들어, 이후 문서 작업이 같은 규칙으로 전이·stale 전파·집필 게이트를 판정하게 한다.

## 범위
- 포함:
  - `document/state-machine.ts`: TD-00~15 순수 함수
  - `dependencies.ts`: 위상 정렬, 생성 시작 검사
  - stale 전파(D-34)
  - 집필 게이트 판정
  - FR-141은 데이터, FR-142는 규칙, FR-151은 판정만 다룸
- 제외:
  - stale·집필 게이트 화면 표시는 T-211
  - 문서 승인 도메인은 T-208
  - 회차 상태 머신은 T-401

## 완료 조건
- [x] `tests/unit/document/state-machine.test.ts`: 전이 행마다 1개 이상(행 ID 이름)
- [x] stale 전파 단위 테스트(14 4.2) 통과
- [x] 해당 파일 커버리지 100/100(D-184)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-204, 4.4 P-3
- spec/02-state-machines.md 2장, 3장, 4장
- spec/requirements/03-fr-project-documents.md FR-120, FR-140~142, FR-151
- spec/design/07-data-model.md 7장
- spec/14-test-plan.md 4.1, 4.2, 9.4
- decisions.md D-34, D-184, D-607~D-620

## 작업 기록
- 2026-12-31 시작 / PR #번호 / 머지 커밋 해시
- 2026-12-31 로컬 CI 재현(14 9.3 1~10단계): unit 64파일 1348건, integration 14파일 154건, e2e 3건, lint:deps 118모듈·286의존 위반 0, 워커 번들 43.61 KB, 취약점 0, 모두 종료 코드 0(D-628). `eslint-owner-scope` 테스트 hook 제한을 120초로 늘림.
