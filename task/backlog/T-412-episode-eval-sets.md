---
id: T-412
title: 회차 평가 세트 EV-CS·EV-GN·EV-SM
milestone: M4
size: M
depends_on: [T-405, T-407]
refs: [NFR-201]
branch: test/T-412-episode-eval-sets
---

## 목표
CI의 fake로는 확인할 수 없는 실제 모델의 일관성 검사·본문 생성·요약 품질을 재도록 회차 평가 세트 3종을 구성하고 실제 API로 실행한다.

## 범위
- 포함:
  - EV-CS 일관성 검사 40건
  - EV-GN 생성 품질 20건(장르 4종 × 5화)
  - EV-SM 요약·상태 기록 20건
  - `tests/llm-eval/` 세트 데이터
  - NFR-201 회차 비용 측정 보조
  - 실제 API 호출이 필요하므로 CI 기본 실행에서 제외(D-182)
- 제외:
  - 저작권 평가 세트(EV-CR)는 T-310
  - 인젝션 회귀 24건(NFR-407)은 T-606

## 완료 조건
- [ ] 실제 API로 1회 실행해 14 3.5 합격 기준 충족
- [ ] 결과를 `reports/llm-eval/<date>.md`에 커밋
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.4 T-412, 4.4 P-7
- spec/14-test-plan.md 3.5
- spec/12-nfr.md 3.2
- decisions.md D-182

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
