---
id: T-409
title: 근거 문서 변경의 회차 영향
milestone: M4
size: S
depends_on: [T-401, T-208]
refs: [FR-270]
branch: feat/T-409-source-doc-episode-impact
---

## 목표
진행 중 회차의 근거 기획 문서가 바뀌어 승인되면 그 회차를 비트 초안으로 되돌리고, 회차 작업 중에는 문서 승인을 막는다.

## 범위
- 포함:
  - TD-11 → TE-18 리셋(D-40)
  - 회차 작업 실행 중 문서 승인 거절 `EPISODE_JOB_RUNNING`
  - 리셋 배너 표시 데이터
- 제외:
  - 리셋 배너의 회차 에디터 E2E(GWT-270-1)는 T-411
  - 회차 조정에 따른 회차 폐기·삭제(FR-271)는 T-503

## 완료 조건
- [ ] FR-270 AC 통과
- [ ] 회차 작업 실행 중 문서 승인 시 409 `EPISODE_JOB_RUNNING`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-409, 4.4 P-6
- spec/requirements/04-fr-episodes.md FR-270
- spec/02-state-machines.md 2.3 TD-11, 3.3, 5.2 TE-18
- spec/design/09-jobs-llm-pipeline.md 4.2
- spec/13-edge-cases-acceptance.md 2.2
- decisions.md D-40

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
