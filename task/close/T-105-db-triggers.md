---
id: T-105
title: DB 트리거·제약
milestone: M1
size: L
depends_on: [T-102, T-103, T-104]
refs: [FR-471, NFR-501, NFR-502, NFR-504]
branch: feat/T-105-db-triggers
---

## 목표
증빙 기록이 앱 계정으로 바뀌거나 지워지지 않고, 승인 게이트를 DB 수준에서 우회할 수 없도록 07 9장의 트리거와 제약을 만든다.

## 범위
- 포함:
  - append-only 트리거 11개
  - `plan_revisions` 제한 갱신(`plan_revisions_guard`)
  - `projects`·`documents` DELETE 금지
  - `episodes`는 `pending`만 DELETE 허용(`episodes_delete_guard`)
  - `approvals` 게이트 트리거(`approvals_gate_check`, D-95)
  - `tests/integration/db/triggers.test.ts`
- 제외:
  - 트리거 무력화 탐지(NFR-505) 측정은 T-609

## 완료 조건
- [x] `tests/integration/db/triggers.test.ts`: 11개 테이블 각각 `nowrite_app`으로 UPDATE·DELETE → `append_only_table` 오류(EC-CR-18)
- [x] `block` 보고서 대상 `approvals` INSERT 거부
- [x] 사유 9자 `warn` 승인 INSERT 거부
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-105
- spec/design/07-data-model.md 9.1~9.6
- spec/14-test-plan.md 5.5
- spec/12-nfr.md 6.1
- spec/13-edge-cases-acceptance.md 2.4 EC-CR-18
- decisions.md D-95

## 작업 기록
- 2027-01-01 시작. A: 0005 append-only·삭제 가드·episodes 가드(D-689). B: 0006 plan_revisions_guard·approvals_gate_check, 9.6 표 대조(D-690). 로컬 CI 녹색(unit 1953, integration 299, e2e 18).
