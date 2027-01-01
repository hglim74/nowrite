---
id: T-207
title: 저작권 검사 골격
milestone: M2
size: L
depends_on: [T-205, T-201, T-105]
refs: [FR-127, FR-128, FR-142, FR-401, FR-402, FR-403, FR-460, FR-470, FR-471]
branch: feat/T-207-copyright-check-skeleton
---

## 목표
문서 승인에 필요한 저작권 보고서가 만들어지도록 검사 작업 J5의 골격(오케스트레이션·항목 레지스트리·판정 집계·보고서 저장)과 검토 요청·재확인 API를 만든다. 검사 항목 6종은 M3에서 구현한다(D-187).

## 범위
- 포함:
  - J5 오케스트레이션
  - 검사 항목 레지스트리
  - `verdict.ts` `aggregateVerdict`(누락 예외)
  - 보고서·발견 사항 저장
  - `report_hash`·`prev_report_hash` 해시 체인(D-87)
  - D-08 제출, D-09 재확인
  - TD-06~10 결과 반영
  - 테스트는 팩토리 주입 `FakeCopyrightItem` 사용(환경 변수 없음)
- 제외:
  - 검사 항목 6종은 T-301~T-306
  - 운영 레지스트리에서 fake 제거는 T-307(D-187)
  - 저작권 검토 패널 화면은 T-308
  - 무결성 검증 API(C-06)는 T-603

## 완료 조건
- [x] FR-127·128·402·403·460·470 AC 통과
- [x] 항목 1개 실패 시 보고서 0건·상태 복귀(GWT-402-*)
- [x] 판정 집계 단위 테스트(14 4.5) 100/100
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-207
- spec/requirements/03-fr-project-documents.md FR-127, FR-128, FR-142
- spec/requirements/06-fr-copyright.md FR-401~403, FR-460, FR-470, FR-471
- spec/design/09-jobs-llm-pipeline.md 1.6, 7.5, 12.4
- spec/design/07-data-model.md 5.18, 5.19, 9.5
- spec/design/08-api.md 2.3·3.3 D-08·D-09
- spec/02-state-machines.md 2.3 TD-06~10, 6.1~6.2
- spec/13-edge-cases-acceptance.md 1.3
- spec/14-test-plan.md 4.5, 8.7
- decisions.md D-87, D-187

## 작업 기록
- 2027-01-01 시작. A(레지스트리·판정 집계·보고서 해시 체인, D-720·D-721)와 B(J5 핸들러·D-08·D-09·TD-06~10, D-722) 구현. 로컬 CI 재현(format·lint·lint:deps·typecheck·unit 2,137·integration 473·build) 통과. GWT-142-1 승인 부분은 T-208. PR #번호 / 머지 커밋 해시
