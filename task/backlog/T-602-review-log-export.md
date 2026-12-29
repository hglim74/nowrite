---
id: T-602
title: 검토 기록 내보내기 J12
milestone: M6
size: M
depends_on: [T-601]
refs: [FR-481, NFR-803]
branch: feat/T-602-review-log-export
---

## 목표
검토 기록을 JSON 또는 CSV zip으로 내보내 분쟁 증빙으로 쓸 수 있게 하고, 파일 해시로 DB 보고서와 같은지 확인할 수 있게 한다.

## 범위
- 포함:
  - C-08~C-10 API
  - J12 `review_log_export` 작업
  - JSON·CSV zip 7파일(D-88)
  - 매니페스트·파일 해시
  - `EXPORT_DIR` 파일 권한 0600(NFR-803)
  - 24시간 만료 삭제(D-135)
- 제외:
  - (없음)

## 완료 조건
- [ ] FR-481 AC 통과
- [ ] 내보낸 보고서 해시 = DB `report_hash`
- [ ] 만료 후 다운로드 410 `EXPORT_EXPIRED`
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-602
- spec/requirements/06-fr-copyright.md FR-481
- spec/design/08-api.md 2.6 C-08~C-10, 3.6, 6.1
- spec/design/09-jobs-llm-pipeline.md 1.12
- spec/design/07-data-model.md 5.25
- spec/12-nfr.md 9.3
- spec/14-test-plan.md 10.1 GWT-481-1
- decisions.md D-88, D-135

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
