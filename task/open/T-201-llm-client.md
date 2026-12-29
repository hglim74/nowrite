---
id: T-201
title: LLM 클라이언트
milestone: M2
size: L
depends_on: [T-003, T-007]
refs: [NFR-204, NFR-205, NFR-301, NFR-603]
branch: feat/T-201-llm-client
---

## 목표
모든 LLM 호출이 한 클라이언트를 거치도록 09 12.1의 `LlmClient`와 Anthropic 구현을 만든다. 재시도·모델 라우팅·프롬프트 캐싱·대체 모델·사용량 집계·호출 로그를 이 계층에서 처리하고, 테스트용 fake 구현을 함께 둔다.

## 범위
- 포함:
  - `LlmClient` 인터페이스(09 12.1)와 Anthropic 구현
  - `retry.ts`: 재시도 대기 2·8·30초
  - `models.ts`: `LlmTask`별 모델 라우팅(D-16)
  - `caching.ts`: 프롬프트 캐싱(D-123)
  - 대체 모델(D-131)
  - `usage` 집계와 `pricing.ts`
  - `fake-client.ts`(`FakeLlmClient`, D-181)
  - `llm.call` 구조화 로그
- 제외:
  - 프롬프트 렌더러·시스템 블록·`PROMPT_VERSION`은 T-202
  - 웹 검색 어댑터(`WebSearchProvider`)는 T-303
  - 임베딩 어댑터(`EmbeddingProvider`)는 T-209
  - 사용량·비용 API와 화면은 T-604

## 완료 조건
- [ ] 단위: 심사·경량 `LlmTask`가 Opus로 라우팅되지 않음(NFR-204)
- [ ] 통합: fake 일시 오류 2회 후 성공 시 대기 2·8초(FakeClock)
- [ ] 통합: fake 호출 수 = `llm.call` 로그 수(NFR-603)
- [ ] 14 6장 캐시 무효화 fake 테스트 통과
- [ ] 착수 시 외부 확인 X-01(가격표)·X-03(모델 ID·서버 측 대체 모델)을 재확인하고 결과를 작업 기록에 남김(15 7.2)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-201, 4.4 P-3, 7.2 X-01·X-03
- spec/design/09-jobs-llm-pipeline.md 5.1, 8장, 9장, 10장, 11장, 12.1
- spec/01-architecture.md 6.2~6.3
- spec/12-nfr.md 3.5, 4.1, 7.4
- spec/14-test-plan.md 3.1~3.2, 6장
- decisions.md D-16, D-123, D-131, D-181

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
