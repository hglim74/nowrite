---
id: T-604
title: 사용량·비용
milestone: M6
size: L
depends_on: [T-201, T-110]
refs: [NFR-203, NFR-206, NFR-207, NFR-703]
branch: feat/T-604-usage-cost
---

## 목표
LLM 토큰·추정 비용과 운영 지표를 화면에서 확인하고, 월 예산과 작업당 비용 한도를 넘기 전에 경고를 받게 한다.

## 범위
- 포함:
  - `GET /api/usage/summary`·`GET /api/ops/metrics`
  - `/usage` 화면(사용량·운영 탭)
  - 보드 머리글 비용 요약(`GET /api/projects/{id}` `usage`)
  - 월 예산 80%·100% 배너(D-168)
  - 작업당 $10 경보(D-167)
  - 가격표 버전 `pricingVersion` 표시(X-01)
- 제외:
  - 웹훅 전송 `AlertSink`는 T-605

## 완료 조건
- [ ] `usage.spec.ts` 통과(화면 합계 = SQL, $0.01 이내)
- [ ] 가짜 사용량 주입으로 80% 배너 5분 이내(NFR-207)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-604
- spec/12-nfr.md 3.1, 3.3, 3.4, 3.6, 8.4
- spec/design/09-jobs-llm-pipeline.md 11
- spec/design/07-data-model.md 5.24
- spec/14-test-plan.md 5.6, 7.3 `usage.spec.ts`
- spec/15-roadmap-tasks.md 4.4 P-8, 7.2 X-01
- decisions.md D-167, D-168

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
