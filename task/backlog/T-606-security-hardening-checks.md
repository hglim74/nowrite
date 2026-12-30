---
id: T-606
title: 보안 강화 검사
milestone: M6
size: M
depends_on: [T-411, T-506]
refs: [NFR-404, NFR-405, NFR-407, NFR-602]
branch: test/T-606-security-hardening-checks
---

## 목표
비밀값 노출·잘못된 입력·로그의 원고 기록·프롬프트 인젝션을 자동 검사로 막아 출시 전 보안 기준을 증명한다.

## 범위
- 포함:
  - 번들 비밀값 검사(NFR-404)
  - 요청 퍼징 50케이스(NFR-405)
  - 로그 센티널 원고 20자 검사(NFR-602, DoD-15)
  - 인젝션 회귀 `pnpm test:llm-injection` 24건(NFR-407)
- 제외:
  - (없음)

## 완료 조건
- [ ] 퍼징 50케이스 400/413만 반환
- [ ] 센티널 테스트 0건(DoD-15)
- [ ] 인젝션 24건 3개 조건 0(NFR-407, 실제 API 1회)
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-606
- spec/12-nfr.md 5.3, 5.4, 5.6, 7.3
- spec/14-test-plan.md 3.6, 5.6
- spec/13-edge-cases-acceptance.md 5.3 DoD-15
- spec/15-roadmap-tasks.md 4.4 P-9

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
