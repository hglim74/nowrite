---
id: T-302
title: 입력 필터 경고 UX
milestone: M3
size: M
depends_on: [T-301, T-212]
refs: [FR-412]
branch: feat/T-302-input-filter-warning-ux
---

## 목표
입력 필터 결과가 `warn`이면 사용자가 입력 단계와 문서 보드에서 바로 알 수 있도록 경고 UX를 만든다.

## 범위
- 포함:
  - 입력창 인라인 경고(`InputFilterHint`)
  - 전송 확인 모달(발견 ≥ 1)
  - 문서 보드 배너(11 2.4 우선순위 8)
  - 배너 숨기기 P-09(D-156)
- 제외:
  - 입력 필터 판정 로직·J7은 T-301

## 완료 조건
- [ ] GWT-412-1 통과
- [ ] 배너 숨기기 후 새로고침해도 유지(E2E)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-302
- spec/requirements/06-fr-copyright.md FR-412
- spec/design/11-ui-screens.md 2.4, 5.2, 5.3, 9.5
- spec/design/08-api.md 2.3 P-09
- spec/13-edge-cases-acceptance.md 4.4
- spec/14-test-plan.md 7.3
- decisions.md D-156

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
