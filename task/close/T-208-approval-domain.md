---
id: T-208
title: 승인 도메인·문서 승인
milestone: M2
size: L
depends_on: [T-207, T-204]
refs: [FR-130, FR-131, FR-132, FR-160, FR-161, FR-461]
branch: feat/T-208-approval-domain
---

## 목표
저작권 판정을 확인한 사람만 문서를 승인할 수 있도록 승인 도메인과 문서 승인·수정 요청·이력 API를 만든다. 승인 시 설정 사전을 결정적으로 파싱하고 색인 작업을 등록한다.

## 범위
- 포함:
  - `approval` 모듈
  - D-10 승인, D-11 수정 요청, D-12 승인 이력
  - `warn` 사유 10~2,000자
  - `approvalImpact`
  - 설정 사전 결정적 파싱(D-52)
  - D-13 설정 사전 검색(FR-161 API)
  - TD-11 부수효과로 J10·J11 등록
  - `seedApprovedDocs` 빌더
- 제외:
  - 승인 모달 화면은 T-212
  - 설정 사전 검색 UI는 T-408
  - 회차 확정 승인(FR-461 회차)은 T-407
  - 근거 문서 변경의 회차 영향(TE-18 리셋)은 T-409

## 완료 조건
- [x] FR-130~132·160·161 AC 통과
- [x] `seedApprovedDocs` 빌더로 ①~⑥ 승인 후 `writingGate.open = true`(통합)
- [x] 사유 9자 422 `WARN_REASON_REQUIRED`
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-208
- spec/requirements/03-fr-project-documents.md FR-130~132, FR-160, FR-161
- spec/requirements/06-fr-copyright.md FR-461
- spec/design/08-api.md 2.3·3.3 D-10~D-13
- spec/design/07-data-model.md 5.8, 5.17
- spec/02-state-machines.md 2.3 TD-11~13, 6.3, 6.4
- spec/13-edge-cases-acceptance.md 4.1
- decisions.md D-52

## 작업 기록
- 2027-01-01 시작. A(승인 게이트·D-10~D-12·TD-11→TD-13 전파, D-724) 로컬 커밋.
- 2027-01-01 B(설정 사전 FR-160·D-13 검색·TD-11 J10/J11 등록·`seedApprovedDocs`, D-725) 완료. 닫으면서 T-305·T-409를 `open/`으로 옮긴다. / PR #번호 / 머지 커밋 해시
