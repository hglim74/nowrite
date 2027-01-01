---
id: T-603
title: 무결성 검증
milestone: M6
size: M
depends_on: [T-207, T-109]
refs: [FR-471, NFR-110, NFR-503]
branch: feat/T-603-integrity-verification
---

## 목표
보고서 해시 체인을 요청 시 동기로 검증하고, reconciler가 매일 자동 검증해 불일치를 알리도록 한다.

## 범위
- 포함:
  - C-06 동기 검증 API(D-113)
  - reconciler 03:30 일일 검증·7일마다 전체 검증(D-173)
  - 불일치 error 로그·알림
  - 검토 기록 화면 불일치 배너(EC-CR-18)
- 제외:
  - 10,000건 > 5초일 때의 작업 전환은 T-610
  - 웹훅 `AlertSink` 구현은 T-605

## 완료 조건
- [ ] 1,000건 시드 C-06 일치 보고(DoD-08)
- [ ] 행 1건 변조(트리거 비활성 상태에서 owner 계정으로) 후 검증 → 불일치 + error 로그
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-603
- spec/requirements/06-fr-copyright.md FR-471
- spec/design/08-api.md 2.6 C-06, 3.6
- spec/design/07-data-model.md 9.1, 9.5
- spec/12-nfr.md 2.5, 6.2, 6.3
- spec/13-edge-cases-acceptance.md 2.4 EC-CR-18, 5.2 DoD-08
- spec/15-roadmap-tasks.md 4.4 P-8, 7.1 L-8·L-10
- decisions.md D-113, D-173

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
