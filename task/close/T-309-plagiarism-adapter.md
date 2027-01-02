---
id: T-309
title: 외부 표절 검사 어댑터
milestone: M3
size: S
depends_on: [T-207]
refs: [FR-492]
branch: feat/T-309-plagiarism-adapter
---

## 목표
2단계에서 외부 표절 검사를 붙일 수 있도록 `PlagiarismChecker` 인터페이스와 MVP용 `none` 구현을 만든다.

## 범위
- 포함:
  - `PlagiarismChecker` 인터페이스
  - `none` 구현
  - 보고서에 "외부 표절 검사 미실시" 기록
  - `PLAGIARISM_PROVIDER` 환경 변수 검사
- 제외:
  - 실제 외부 표절 검사 API 연동은 2단계 B-01

## 완료 조건
- [x] FR-492 AC 통과
- [x] `PLAGIARISM_PROVIDER=none` 외 값이면 시작 실패
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-309, 8장 B-01
- spec/requirements/06-fr-copyright.md FR-492, 14.2
- spec/01-architecture.md 6.3
- decisions.md D-08

## 작업 기록
- 2027-01-02 시작(Step 33, D-743) / PR #번호 / 머지 커밋 해시
- 2027-01-02 `PlagiarismChecker` + `none` 구현, J5 보고서 `externalPlagiarism` 연결(실패 시 D-86 검사 실패), `PLAGIARISM_PROVIDER` none 외 값 시작 실패 테스트. GWT-492-1·AC-492-1 단위·통합 통과.
