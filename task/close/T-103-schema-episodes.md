---
id: T-103
title: "스키마: 회차·상태 기록"
milestone: M1
size: M
depends_on: [T-101]
refs: [FR-222, NFR-901]
branch: feat/T-103-schema-episodes
---

## 목표
회차 루프가 쓰는 테이블 7개를 07 5.9~5.15대로 Drizzle 스키마와 마이그레이션으로 만든다.

## 범위
- 포함:
  - `episodes`·`episode_beats_versions`·`episode_versions`·`episode_chunks`·`consistency_check_results`·`episode_summaries`·`story_states`
  - 07 5.9~5.15의 컬럼·CHECK·인덱스. `story_states (project_id, as_of_episode)` 유일 제약 포함
  - T-102와 같은 방식의 `information_schema` 조회 테스트
- 제외:
  - 트리거(`episodes` DELETE 제한 등)는 T-105

## 완료 조건
- [x] `pnpm db:generate && pnpm db:migrate` 성공(`0002_episodes_schema.sql`, 재실행 시 "No schema changes")
- [x] 07 5.9~5.15의 컬럼·CHECK·인덱스가 `information_schema` 조회 테스트와 일치(`tests/integration/db/schema-episodes.test.ts` "T-103 07 5.9~5.15 스키마 — 컬럼", `schema-episodes-constraints.test.ts` "NFR-901 FR-222 %s CHECK 제약이 07 5.x·D-436과 일치"·"NFR-901 FR-222 %s 인덱스가 07 5.x 키·인덱스와 일치"·"NFR-901 %s FK 열·참조·삭제 규칙이 07 1.4와 일치")
- [x] `story_states (project_id, as_of_episode)` 유일 제약 존재(`schema-episodes-constraints.test.ts` "FR-253 story_states_project_asof_uq UNIQUE(project_id, as_of_episode)가 있다"·"FR-253 같은 프로젝트·as_of 상태 기록 2개는 23505")
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-103, 4.4 P-1
- spec/design/07-data-model.md 1.4, 5.9~5.15, 10장, 12.1~12.3
- decisions.md D-435~D-447

## 작업 기록
- 2026-12-30 시작 / PR #19 / 머지 커밋 해시는 머지 후 decisions.md에 기록(D-348 방식)
