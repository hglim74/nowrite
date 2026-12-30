---
id: T-406
title: 본문 편집·되돌리기·재검사
milestone: M4
size: M
depends_on: [T-405]
refs: [FR-240, FR-244, FR-245]
branch: feat/T-406-episode-edit-revert
---

## 목표
사람이 본문을 직접 고치거나 이전 버전으로 되돌린 뒤 재검사를 받아 검토 단계로 돌아오게 한다.

## 범위
- 포함:
  - E-11~E-15(편집 저장·되돌리기·재검사 제출·버전 목록·버전 원문)
  - `editing` 상태(D-38)
  - 본문 되돌리기(D-70)
  - 본문 30,000자 상한
- 제외:
  - 회차 에디터 화면은 T-411

## 완료 조건
- [ ] FR-240·244·245 AC 통과
- [ ] 구간 수가 다른 버전으로 되돌리기 시 422 `EPISODE_VERSION_INCOMPATIBLE`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-406
- spec/requirements/04-fr-episodes.md FR-240, FR-244, FR-245
- spec/design/08-api.md 2.4, 3.4 E-11~E-15
- spec/design/07-data-model.md 5.11, 8.3
- spec/02-state-machines.md 5.2 TE-14·TE-15
- spec/13-edge-cases-acceptance.md 2.2
- decisions.md D-38, D-70

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
