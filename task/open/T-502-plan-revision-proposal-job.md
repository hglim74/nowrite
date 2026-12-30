---
id: T-502
title: 조정안 생성 J4
milestone: M5
size: L
depends_on: [T-501, T-202]
refs: [FR-310, FR-311, FR-320, FR-322, FR-330]
branch: feat/T-502-plan-revision-proposal-job
---

## 목표
조정 요청을 받아 J4 `plan_revision` 작업으로 늘리기·줄이기 조정안을 만들고, 진행·취소·실패를 작가에게 보여 준다.

## 범위
- 포함:
  - 늘리기 1안·줄이기 압축안 2~3개(D-75)
  - 떡밥 처리 4종(D-77)
  - R-02~R-04
  - 진행·취소·실패
- 제외:
  - 조정 승인·거절(R-05·R-06)은 T-503
  - ④⑤ 남은 구간 재구성은 T-504

## 완료 조건
- [ ] FR-310·311·320·322·330 AC 통과
- [ ] 확정 구간 아크를 바꾼 조정안은 출력 스키마 오류로 재요청
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-502
- spec/requirements/05-fr-plan-revision.md FR-310, FR-311, FR-320, FR-322, FR-330
- spec/02-state-machines.md 7.2 TP-00·01·02
- spec/design/08-api.md 2.5 R-02~R-04, 3.5
- spec/design/09-jobs-llm-pipeline.md 1.5, 5.5, 7.6
- spec/design/10-prompts-templates.md 7
- spec/13-edge-cases-acceptance.md 2.3 EC-PR-12
- decisions.md D-75, D-77

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
