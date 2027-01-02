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
- 2027-01-02 시작(Step 37, D-747) / PR #번호 / 머지 커밋 해시
- 2027-01-02 EV-CR 80건 픽스처(`tests/llm-eval/ev-cr/`), 실행기·채점·리포트(`tests/llm-eval/lib/`), `pnpm test:llm-eval`(추정 비용 출력·`--yes` 확인) 추가. 픽스처 스키마·분포·채점·리포트·fake 실행기 배선 단위 테스트 통과.
- 2027-01-02 막힘: `.env`의 `ANTHROPIC_API_KEY`가 비어 있어 실제 API 1회 실행과 `reports/llm-eval/<date>.md` 커밋을 못 했다(D-683, 미결 사항 X-03 실제 모델 ID 확인 포함, 판정 규칙 L-4~L-7 실측). 하네스만 머지하고 `open/`으로 되돌린다. 키가 생기면 `pnpm test:llm-eval --yes` → `tests/llm-eval/results/<PROMPT_VERSION>.json`·`reports/llm-eval/<date>.md` 커밋 후 닫는다.
- M3 종료 조건 점검(15 3.3): T-301~T-309 `close/` 충족, T-310 `open/`(위 막힘). CF-* 전부·R-EX-CR-1~9(DoD-07) 통과(T-307, D-744). EV-CR 합격 미충족 → M3은 EV-CR 실제 실행 후 완료.
