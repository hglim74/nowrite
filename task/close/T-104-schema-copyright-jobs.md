---
id: T-104
title: "스키마: 회차 조정·승인·저작권·작업"
milestone: M1
size: M
depends_on: [T-101]
refs: [FR-470, NFR-901]
branch: feat/T-104-schema-copyright-jobs
---

## 목표
회차 조정·승인·저작권 검사·작업·검토 기록이 쓰는 테이블 10개를 07 5.16~5.25대로 Drizzle 스키마와 마이그레이션으로 만든다.

## 범위
- 포함:
  - `plan_revisions`·`approvals`·`copyright_reports`·`copyright_findings`·`copyright_settings_history`·`text_index_sources`·`text_shingles`·`proper_noun_search_cache`·`jobs`·`review_log_exports`
  - 07 5.16~5.25의 컬럼·CHECK·인덱스. `jobs` 부분 유일 인덱스(D-96) 포함
  - T-102와 같은 방식의 `information_schema` 조회 테스트
  - T-102가 미룬 FK 3개 추가(D-409, 07 1.4): `projects.input_filter_dismissed_report_id → copyright_reports`, `documents.stale_source_plan_revision_id → plan_revisions`, `document_versions.job_id → jobs`(모두 RESTRICT)
  - T-103이 미룬 FK 5개 추가(D-435, 07 1.4): `episodes.discarded_by_plan_revision_id → plan_revisions`, `episode_beats_versions.job_id`·`episode_versions.job_id`·`consistency_check_results.job_id`·`episode_summaries.job_id → jobs`(모두 RESTRICT). T-103 대조 테스트의 FK 비교는 유예 목록을 허용하므로 그대로 통과해야 한다
- 제외:
  - 트리거(`approvals` 게이트·`plan_revisions` 제한 갱신 등)는 T-105

## 완료 조건
- [x] `pnpm db:generate && pnpm db:migrate` 성공(`0003_copyright_jobs_schema.sql` generate, `0004_copyright_jobs_extras.sql` custom, 재실행 시 "No schema changes")
- [x] 07 5.16~5.25의 컬럼·CHECK·인덱스가 `information_schema` 조회 테스트와 일치(`tests/integration/db/schema-copyright-jobs.test.ts` "T-104 07 5.16~5.25 스키마 — 컬럼", `schema-copyright-jobs-constraints.test.ts` "NFR-901 FR-470 %s CHECK 제약이 07 5.x·D-546과 일치"·"NFR-901 FR-470 %s 인덱스가 07 5.x 키·인덱스와 일치"·"NFR-901 %s FK 열·참조·삭제 규칙이 07 1.4와 일치")
- [x] `jobs` 부분 유일 인덱스(D-96) 존재(`schema-copyright-jobs-constraints.test.ts` "FR-470 jobs_active_target_uq 부분 유일 인덱스(D-96)가 있다", `schema-copyright-jobs-behavior.test.ts` "FR-470 같은 대상 queued document_generation 작업 2개는 23505 jobs_active_target_uq")
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-104, 4.4 P-1
- spec/design/07-data-model.md 1.4, 5.16~5.25, 12.1~12.3
- decisions.md D-96, D-409, D-435, D-543~D-565

## 작업 기록
- 2026-12-31 시작 / PR #번호 / 머지 커밋 해시는 머지 후 decisions.md에 기록(D-348 방식)
