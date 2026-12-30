---
id: T-609
title: 출시 전 NFR 측정
milestone: M6
size: L
depends_on: [T-506, T-603, T-604, T-605]
refs: [NFR-101, NFR-102, NFR-103, NFR-104, NFR-109, NFR-110, NFR-111, NFR-112, NFR-206, NFR-407, NFR-505, NFR-604, NFR-703, NFR-803, NFR-902, NFR-903]
branch: perf/T-609-nfr-measurement
---

## 목표
검증 시점이 "출시 전"인 NFR 16종을 기준 호스트에서 측정해 합격표로 남긴다. 불합격이 있으면 원인 작업을 새 작업으로 등록하고 이 작업은 열어 둔다.

## 범위
- 포함:
  - `scripts/nfr/<NFR-ID>.ts` 16종
  - `pnpm nfr:seed` 500화 중 300화 확정 시드
  - `reports/nfr/<date>.md` 합격표
  - RK-06 로컬 임베딩 성능 실측
- 제외:
  - NFR-110 불합격 시 작업 전환은 T-610

## 완료 조건
- [ ] 14 11.2의 16개 NFR 전부 "합격"인 합격표 커밋(DoD-10)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-609
- spec/14-test-plan.md 11.2
- spec/12-nfr.md 0.2, 0.3, 0.4, 1
- spec/13-edge-cases-acceptance.md 5.3 DoD-10
- spec/15-roadmap-tasks.md 4.4 P-9, 6 RK-06

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
