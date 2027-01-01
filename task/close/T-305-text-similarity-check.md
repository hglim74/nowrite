---
id: T-305
title: 텍스트 유사도 검사
milestone: M3
size: L
depends_on: [T-207, T-208]
refs: [FR-440, FR-441, FR-442, NFR-112]
branch: feat/T-305-text-similarity-check
---

## 목표
원고 문장이 코퍼스의 기존 문장과 연속으로 일치하는지 결정적으로 계산해 판정하도록 J5 `text_similarity` 검사 항목, J10 shingle 색인, 기준값 설정 API를 만든다.

## 범위
- 포함:
  - 정규화(D-84)
  - J10 `text_index` shingle 색인(D-99)
  - 최대 연속 일치 계산
  - 코퍼스 규칙
  - 색인 대기 120초(D-129)
  - 기준값 설정 C-04·C-05와 `copyright_settings_history`(D-85)
  - 법률 검토 기본값 L-1(연속 50자 차단·20자 경고)을 환경 변수 `COPYRIGHT_TEXT_*` 기본값으로 둠(15 7.1)
- 제외:
  - 기준값 설정 탭 화면(FR-442 UI)은 T-601
  - NFR-112 기준 호스트 실측은 T-609

## 완료 조건
- [x] CF-TX-01~18 전부 통과(19·20·21·49·50·51자 경계)
- [x] 경고 ≥ 차단 저장 시 400
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-305, 4.4 P-5, 7.1 L-1
- spec/requirements/06-fr-copyright.md FR-440, FR-441, FR-442
- spec/design/09-jobs-llm-pipeline.md 1.6, 1.11
- spec/design/07-data-model.md 5.20, 5.22
- spec/design/08-api.md 2.6·3.6 C-04·C-05
- spec/12-nfr.md 1장 NFR-112
- spec/14-test-plan.md 8.1
- decisions.md D-84, D-85, D-99, D-129

## 작업 기록
- 2027-01-01 시작 / PR #번호 / 머지 커밋 해시
- 2027-01-01 A 단계: 정규화(D-84)·xxHash64·J10 `text_index` 핸들러·최대 연속 일치 계산·코퍼스 규칙, CF-TX-01~17 단위(메모리 색인)·J10 통합 테스트 통과(D-735). 남은 것: 검사 항목 등록·SQL 코퍼스·색인 대기 120초·C-04·C-05(B 단계)
- 2027-01-01 B 단계: `text_similarity` 운영 항목 등록·SQL 코퍼스·색인 대기 120초(`corpusPendingSourceIds`, `copyright.corpus_pending`)·보고서 `corpus_snapshot`·C-04·C-05와 `copyright_settings_history`(D-736). CF-TX-01~21 통과(SQL 경로 통합 포함). 로컬 CI(format·lint·lint:deps·typecheck·unit 2,360·integration 573·build) 통과. 기준값 설정 탭 화면은 T-601, NFR-112 실측은 T-609로 넘김.
