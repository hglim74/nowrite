---
id: T-213
title: 버전 diff
milestone: M2
size: M
depends_on: [T-205, T-009]
refs: [FR-370, FR-371, FR-372, FR-373, NFR-111]
branch: feat/T-213-version-diff
---

## 목표
사용자가 두 버전 사이에 무엇이 바뀌었는지 볼 수 있도록 diff 계산과 `VersionDiff` 컴포넌트를 만든다. 긴 문서도 화면을 멈추지 않게 Web Worker에서 계산한다.

## 범위
- 포함:
  - `lib/diff.ts`(D-79)
  - `diff.worker.ts`(D-155)
  - `VersionDiff` 컴포넌트
  - 문서·stale "무엇이 바뀌었나" 진입점(FR-373 문서·stale·본문·비트)
- 제외:
  - 조정 diff 진입점(FR-373 조정)은 T-506
  - 여러 버전 비교(3개 이상)는 2단계 B-04

## 완료 조건
- [x] FR-371·372 AC 통과
- [x] 7줄 이상 무변경 접기 단위 테스트
- [x] 175,000자 두 버전 diff ≤ 2,000ms(Playwright `performance.mark`)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-213, 4.4 P-4
- spec/requirements/05-fr-plan-revision.md FR-370~373
- spec/design/11-ui-screens.md 8.3
- spec/design/08-api.md 2.3·3.3 D-06
- spec/12-nfr.md 2.6
- decisions.md D-79, D-155

## 작업 기록
- 2027-01-01 시작. 구현·로컬 CI 재현(format·lint·lint:deps·typecheck·unit 2,090·integration 439·build·e2e 23, 175,000자 diff 약 1.2s 안) 통과, 결정 D-719. 본문·비트 화면 연결은 T-411. PR #번호 / 머지 커밋 해시
