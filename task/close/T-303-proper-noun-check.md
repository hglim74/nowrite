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
- [x] CF-PN-* 전부 통과
- [x] 61번째 후보는 미검사 기록 + 항목 최소 `warn`
- [x] 웹 검색 질의에 고유명사 외 문장 0(NFR-802)
- [x] 착수 시 외부 확인 X-02(웹 검색 서버 도구 버전·한도)를 확인하고 결과를 작업 기록에 남김(15 7.2)
- [x] 0.1 공통 완료 조건(DoW) 6개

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
- 2027-01-02 X-02 확인: `@anthropic-ai/sdk` 1.25.0 타입에 `web_search_20260209`(max_uses 지원)가 있고 더 새 `web_search_20260318`도 있다. D-132대로 `web_search_20260209`·max_uses 1 유지, 도구 호출 실패는 `CHECK_INCOMPLETE`(D-740 ⑤).
- 2027-01-02 B 단계(Step 30): `WebSearchProvider` claude·fake, 검색 재시도·60초 타임아웃, 캐시 30일, P-CR-PN-X·C·WS 프롬프트, `proper_noun` 운영 항목 등록, ①②③ 시드·설정 사전, 사용량 합산(D-740). CF-PN-01~12 단위·통합 통과, NFR-802 질의 검사 통과.
- 2027-01-02 PR #44 squash merge / 머지 커밋 `d45755c`(D-684, 다음 작업 브랜치 T-304에서 기록)
