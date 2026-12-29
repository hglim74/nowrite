---
id: T-010
title: 명세 개정 인계 23건 반영
milestone: M0
size: M
depends_on: []
refs: []
branch: docs/T-010-spec-handover
---

## 목표
Step 9~15 문서가 앞 문서(00·01·02·05~10)에 고쳐 달라고 넘긴 개정 사항 23건이 아직 원래 문서에 반영되지 않았다. 그대로 스키마 작업(T-101)을 시작하면 명세끼리 어긋나므로, 코드 착수 전에 반영한다(D-190). 코드와 무관해 처음부터 병렬로 진행할 수 있다.

## 범위
- 포함:
  - 15 부록 B의 23개 항목을 대상 문서에 반영한다(아래 표).
  - 문서 안의 상호 참조와 결정 번호를 함께 갱신한다.
  - `decisions.md`에 반영 완료를 한 줄 추가한다.
- 제외:
  - 코드 변경(이 작업은 명세 문서만 고친다)
  - 부록 B에 없는 새 개정 사항

### 반영 대상(15 부록 B)

| # | 대상 문서 | 반영 내용 | 출처 | 반영 확인(grep 대상 문자열) |
|---|---|---|---|---|
| 1 | 01 9장 | 09 13장 환경 변수 9개 추가 | 09 16장 | `EPISODE_CONTEXT_MAX_INPUT_TOKENS` |
| 2 | 01 9장 | `LLM_MONTHLY_BUDGET_USD`·`COST_ALERT_JOB_USD`·`ALERT_WEBHOOK_URL`·`DATABASE_MIGRATION_URL`·`NFR_MEASURE` | 12-nfr 11장 | `DATABASE_MIGRATION_URL` |
| 3 | 01 6.2 | `LlmClient` 인터페이스를 09 12.1로 교체 | 09 16장, D-132 | `countTokens` |
| 4 | 01 7.3 | `GoneError`(410) | 08 9.2, D-112 | `GoneError` |
| 5 | 01 4장 | `json-types.ts`, 07 12.1 스키마 파일 배치 | 07 14.2 | `json-types.ts` |
| 6 | 01 4장 | `[projectId]/layout.tsx`, `reviews/[reportId]`, `plan-revisions/[revisionId]`, `src/lib/query/`, `labels.ts`, `offsets.ts`, `diff.worker.ts`, UI 의존성 7종 | 11 14.2 | `diff.worker.ts` |
| 7 | 01 7.5 | redact에 `*.webhookUrl` | 12-nfr 11장 | `webhookUrl` |
| 8 | 01 7.7 | append-only 목록을 07 1.3 분류로 교체(`plan_revisions` 제한 갱신) | 07 14.2, D-94 | `제한 갱신` |
| 9 | 01 2.4 | `maintenance` 큐에 `embedding_index`·`text_index` 명시 | 07 14.2 | `embedding_index` |
| 10 | 01 7.10 | CI에 gitleaks·`pnpm audit`·번들 비밀값 검사(14 9.3 순서) | 12-nfr 11장, 14 9.3 | `gitleaks` |
| 11 | 01 8.1·8.3 | `init.sql` DB 계정 분리·`pg_stat_statements`·`log_statement=ddl`(이 문서 2.2), 운영 포트 비공개·`restart: unless-stopped` | 12-nfr 11장, D-171·D-174 | `nowrite_app` |
| 12 | 02 7.2 | TP-03 가드 ⑥ "④⑤ status ∈ {approved, stale}" | 05, D-74 | `PLAN_REVISION_PREREQUISITE` |
| 13 | 00 3.2 | KPI-6 MVP 정의 변경 | 05 11장, D-80 | `evidence` |
| 14 | 05 AC-350-1 | 갱신 허용 컬럼에 `model`·`input_filter_result`·`failed_at` | 07 14.2 | `failed_at` |
| 15 | 06 FR-470 | `engine.promptVersions`에 `genreTemplate` 키 | 10 12장 | `genreTemplate` |
| 16 | 06 FR-442 | 요청 필드명 `textWarnChars`·`textBlockChars` | 08 9.2, D-112 | `textWarnChars` |
| 17 | 07 5.24 | `jobs.usage` 확장 필드, `jobs.result.notes` | 09 16장, 10 12장, D-126·D-137 | `cacheWrite1hTokens` |
| 18 | 07 5.3 | `projects.input_filter_dismissed_report_id` | 11 14.2, D-156 | `input_filter_dismissed_report_id` |
| 19 | 08 6.3 | 작업 오류 코드 `INTERNAL`, `JobSucceeded.result.skipped` | 09 16장, D-133 | `INTERNAL` |
| 20 | 08 2장·3장 | P-09 입력 필터 숨기기, `approvalImpact`·`structureWarningCount`·버전 `instruction`·`JobSummary.mode`·`EpisodeRow.nextAction` | 11 14.2, D-156·D-157 | `P-09` |
| 21 | 08 2장·6.1 | `GET /api/usage/summary`·`GET /api/ops/metrics`·프로젝트 `usage`, A-04 `worker` 필드, `413 PAYLOAD_TOO_LARGE` | 12-nfr 11장, D-167·D-172 | `PAYLOAD_TOO_LARGE` |
| 22 | 09 8.2·5장 | 심사·경량 `max_tokens`(D-148), reconciler 일정 4종·하트비트 15초·`cost.job_exceeded` | 10 12장, 12-nfr 11장 | `cost.job_exceeded` |
| 23 | 10 10.3·11 화면 | 인젝션 회귀 결과 첨부 규칙, `/usage` 화면·월 예산·워커 배너·데이터 처리 섹션 | 12-nfr 11장 | `test:llm-injection` |

## 완료 조건
- [x] 부록 B "반영 확인" 열의 문자열 23개가 각 대상 문서에서 grep됨
- [x] `decisions.md`에 반영 완료 기록이 있음(D-234)
- [x] 0.1 공통 완료 조건(DoW) 6개(코드 관련 항목은 해당 없음으로 표시)
  - DoW-1 PR·CI·squash merge: 대기. 원격 저장소 생성 후 진행(D-213)
  - DoW-2 커밋 형식·`Refs: T-010`: 충족(브랜치 커밋 전부)
  - DoW-3 테스트: 해당 없음(코드 변경 없음)
  - DoW-4 명세·`decisions.md` 동기화: 충족(이 작업 자체가 명세 수정, D-230~D-234)
  - DoW-5 환경 변수 3곳 동기화: 해당 없음(`env.ts`·`.env.example` 미착수, 01 9장만 갱신)
  - DoW-6 비밀값·산출물 미커밋: 해당 없음(명세 문서만 변경)

## 참고 명세
- spec/15-roadmap-tasks.md 부록 B, 2.3 T-010
- 대상 문서: spec/00-overview.md, spec/01-architecture.md, spec/02-state-machines.md, spec/requirements/05-fr-plan-revision.md, spec/requirements/06-fr-copyright.md, spec/design/07-data-model.md, spec/design/08-api.md, spec/design/09-jobs-llm-pipeline.md, spec/design/10-prompts-templates.md, spec/design/11-ui-screens.md
- decisions.md D-190

## 작업 기록
- 2026-12-28 시작 / PR #3 / squash 해시는 T-008 작업 기록(D-330)
- 2026-12-29 검증
  - 부록 B grep 23개(#23은 10·11 두 파일) PASS 24 / FAIL 0. 사전 존재 7개 중 `embedding_index`·`PLAN_REVISION_PREREQUISITE`·`genreTemplate`·`textWarnChars`·`` `INTERNAL` ``은 기준선보다 늘었고, `json-types.ts`(01 4장 `src/db/schema/` 트리, "07 12.1" 주석)·`diff.worker.ts`(01 4장 `src/lib/`, D-155)는 위치를 확인했다(D-230).
  - 회귀(Node 24): `pnpm format:check`·`lint`·`typecheck`·`build` 모두 종료 코드 0
  - `decisions.md` D 번호 중복 0, 15 부록 B 머리말 반영 완료 줄 있음
  - 커밋: 8318a39(시작), 65b2d1c·4b07773·481de00·85d7e6b(01), 861fb79(00·02·05·06), c70ac03(07), 4d7c3ba(08), 1d3c899(09), 6055252(10·11), a63c37b(상호 참조·부록 B·D-234)
  - 원격 저장소가 없어 PR·머지·`close/` 이동은 대기(D-213). 작업 파일은 `in-progress/`에 둔다.
