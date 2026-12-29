---
id: T-003
title: 환경 변수 로더와 .env.example
milestone: M0
size: S
depends_on: [T-001]
refs: [NFR-404]
branch: feat/T-003-env-loader
---

## 목표
워커와 웹이 같은 설정을 쓰고, 설정이 잘못되면 시작하자마자 실패해야 한다. 환경 변수를 zod 스키마 한 곳(`src/server/config/env.ts`)에서 관리한다.

## 범위
- 포함:
  - `src/server/config/env.ts`에서 zod로 검증하고, 실패하면 누락되거나 잘못된 변수 이름을 출력한 뒤 종료 코드 1로 끝낸다.
  - `.env.example`에는 01 9장, 09 13장, 12-nfr 11장 추가분의 키를 전부 넣는다.
  - 교차 검증을 넣는다: `COPYRIGHT_TEXT_WARN_CHARS < COPYRIGHT_TEXT_BLOCK_CHARS`.
  - fake 공급자를 지원한다: `LLM_PROVIDER`·`WEB_SEARCH_PROVIDER`·`EMBEDDING_PROVIDER=fake`.
- 제외:
  - 실제 DB 스키마는 T-101~T-104
  - 01 9장 본문에 환경 변수를 추가하는 명세 개정은 T-010

## 완료 조건
- [ ] 단위 테스트: 필수 값이 없으면 변수 이름을 출력하고 종료 코드 1
- [ ] 단위 테스트: 경고 기준값 ≥ 차단 기준값이면 실패
- [ ] 단위 테스트: `.env.example` 키 집합 = zod 스키마 키 집합
- [ ] `pnpm tsx -e "import('./src/server/config/env.ts')"`가 종료 코드 0
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 6, 2.3 T-003
- spec/01-architecture.md 9장
- spec/design/09-jobs-llm-pipeline.md 13장
- spec/12-nfr.md 11장

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
