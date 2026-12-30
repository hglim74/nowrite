---
id: T-102
title: "스키마: 사용자·세션·프로젝트·문서"
milestone: M1
size: M
depends_on: [T-101]
refs: [FR-125, NFR-901]
branch: feat/T-102-schema-project-documents
---

## 목표
인증과 프로젝트·기획 문서 기능이 쓰는 테이블 8개를 07 5.1~5.8대로 Drizzle 스키마와 마이그레이션으로 만든다.

## 범위
- 포함:
  - `users`·`sessions`·`projects`·`project_settings_revisions`·`documents`·`document_versions`·`document_chunks`·`dictionary_entries`
  - 07 5.1~5.8의 컬럼·CHECK·인덱스
  - 07 5.1~5.8 일치를 확인하는 `information_schema` 조회 테스트
- 제외:
  - 트리거(append-only·DELETE 금지 등)는 T-105
  - 회차 테이블은 T-103, 저작권·작업 테이블은 T-104

## 완료 조건
- [ ] `pnpm db:generate && pnpm db:migrate` 성공
- [ ] 07 5.1~5.8의 컬럼·CHECK·인덱스가 `information_schema` 조회 테스트와 일치
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.1 T-102, 4.4 P-1
- spec/design/07-data-model.md 1장, 5.1~5.8, 12.1~12.3
- spec/12-nfr.md NFR-901

## 작업 기록
- 2026-12-30 시작 / PR #번호 / 머지 커밋 해시
