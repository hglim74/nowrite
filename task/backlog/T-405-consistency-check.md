---
id: T-405
title: 일관성 검사 J6·검사 합류
milestone: M4
size: L
depends_on: [T-404, T-307]
refs: [FR-230, FR-233, FR-234, FR-235, NFR-106]
branch: feat/T-405-consistency-check
---

## 목표
생성된 본문이 설정·이전 회차와 모순되는지 검사하고, 일관성 검사와 저작권 검사가 모두 끝났을 때 한 번만 회차 상태를 바꾼다.

## 범위
- 포함:
  - J6 일관성 검사 11개 항목(D-66)
  - 심각도 코드 표(D-142)
  - J5 ∥ J6 검사 합류(D-122)
  - 전이 TE-11·TE-12·TE-13
  - 회차 저작권 검사 결과 반영(FR-235)
  - NFR-106 측정 로그
  - 회차 차단 회피 경로 테스트 GWT-462-2·EC-EP-10(회차 `blocked`가 TE-12로 처음 생긴다, D-744)
- 제외:
  - 저작권 검사 항목·게이트는 T-301~T-307
  - 재검사 제출(TE-15)은 T-406
  - 실제 모델 일관성 평가(EV-CS)는 T-412

## 완료 조건
- [ ] FR-230·233~235 AC 통과
- [ ] 합류 경합(두 작업 동시 완료) 테스트에서 전이 1회만 실행
- [ ] GWT-462-2·EC-EP-10 통합 테스트(`copyright/gate.test.ts`) 통과
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-405
- spec/requirements/04-fr-episodes.md FR-230, FR-233~235
- spec/design/09-jobs-llm-pipeline.md 1.7, 3.3, 7.7
- spec/design/10-prompts-templates.md 5.1
- spec/design/07-data-model.md 5.13
- spec/02-state-machines.md 5.2 TE-11~13
- spec/12-nfr.md 2.2
- spec/14-test-plan.md 5.2
- decisions.md D-66, D-122, D-142

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
