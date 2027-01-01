---
id: T-212
title: "화면: 문서 에디터"
milestone: M2
size: L
depends_on: [T-206, T-208, T-211, T-213]
refs: [FR-123, FR-126, FR-152]
branch: feat/T-212-document-editor-ui
---

## 목표
사용자가 기획 문서를 편집하고 AI 수정 요청·버전 되돌리기·승인을 한 화면에서 하도록 문서 에디터를 만든다.

## 범위
- 포함:
  - 화면 5.4 문서 에디터
  - CodeMirror 6(D-153)
  - AI 수정 요청 패널(FR-123 UI)
  - 버전 목록·되돌리기(FR-126 UI)
  - 승인 모달(11 7.3)
  - 버튼 활성 규칙(11 7.2)
  - 저장 안 한 변경이 있으면 전이 버튼 비활성(D-161)
- 제외:
  - 저작권 검토 패널은 T-308
  - 입력 필터 인라인 경고는 T-302

## 완료 조건
- [x] GWT-152-1 통과
- [x] 11 7.2 버튼 규칙 표 픽스처 테스트 통과
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-212
- spec/design/11-ui-screens.md 5.4, 7.1~7.3, 8.1, 9.6
- spec/requirements/03-fr-project-documents.md FR-123, FR-126, FR-152
- spec/02-state-machines.md 6.3
- spec/14-test-plan.md 7.3
- decisions.md D-153, D-161

## 작업 기록
- 2027-01-01 시작(A: 에디터·저장·7.2 버튼 규칙, D-733).
- 2027-01-01 B: AI 수정·버전·승인 이력 패널, 생성·승인(7.3)·수정 요청 모달, 버전 되돌리기(D-734). 로컬 CI(format·lint·lint:deps·typecheck·unit 2,301·integration 543·build·e2e 40) 통과. 저작권 탭은 T-308, P-08 경고는 T-302, 조정 배지는 T-503으로 넘김.
- M2 종료 점검: T-201~T-213 전부 close, FR-101~161 AC 35/36 테스트 통과, `document-board.spec.ts` 통과. AC-143-1은 FR-143 담당 T-503(M5)에서 닫는다(D-734 ⑦).
