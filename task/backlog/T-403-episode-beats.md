---
id: T-403
title: 비트 생성·편집·승인
milestone: M4
size: L
depends_on: [T-402, T-202, T-209]
refs: [FR-210, FR-211, FR-212, FR-213, FR-243]
branch: feat/T-403-episode-beats
---

## 목표
본문 생성 전에 회차의 장면 단위 계획(비트)을 AI로 만들고, 사람이 고친 뒤 승인할 수 있게 한다.

## 범위
- 포함:
  - J2 비트 생성·재생성
  - 비트 형식(D-60)
  - E-03~E-08(생성·편집·승인·다시 열기·버전 목록·버전 원문)
  - 비트 승인 가드 `G-BEATS`
  - 비트 다시 열기 TE-16(FR-243)
  - 아웃라인 항목 없음 `outline_missing`(D-62)
  - 근거 문서 변경 표시 `basis_outdated`(D-130)
  - T-404와 이어서 M3과 병렬 진행 가능(4.4 P-6)
- 제외:
  - 본문 생성 J3는 T-404
  - 비트 패널·드래그 정렬 화면은 T-411

## 완료 조건
- [ ] FR-210~213·243 AC 통과
- [ ] 비트 2개로 승인 요청 시 422 `BEATS_INVALID`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-403, 4.4 P-6
- spec/requirements/04-fr-episodes.md FR-210~213, FR-243
- spec/design/08-api.md 2.4, 3.4 E-03~E-08
- spec/design/09-jobs-llm-pipeline.md 1.3, 7.3
- spec/design/10-prompts-templates.md 4.1
- spec/design/07-data-model.md 5.10
- spec/02-state-machines.md 5.2 TE-01~06·TE-16
- decisions.md D-60, D-62, D-130

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
