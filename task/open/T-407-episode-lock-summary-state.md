---
id: T-407
title: 확정·요약·상태 기록
milestone: M4
size: L
depends_on: [T-405, T-305, T-209, T-208]
refs: [FR-250, FR-252, FR-253, FR-254, FR-461]
branch: feat/T-407-episode-lock-summary-state
---

## 목표
검토를 마친 회차를 확정하고, 확정본으로 회차 요약과 상태 기록(인물·떡밥·공개 정보)을 갱신해 다음 회차 생성의 근거로 쓴다.

## 범위
- 포함:
  - E-16 확정 TE-17
  - `warn` 판정 시 사유 입력 후 확정(FR-461 회차)
  - J8 회차 요약
  - J9 상태 기록 결정적 병합(D-67·D-68)
  - 동일인 판정(D-143)
  - E-17 요약·상태 기록 재실행(FR-254)
  - 확정본 J10·J11 색인 등록
- 제외:
  - 상태 기록 뷰어는 T-408
  - 확정 모달 화면은 T-411
  - 실제 모델 요약 평가(EV-SM)는 T-412

## 완료 조건
- [ ] FR-250·252~254 AC 통과
- [ ] 확정 후 `as_of_episode = n` 스냅샷 1행
- [ ] 요약 실패 → n+1화 비트 생성 422 → 재실행 성공 후 비트 생성 가능
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-407
- spec/requirements/04-fr-episodes.md FR-250, FR-252~254
- spec/requirements/06-fr-copyright.md FR-461
- spec/design/08-api.md 2.4, 3.4 E-16·E-17
- spec/design/09-jobs-llm-pipeline.md 1.9~1.11, 3.1, 3.2, 7.8
- spec/design/10-prompts-templates.md 6.1, 6.2
- spec/design/07-data-model.md 5.14, 5.15, 10장
- spec/02-state-machines.md 5.2 TE-17, 5.4, 6.4
- spec/14-test-plan.md 5.2
- decisions.md D-67, D-68, D-143

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
