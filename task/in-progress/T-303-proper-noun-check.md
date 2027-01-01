---
id: T-303
title: 고유명사 충돌 검사
milestone: M3
size: L
depends_on: [T-207, T-202]
refs: [FR-420, FR-421, NFR-802]
branch: feat/T-303-proper-noun-check
---

## 목표
원고 속 고유명사가 기존 작품의 고유명사와 겹치는지 웹 검색으로 확인해 판정하도록 J5 `proper_noun` 검사 항목을 만든다.

## 범위
- 포함:
  - 후보 추출(D-83, P-CR-PN-X)
  - `WebSearchProvider` claude·fake 구현(`web_search_20260209`, max_uses 1)
  - 후보 60개 상한(D-86)
  - 검색 결과 캐시 30일(`proper_noun_search_cache`)
  - 판정 규칙표(P-CR-PN-C)
  - 법률 검토 기본값을 규칙 상수로 구현: L-7 제목 완전 일치 `block`(R-PN-2), L-9 발췌 ≤ 300자 저장(15 7.1)
- 제외:
  - 운영 레지스트리 등록·fake 제거는 T-307
  - 실제 모델 평가(EV-CR)는 T-310

## 완료 조건
- [ ] CF-PN-* 전부 통과
- [ ] 61번째 후보는 미검사 기록 + 항목 최소 `warn`
- [ ] 웹 검색 질의에 고유명사 외 문장 0(NFR-802)
- [ ] 착수 시 외부 확인 X-02(웹 검색 서버 도구 버전·한도)를 확인하고 결과를 작업 기록에 남김(15 7.2)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-303, 4.4 P-5, 7.1 L-7·L-9, 7.2 X-02
- spec/requirements/06-fr-copyright.md FR-420, FR-421
- spec/design/10-prompts-templates.md 5.2.1~5.2.3, 5.2.6
- spec/design/09-jobs-llm-pipeline.md 1.6, 12.2
- spec/design/07-data-model.md 5.23
- spec/12-nfr.md 9.1
- spec/14-test-plan.md 8.3
- decisions.md D-83, D-86, D-132

## 작업 기록
- 2027-01-02 시작(Step 29: 후보·판정 순수 함수, D-739) / PR #번호 / 머지 커밋 해시
