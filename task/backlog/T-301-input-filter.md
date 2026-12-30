---
id: T-301
title: 입력 필터
milestone: M3
size: M
depends_on: [T-202, T-207, T-203]
refs: [FR-410, FR-411, NFR-407]
branch: feat/T-301-input-filter
---

## 목표
프로젝트 입력값(키워드·금지 요소·기획 메모 등)에 기존 작품 모방 요청이 섞였는지 알리도록 입력 필터 L1 결정적 규칙·L2 LLM 판정과 J7 핸들러를 만든다. 입력 필터는 경고만 하고 차단하지 않는다.

## 범위
- 포함:
  - L1 결정적 규칙
  - `lexicon.ko.json` 300항목 이상(10 9장)
  - L2 P-IF 프롬프트
  - J7 `input_filter` 핸들러(T-203이 둔 등록 지점에 연결)
  - P-07·P-08 L1 미리보기 API
  - `input_filter_result` 기록(D-82·D-145)
- 제외:
  - 입력창 인라인 경고·전송 확인 모달·보드 배너·숨기기 UX는 T-302
  - 실제 모델 인젝션 회귀(NFR-407)는 T-310·T-606

## 완료 조건
- [ ] CF-IF-* 전부 통과
- [ ] 입력 필터 최대 판정 `warn`(차단 0)
- [ ] 사전 스키마 검증 `entries ≥ 300` 통과
- [ ] 착수 시 외부 확인 X-06(`lexicon.ko.json` 300항목의 출처)을 확인하고 결과를 작업 기록에 남김(15 7.2)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-301, 4.4 P-5, 7.2 X-06
- spec/requirements/06-fr-copyright.md FR-410, FR-411, FR-413
- spec/design/10-prompts-templates.md 5.3, 9장
- spec/design/09-jobs-llm-pipeline.md 1.8
- spec/design/08-api.md 2.3·3.3 P-07·P-08
- spec/design/07-data-model.md 5.3 `input_filter_result`
- spec/12-nfr.md 5.6
- spec/14-test-plan.md 8.2
- decisions.md D-82, D-145

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
