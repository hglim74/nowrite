---
id: T-610
title: "(조건부) C-06 무결성 검증 작업 전환"
milestone: M6
size: M
depends_on: [T-609]
refs: [NFR-110]
branch: perf/T-610-integrity-job-conversion
---

## 목표
T-609에서 NFR-110(10,000건 검증)이 5초를 넘을 때만 C-06을 `maintenance` 큐 작업 + 결과 조회로 바꾼다(D-166). 조건을 충족하지 않으면 T-609 합격표 링크를 붙여 "수행 안 함"으로 `close/`에 옮긴다.

## 범위
- 포함:
  - `maintenance` 큐 무결성 검증 작업
  - 검증 결과 조회
- 제외:
  - (없음)

## 완료 조건
- [ ] 조건 미충족: T-609 합격표 링크 + "수행 안 함" 기록 후 `close/`
- [ ] 수행 시: 10,000건 검증이 작업으로 완료되고 C-06 응답 ≤ 500ms(NFR-102)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-610
- spec/12-nfr.md 2.1, 2.5
- spec/design/08-api.md 3.6 C-06
- spec/design/09-jobs-llm-pipeline.md 2.1
- decisions.md D-113, D-166

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
