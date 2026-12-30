---
id: T-601
title: 검토 기록 API·화면
milestone: M6
size: M
depends_on: [T-307, T-208, T-503]
refs: [FR-442, FR-480, FR-490, FR-491]
branch: feat/T-601-review-log
---

## 목표
작가가 프로젝트의 저작권 보고서·승인 이력·기준값 변경 이력을 한 화면에서 찾아보고, 보고서마다 무보장 고지를 확인할 수 있게 한다.

## 범위
- 포함:
  - C-01~C-04·C-07 조회 API
  - 화면 5.8 검토 기록(보고서·승인 이력 탭)·5.8.1 보고서 상세
  - 기준값 설정 탭(FR-442 UI)
  - 버전 출처 라벨 `created_by`·`source` 표기(FR-490)
  - 무보장 고지(FR-491)
- 제외:
  - 내보내기 C-08~C-10·J12는 T-602
  - 무결성 검증 C-06·불일치 알림은 T-603

## 완료 조건
- [ ] FR-480 AC 통과
- [ ] `notices.spec.ts` 4곳 고지 스냅샷 통과(DoD-09)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-601
- spec/requirements/06-fr-copyright.md FR-442, FR-470, FR-480, FR-490, FR-491
- spec/design/08-api.md 2.6 C-01~C-04·C-07, 3.6
- spec/design/11-ui-screens.md 5.8, 5.8.1, 6.6
- spec/design/07-data-model.md 5.17, 5.18, 5.20, 6.8
- spec/13-edge-cases-acceptance.md 4.4 GWT-480-1·491-1, 5.2 DoD-09
- spec/14-test-plan.md 7.3 `notices.spec.ts`, 10.1

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
