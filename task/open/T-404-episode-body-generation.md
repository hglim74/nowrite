---
id: T-404
title: 본문 생성 J3
milestone: M4
size: L
depends_on: [T-403, T-209]
refs: [FR-220, FR-221, FR-222, FR-223, FR-231, FR-232, FR-241, FR-242, NFR-105]
branch: feat/T-404-episode-body-generation
---

## 목표
승인된 비트와 기획 문서·상태 기록을 토큰 예산 안에서 맥락으로 묶어 회차 본문을 생성하고, 분량이 맞지 않으면 자동으로 재조정한다.

## 범위
- 포함:
  - `episode-context.ts` 토큰 예산·6단계 축소(D-63·D-64)
  - 비트 구간 마커 `<<<BEAT k>>>`(D-61)
  - 분량 검사·자동 재조정 최대 2회(D-65)
  - 비트 단위·전체 재생성 E-09·E-10(FR-241·242)
  - 회차 작업 진행 표시·취소(FR-223)
  - NFR-105 측정 로그
  - 검사 없이 본문 생성까지만 검증(4.4 P-6)
- 제외:
  - 일관성 검사 J6·검사 합류는 T-405
  - 본문 직접 편집·되돌리기는 T-406
  - 실제 모델 생성 품질 평가(EV-GN)는 T-412

## 완료 조건
- [ ] 해당 FR(FR-220~223·231·232·241·242) AC 통과
- [ ] 14 4.6 토큰 예산 단위 테스트 통과(AC-221-5)
- [ ] 4,499자 본문 → `below`
- [ ] 비트 k 재생성 시 k 밖 구간 바이트 동일
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-404, 4.4 P-6
- spec/requirements/04-fr-episodes.md FR-220~223, FR-231, FR-232, FR-241, FR-242
- spec/design/08-api.md 2.4, 3.4 E-09·E-10
- spec/design/09-jobs-llm-pipeline.md 1.4, 6.2, 7.4
- spec/design/10-prompts-templates.md 4.2, 4.3
- spec/design/07-data-model.md 5.11
- spec/12-nfr.md 2.2
- spec/14-test-plan.md 4.3, 4.6
- decisions.md D-61, D-63, D-64, D-65

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
