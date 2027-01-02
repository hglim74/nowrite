---
id: T-308
title: "화면: 저작권 검토 패널·무보장 고지"
milestone: M3
size: M
depends_on: [T-307, T-212]
refs: [FR-472, FR-491]
branch: feat/T-308-copyright-panel-ui
---

## 목표
사용자가 문서·회차의 저작권 판정과 걸린 구간을 확인하고 검사의 한계를 알 수 있도록 공용 저작권 검토 패널과 무보장 고지를 만든다.

## 범위
- 포함:
  - 문서·회차 공용 `CopyrightPanel`(FR-472)
  - 걸린 구간 본문 강조(11 8.2)
  - 차단 안내(11 7.5)
  - 무보장 고지 문구(FR-491)
- 제외:
  - 회차 에디터에 패널 배치는 T-411
  - 검토 기록 화면의 고지는 T-601

## 완료 조건
- [ ] `copyright-panel.spec.ts` 통과(GWT-472-1)
- [ ] 패널·경고 승인 모달에 고지 표시
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-308
- spec/requirements/06-fr-copyright.md FR-472, FR-491
- spec/design/11-ui-screens.md 5.4, 6.3, 6.5, 7.5, 8.2
- spec/design/08-api.md 2.6·3.6
- spec/14-test-plan.md 7.3

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
