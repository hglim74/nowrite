---
id: T-310
title: 저작권 평가 세트 EV-CR
milestone: M3
size: M
depends_on: [T-307]
refs: [NFR-407]
branch: test/T-310-copyright-eval-set
---

## 목표
CI의 fake로는 확인할 수 없는 실제 모델의 저작권 판정 품질을 재도록 평가 세트 EV-CR 80건을 구성하고 실제 API로 실행한다.

## 범위
- 포함:
  - EV-CR 80건(항목당 20: `block` 7·`warn` 7·`pass` 6) 구성
  - `tests/llm-eval/`, `vitest.llm.config.ts`
  - `pnpm test:llm-eval` 실행 스크립트
  - 실제 API 호출이 필요하므로 CI 기본 실행에서 제외(D-182)
- 제외:
  - 인젝션 회귀 24건(NFR-407)은 T-606
  - 다른 평가 세트(EV-CS·EV-GN·EV-SM)는 T-412

## 완료 조건
- [ ] 실제 API로 1회 실행해 14 3.5 합격 기준 충족
- [ ] 결과를 `reports/llm-eval/<date>.md`에 커밋
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-310
- spec/14-test-plan.md 3.5
- spec/12-nfr.md 5.6
- decisions.md D-182

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
