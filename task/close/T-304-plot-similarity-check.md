---
id: T-304
title: 설정·플롯 유사도 검사
milestone: M3
size: M
depends_on: [T-207, T-202, T-209]
refs: [FR-430]
branch: feat/T-304-plot-similarity-check
---

## 목표
원고의 설정·플롯이 기존 작품과 지나치게 닮았는지 판정하도록 J5 `plot_similarity` 검사 항목을 만든다. 판정은 LLM 점수가 아니라 비관용 일치 요소 수·범주로 결정적으로 내린다.

## 범위
- 포함:
  - LLM 심사(P-CR-PL)
  - 비관용 일치 요소 수·범주 결정적 판정(D-91)
  - pgvector 후보 탐색
- 제외:
  - 임베딩 어댑터·J11은 T-209
  - 운영 레지스트리 등록·fake 제거는 T-307

## 완료 조건
- [x] CF-PL-* 전부 통과(3개+순서 일치 → `block`, 2개 → `warn`)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-304, 4.4 P-5
- spec/requirements/06-fr-copyright.md FR-430
- spec/design/10-prompts-templates.md 2.2, 5.2.4, 5.2.6
- spec/design/09-jobs-llm-pipeline.md 1.6, 7.5
- spec/14-test-plan.md 8.4
- decisions.md D-91

## 작업 기록
- 2027-01-02 시작(Step 31, D-741) / PR #번호 / 머지 커밋 해시
- 2027-01-02 J5 `plot_similarity` 운영 항목: 자체 생성물 pgvector 후보(상위 5개), P-CR-PL 심사(fake), R-PL-1~4 작품 단위 결정적 판정, H2→H3→줄 분할. CF-PL-01~07 단위·통합 통과.
