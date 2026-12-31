---
id: T-203
title: 프로젝트 도메인·API
milestone: M2
size: L
depends_on: [T-105, T-108, T-109]
refs: [FR-101, FR-102, FR-103, FR-104, FR-105, FR-106, FR-107, FR-108, NFR-405]
branch: feat/T-203-project-domain-api
---

## 목표
프로젝트를 만들고 조회·변경·보관할 수 있도록 프로젝트 도메인과 P-01~P-06 API를 만든다. 생성 시 기획 문서 6개와 회차 행을 함께 만들고, 설정 변경은 리비전으로 남긴다.

## 범위
- 포함:
  - P-01~P-06 엔드포인트
  - 프로젝트 생성 시 문서 6행(TD-00)·회차 행(TE-00) 생성
  - 설정 리비전(D-58·D-101)
  - 설정 변경 TD-14
  - 총 회차 사전 변경(D-50)
  - 보관·보관 해제(D-51)
  - `seedProject` 빌더
  - J7 입력 필터 등록 지점 함수(빈 연결)
- 제외:
  - J7 핸들러 연결은 T-301
  - 프로젝트 목록·생성 마법사 화면은 T-210
  - 문서 보드·설정 시트 화면은 T-211

## 완료 조건
- [ ] FR-102~108 AC 전부 통과
- [ ] P-01 201 후 문서 6개 `draft`·회차 `total`개 `pending`(GWT-103-*)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-203, 4.4 P-3
- spec/requirements/03-fr-project-documents.md FR-101~108
- spec/design/08-api.md 2.2·3.2 P-01~P-06
- spec/design/07-data-model.md 5.3, 5.4, 5.5, 5.9
- spec/02-state-machines.md 2.3 TD-00·TD-14, 5.2 TE-00
- spec/12-nfr.md 5.4
- spec/13-edge-cases-acceptance.md 4.1
- decisions.md D-50, D-51, D-58, D-101

## 작업 기록
- 2027-01-01 시작 / PR #번호 / 머지 커밋 해시
