---
id: T-206
title: 문서 생성 작업 J1
milestone: M2
size: L
depends_on: [T-202, T-205, T-110]
refs: [FR-121, FR-122, FR-123, NFR-108]
branch: feat/T-206-document-generation-job
---

## 목표
기획 문서 6종을 AI로 생성·재생성·수정 요청할 수 있도록 문서 생성 작업 J1을 만든다. 맥락 조립, 문서별 프롬프트, ⑤ 분할 생성, 진행 이벤트와 취소를 포함한다.

## 범위
- 포함:
  - `document-context.ts`(D-55·D-128)
  - P-DOC-01~06·P-DOC-RV 프롬프트
  - ⑤ 분할 생성(D-127·D-139)
  - D-03 생성 API
  - 진행 이벤트·취소
- 제외:
  - ④⑤ 남은 구간 재구성(P-DOC-RB4·RB5)은 T-504
  - AI 수정 요청 패널 화면은 T-212

## 완료 조건
- [x] FR-121~123 AC 통과
- [x] ⑤ 120화 fake 생성이 분할 3회 호출 후 버전 1개로 병합
- [x] 취소 시 `jobs.status = canceled`·문서 상태 불변
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-206
- spec/requirements/03-fr-project-documents.md FR-121~123
- spec/design/09-jobs-llm-pipeline.md 1.2, 5.5, 6장, 7.2
- spec/design/10-prompts-templates.md 3.1~3.8.1
- spec/design/08-api.md 2.3·3.3 D-03
- spec/12-nfr.md 2.2
- spec/14-test-plan.md 4.6
- decisions.md D-55, D-127, D-128, D-139

## 작업 기록
- 2027-01-01 시작. A(J1 단일 생성 경로, D-727) 로컬 커밋.
- 2027-01-01 B(⑤ 분할 생성·⑤ revise·D-03 생성 API, D-728·D-729) 완료. T-212는 선행 T-211이 `backlog/`라 그대로 둔다. / PR #번호 / 머지 커밋 해시
