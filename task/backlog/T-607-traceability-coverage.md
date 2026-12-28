---
id: T-607
title: 추적·커버리지 강제
milestone: M6
size: M
depends_on: [T-506, T-602]
refs: [DoD-01, DoD-02, DoD-03, DoD-05]
branch: ci/T-607-traceability-coverage
---

## 목표
FR·전이·엣지 케이스와 테스트의 연결, 커버리지 임계값을 CI에서 강제해 누락이 머지되지 않게 한다.

## 범위
- 포함:
  - `scripts/check-traceability.ts`
  - `scripts/report-transition-coverage.ts`
  - `scripts/merge-coverage.ts`
  - CI 11단계
  - 커버리지 임계값 경고 → 실패 전환(D-184)
- 제외:
  - (없음)

## 완료 조건
- [ ] CI 11단계 통과
- [ ] FR 122개 전부 테스트 연결
- [ ] 전이 TD-00~15·TE-00~20·TP-00~05 전부 1회 이상
- [ ] EC 수동 대체 ≤ 5(현재 1)
- [ ] 커버리지 임계값 충족
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-607
- spec/14-test-plan.md 9.1, 9.2, 9.3, 9.4, 10
- spec/01-architecture.md 7.10
- spec/13-edge-cases-acceptance.md 5.1 DoD-01~03·05
- spec/15-roadmap-tasks.md 0.1, 4.4 P-9
- decisions.md D-184

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
