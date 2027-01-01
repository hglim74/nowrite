---
id: T-210
title: "화면: 프로젝트 목록·생성 마법사"
milestone: M2
size: M
depends_on: [T-203, T-107]
refs: [FR-101, FR-104, FR-108, NFR-801]
branch: feat/T-210-project-list-wizard-ui
---

## 목표
사용자가 프로젝트를 찾고 새로 만들 수 있도록 프로젝트 목록과 생성 마법사 화면을 만든다. 마법사는 임시 저장을 지원하고 외부 전송 범위를 고지한다.

## 범위
- 포함:
  - 화면 5.1 프로젝트 목록(FR-108 UI 포함)
  - 화면 5.2 생성 마법사
  - 마법사 임시 저장
  - 외부 전송 고지(NFR-801)
  - `/` UI 기반 확인 화면(T-009)을 `/` → `/projects` 리다이렉트로 교체하고 `T-009①` Button 스모크를 다른 화면으로 옮김(D-354)
- 제외:
  - 입력 필터 미리보기(P-07) 연결은 T-301
  - 입력 필터 경고 UX는 T-302

## 완료 조건
- [x] `wizard.spec.ts`·`project-list.spec.ts` 통과(GWT-101-1·104-1)
- [x] 착수 시 외부 확인 X-04(Claude API 데이터 보존·학습 사용 정책)를 확인하고 고지 문구에 반영(15 7.2)
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-210, 4.4 P-3, 7.2 X-04
- spec/design/11-ui-screens.md 5.1, 5.2
- spec/requirements/03-fr-project-documents.md FR-101, FR-104, FR-108
- spec/12-nfr.md 9.1, 9.2
- spec/14-test-plan.md 7.3

## 작업 기록
- 2027-01-01 시작. X-04 확인 결과와 구현 판단은 D-731. 로컬 CI 재현(format·lint·lint:deps·typecheck·prompt-version·unit 95파일 2,221건·integration 35파일 542건·db:generate 변경 없음·build·e2e 32건) 통과. 단위 커버리지 하락(66.63% → 64.11%)은 14 9.4 제외 범위(`src/components/**`·`page.tsx`)의 화면 코드 때문이다.
- PR #39 / 머지 커밋 011ded7
