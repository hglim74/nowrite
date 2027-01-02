---
id: T-307
title: 차단 해소·게이트 완성
milestone: M3
size: M
depends_on: [T-301, T-303, T-304, T-305, T-306]
refs: [FR-401, FR-462]
branch: feat/T-307-block-resolution-gate
---

## 목표
검사 항목 6종을 운영 레지스트리에 연결해 저작권 게이트를 완성하고, `block` 판정을 우회 없이 해소하는 절차를 만든다.

## 범위
- 포함:
  - `G-NOT-BLOCKED-HASH`(D-36·D-104)
  - 회피 지시 블록(D-89)
  - 적용 대상 매트릭스 완성(FR-401)
  - R-EX-CR-1~9
  - 운영 레지스트리에서 `FakeCopyrightItem` 제거(D-187)
- 제외:
  - 저작권 검토 패널 화면은 T-308
  - 실제 모델 평가(EV-CR)는 T-310

## 완료 조건
- [x] CF-GT-* 통과
- [x] 14 10.4 R-EX-CR 테스트 전부 통과(DoD-07)
- [x] `grep -r FakeCopyrightItem src/` 0건(테스트 디렉터리만 허용)
- [x] `seedApprovedDocs`가 실제 항목 + fake 어댑터로 동작
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.3 T-307
- spec/requirements/06-fr-copyright.md FR-401, FR-460, FR-462
- spec/design/10-prompts-templates.md 2.5
- spec/02-state-machines.md 6.1~6.3, 8장
- spec/13-edge-cases-acceptance.md 1.3, 2.4, 5.2
- spec/14-test-plan.md 8.7, 10.4
- decisions.md D-36, D-89, D-104, D-187

## 작업 기록
- 2027-01-02 시작(Step 34, D-744) / PR #번호 / 머지 커밋 해시
- 2027-01-02 운영 레지스트리 6종 연결·`fake-items.ts` 삭제, `BLOCKED_CONTENT_UNCHANGED` details.blockedReportId, 회피 지시 블록(10 2.5), `seedApprovedDocs` 운영 항목 + fake 어댑터 전환. CF-GT-01~06, R-EX-CR-1~9(`copyright/failure.test.ts` 등) 통과. GWT-462-2·EC-EP-10은 T-405로 넘김. 닫으면서 T-308·T-310은 open으로, T-405(T-404 대기)·T-601(T-503 대기)은 backlog 유지.
