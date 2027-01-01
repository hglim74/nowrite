---
id: T-306
title: 인용·상표·실존 인물 검사
milestone: M3
size: M
depends_on: [T-207, T-202]
refs: [FR-450, FR-451]
branch: feat/T-306-quote-trademark-check
---

## 목표
원고가 보호 기간 안의 시·가사를 인용하거나 상표·실존 인물을 문제 있는 맥락으로 쓰는지 판정하도록 J5 `quotation`·`trademark_person` 검사 항목을 만든다.

## 범위
- 포함:
  - 공동 심사 프롬프트 P-CR-QT
  - R-QT·R-TP 규칙(D-90)
  - 법률 검토 기본값을 규칙 상수로 구현: L-4 시·가사 보호 기간(R-QT-2), L-5 실존 인물 범위(R-TP-1~5), L-6 상표 범위(R-TP-6~8)(15 7.1)
- 제외:
  - 운영 레지스트리 등록·fake 제거는 T-307

## 완료 조건
- [x] CF-QT-*·CF-TP-* 전부 통과(가사 1행 → `block`, 실존 인물 범죄 묘사 → `block`)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-306, 4.4 P-5, 7.1 L-4~L-6
- spec/requirements/06-fr-copyright.md FR-450, FR-451, 13장
- spec/design/10-prompts-templates.md 5.2.5, 5.2.6
- spec/14-test-plan.md 8.5, 8.6
- decisions.md D-90

## 작업 기록
- 2027-01-02 시작(Step 32, D-742) / PR #번호 / 머지 커밋 해시
- 2027-01-02 J5 `quotation`·`trademark_person` 운영 항목: P-CR-QT 공동 심사(묶음마다 1호출, fake), R-QT-1~6·R-TP-1~8 결정적 판정, L-4~L-6 규칙 상수. CF-QT-01~05·CF-TP-01~05 단위·통합 통과.
