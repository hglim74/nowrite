---
id: T-205
title: 문서 버전·편집·되돌리기·파서
milestone: M2
size: L
depends_on: [T-203, T-204]
refs: [FR-110, FR-111, FR-112, FR-113, FR-114, FR-115, FR-116, FR-124, FR-125, FR-126, FR-370, FR-490]
branch: feat/T-205-document-versions
---

## 목표
문서의 모든 변경이 버전으로 남고, 사람이 직접 편집·되돌리기할 수 있도록 버전 저장 규칙과 편집 API를 만든다. 문서 6종의 구조를 파싱·검사하고 버전마다 작성 주체와 출처를 기록한다.

## 범위
- 포함:
  - `document_versions` 저장 규칙
  - D-04 직접 편집 저장
  - D-05~D-07 버전 목록·원문·되돌리기
  - `parseDocument` 6종(D-138)
  - 구조 검사(FR-110~116)
  - `created_by`·`source` 기록(FR-490 원천 데이터)
- 제외:
  - AI 생성·수정 요청(D-03)은 T-206
  - 버전 diff 화면·`lib/diff.ts`는 T-213
  - 에디터 화면(버전 목록·되돌리기 UI)은 T-212

## 완료 조건
- [x] 해당 FR AC 전부 통과
- [x] 같은 해시 저장 시 `200 { changed: false }`(D-53)
- [x] 버전 행 UPDATE 경로 0(T-105 트리거 테스트 재사용)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-205, 4.4 P-3
- spec/requirements/03-fr-project-documents.md FR-110~116, FR-124~126
- spec/requirements/06-fr-copyright.md FR-490
- spec/design/08-api.md 2.3·3.3 D-04~D-07
- spec/design/07-data-model.md 5.6, 8장
- spec/design/10-prompts-templates.md 3.9
- spec/13-edge-cases-acceptance.md 4.1
- decisions.md D-53, D-138

## 작업 기록
- 2027-01-01 시작. A(파서·구조 검사, D-715)·B(버전 저장·D-04~D-07, D-716) 완료 / PR #번호 / 머지 커밋 해시
