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
- [x] 단위: 심사·경량 `LlmTask`가 Opus로 라우팅되지 않음(NFR-204) — `tests/unit/server/llm/models.routing.test.ts` `NFR-204: 심사·경량 LlmTask 5종은 Opus 모델로 라우팅되지 않는다`
- [x] 통합: fake 일시 오류 2회 후 성공 시 대기 2·8초(FakeClock) — `tests/integration/llm/retry.test.ts` `NFR-301: fake 일시 오류 429 2회 후 성공 시 대기 2·8초(FakeClock)`
- [x] 통합: fake 호출 수 = `llm.call` 로그 수(NFR-603) — `tests/integration/llm/call-log.test.ts` `NFR-603: fake 호출 수 = llm.call 로그 수(실패 호출 포함)`
- [x] 14 6장 캐시 무효화 fake 테스트 통과 — `tests/integration/llm/caching.test.ts` `NFR-205` 6행(+ 반대 사례 1건, D-406)
- [x] 착수 시 외부 확인 X-01(가격표)·X-03(모델 ID·서버 측 대체 모델)을 재확인하고 결과를 작업 기록에 남김(15 7.2) — 아래 작업 기록 2026-12-29 X-01·X-03, D-394·D-395
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-201, 4.4 P-3, 7.2 X-01·X-03
- spec/design/09-jobs-llm-pipeline.md 5.1, 8장, 9장, 10장, 11장, 12.1
- spec/01-architecture.md 6.2~6.3
- spec/12-nfr.md 3.5, 4.1, 7.4
- spec/14-test-plan.md 3.1~3.2, 6장
- decisions.md D-16, D-123, D-131, D-181

## 작업 기록
- 2026-12-29 시작 / PR #18 / 머지 커밋 해시
- 2026-12-29 X-01(가격표): Anthropic 공식 가격 페이지(`platform.claude.com/docs/en/about-claude/pricing`)와 09 11.2 초기값(2026-10-06)을 대조했다. Opus 5.5 4.00/20.00/캐시 읽기 0.20, Haiku 5.5 0.10/0.50/0.01, Haiku 5.5 100K 초과 입력 0.50/출력 2.50, 캐시 쓰기 5분 1.25배·1시간 2배, 웹 검색 10.00 USD/1,000회는 같다. 다른 점은 둘이다. ① Sonnet 5.5 캐시 읽기가 0.20이 아니라 0.10(입력가 × 0.05)이다. ② Haiku 5.5 100K 초과 요청은 캐시 읽기 0.05·5분 쓰기 0.625·1시간 쓰기 1.00이다. 100K 판정은 요청 단위이고 캐시 읽기·쓰기 토큰을 포함한 전체 입력으로 한다. 그래서 `PRICING_VERSION`을 `2026-12-29`로 올린다(D-394, Step 4 반영).
- 2026-12-29 X-03(모델·API): 모델 ID `claude-opus-5-5`·`claude-sonnet-5-5`·`claude-haiku-5-5`는 현재 유효하다. 상위 버전 Opus 5.6·Sonnet 5.6도 나와 있지만 기본값은 D-16대로 두고 환경 변수로 바꿀 수 있게 한다. 서버 측 대체 모델은 `fallbacks: "default"` + 베타 `server-side-fallback-2026-07-01`이며 명세와 같다. 단, SDK에서 `fallbacks`는 beta 네임스페이스(`sdk.beta.messages.stream`, `betas` 배열)에만 있다. Sonnet 5.5의 `"default"` 형식은 Claude API에서만 된다. Haiku 5.5는 서버 측 대체가 없다. 대체 여부는 `usage.iterations`의 `fallback_message` 항목과 `fallback` 콘텐츠 블록으로 알 수 있다. 실제 응답 모델은 `response.model`, 거절 범주는 최상위 `stop_details.category`(거절일 때만 값이 있음)에서 읽는다. `thinking: { type: 'adaptive' }`는 유효하다(Opus 5.5는 끌 수 없고 effort 기본값이 `medium`). effort 위치는 `output_config.effort`, 구조화 출력은 `output_config.format`이다. 캐시 TTL `cache_control: { type: 'ephemeral', ttl: '5m' | '1h' }`를 지원한다. usage에는 `cache_creation.ephemeral_5m_input_tokens`·`ephemeral_1h_input_tokens`, `server_tool_use.web_search_requests`가 있다. 스트림 요청 ID는 `MessageStream.request_id`에서 읽는다(D-395, Step 9 반영).
- 2026-12-29 SDK: `@anthropic-ai/sdk` latest는 `1.25.0`이다(peer zod `^3.25.0 || ^4.0.0`). zod 헬퍼는 `import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'`이다.
- 2026-12-30 명세 동기화(DoW-4): 09 8.3(SDK beta 네임스페이스)·11.1(실패 호출 로그, `requestIdAnthropic`·`ttfbMs`·`errorReason`)·11.2(가격표 2026-12-29, Haiku 장문 `longContext`, `llm.pricing_unknown_model`)·12.1(`requestId?`·`ttfbMs?`, 구현 파일), 01 4장 트리·6.2 코드 블록, 07 5.24 `usage`, 12-nfr 7.4를 고쳤다. 새 환경 변수는 없다(DoW-5 해당 없음, D-407).
- 2026-12-30 X-01·X-03 재확인: 변경 없음. 가격 페이지의 Opus·Sonnet·Haiku 5.5 단가(Sonnet 캐시 읽기 0.10, Haiku 100K 초과 0.50/2.50/캐시 읽기 0.05, 요청 단위 판정에 캐시 토큰 포함), 캐시 쓰기 1.25배·2배, 웹 검색 10 USD/1,000회가 `PRICING_VERSION = '2026-12-29'`과 같다. 모델 ID 3개는 Active 상태다(퇴역 예정일은 2027-09 이후). `fallbacks: "default"`·베타 `server-side-fallback-2026-07-01`은 유효하고, 대상 모델에 Haiku 5.5는 없다(D-395와 같음). `output_config.effort`·`format`, `thinking: adaptive`, `cache_control.ttl`(SDK 타입 `'5m' | '1h'`)도 유효하다. `@anthropic-ai/sdk` latest는 계속 `1.25.0`이고, beta 네임스페이스에 `fallbacks`·`betas`가 있다(D-431).
- 2026-12-30 rebase·재검증: `origin/main`(T-102 머지 `ebb36ae`) 위로 rebase했다. `decisions.md`는 D-385~D-408 → D-409~D-425 순서로 합쳤고 T-102 폴더 충돌은 `close/` 쪽을 남겼다(D-428). 착수 커밋의 일괄 `backlog → open` 이동은 되돌리고 T-103·T-104·T-106·T-108·T-202·T-204만 `open/`에 두었다(D-427). 명세·코드 정합성(D-430), 완료 조건 1~4 근거 테스트(D-432), 로컬 CI 전 단계와 커버리지(D-433)를 다시 확인했다. DoW-1(CI 통과·squash merge)은 PR에서 확인하고, DoW-2 커밋 6개 모두 `Refs: T-201`, DoW-3 추적 ID(D-432), DoW-4 명세 동기화(D-407·D-430), DoW-5 새 환경 변수 없음, DoW-6 커버리지 하락 없음(D-433)이다.
