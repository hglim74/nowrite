---
id: T-504
title: ④⑤ 남은 구간 재구성
milestone: M5
size: L
depends_on: [T-503, T-206]
refs: [FR-341, FR-342]
branch: feat/T-504-arc-outline-rebuild
---

## 목표
조정 승인 뒤 ④ 전체 구성과 ⑤ 회차별 아웃라인의 남은 구간만 다시 만들고, 확정 구간 내용은 그대로 지킨다.

## 범위
- 포함:
  - 확정 구간 보존 검사(D-76) `LOCKED_RANGE_MODIFIED`
  - ⑤ 1~L화 원문 + (L+1)~N화 결정적 병합
- 제외:
  - J1 문서 생성 작업 자체는 T-206

## 완료 조건
- [ ] FR-341·342 AC 통과
- [ ] ⑤ 재구성본의 1~L화 항목 바이트 동일
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.5 T-504
- spec/requirements/05-fr-plan-revision.md FR-341, FR-342
- spec/02-state-machines.md 7.3
- spec/design/09-jobs-llm-pipeline.md 1.2, 5.8, 7.2.2
- spec/design/10-prompts-templates.md 3.8.2, 3.8.3
- spec/13-edge-cases-acceptance.md 2.3 EC-PR-13
- decisions.md D-76

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
