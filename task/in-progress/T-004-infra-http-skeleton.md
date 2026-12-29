---
id: T-004
title: 인프라 클라이언트와 공통 HTTP 골격
milestone: M0
size: M
depends_on: [T-002, T-003]
refs: [NFR-601, NFR-602]
branch: feat/T-004-infra-http-skeleton
---

## 목표
모든 API 라우트와 워커가 같이 쓰는 DB·Redis 클라이언트, 로거, 이벤트 발행, 에러 체계, 라우트 래퍼를 만든다.

## 범위
- 포함:
  - 다음 모듈을 만든다: `db/client.ts`, `infra/redis.ts`·`logger.ts`·`events.ts`, `server/errors.ts`, `errors/codes.ts`.
  - `http/route.ts`의 `withRoute` 래퍼가 에러를 응답으로 변환하고 요청 로그를 남긴다.
  - A-04 `GET /api/health`는 `db`·`redis` 상태를 돌려준다. 하나라도 실패하면 503을 돌려준다.
  - 로그는 JSON 한 줄 형식이고 12-nfr 7.1 필수 필드를 포함한다. 비밀값은 redact한다(NFR-602).
- 제외:
  - 워커 하트비트 기록은 T-006, 워커 응답 없음 배너·알림은 T-605
  - Drizzle 마이그레이션은 T-005, 워커 프로세스는 T-006

## 완료 조건
- [ ] `pnpm dev` 후 `curl localhost:3000/api/health` → 200, `db: true`, `redis: true`
- [ ] `docker compose stop redis` 후 → 503, `details.redis = false`
- [x] 단위 테스트: 로그가 JSON 한 줄이고 필수 필드를 포함하며 redact 대상이 가려짐
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1 단계 8, 2.3 T-004
- spec/01-architecture.md 7.3·7.5
- spec/design/08-api.md A-04
- spec/12-nfr.md 7.1

## 작업 기록
- 2026-12-29 시작 / PR #번호 / 머지 커밋 해시
- 2026-12-29 명세 동기화(DoW-4): 08 3.1 A-04를 불리언·`SERVICE_UNAVAILABLE` 에러 봉투로(D-260), 08 8.1 `with-route.ts`→`route.ts`·8.2 예에 `route` 옵션(D-262·D-263). 01 7.5 redact·01 9장은 변경 없음(구현이 상위 집합, 새 환경 변수 없음 → DoW-5 해당 없음, D-276).
- 단위 테스트 `tests/unit/server/infra/logger.test.ts`(NFR-601·NFR-602) 통과. 실제 인프라 확인(`curl`·`docker compose stop redis`)은 Step 9.
