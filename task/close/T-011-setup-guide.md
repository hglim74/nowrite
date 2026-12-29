---
id: T-011
title: 개발 환경 문서 docs/setup.md
milestone: M0
size: S
depends_on: [T-005, T-006, T-009]
refs: [DoD-18]
branch: docs/T-011-setup-guide
---

## 목표
새 개발자가 문서만 보고 환경을 세울 수 있어야 한다. 이 문서는 MVP 출시 판정(DoD-18)의 설치 항목에도 쓰인다.

## 범위
- 포함:
  - 15 2.1의 1~10단계 런북을 명령과 확인 방법까지 포함해 쓴다.
  - API 키 없이 실행하는 방법(fake 공급자)을 안내한다.
  - 문제 해결 항목을 5개 이상 넣는다: 포트 충돌, pnpm 버전, Docker 권한, `.model-cache` 다운로드, `init.sql` 재실행.
- 제외:
  - 운영 배포 문서(`docs/ops/*`)는 T-611

## 완료 조건
- [x] 새 디렉터리에 클론해 문서만 보고 1~10단계를 60분 안에 마침(소요 시간을 PR 본문에 기록)
- [x] 문제 해결 항목 5개 이상
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 2.1, 2.3 T-011
- spec/13-edge-cases-acceptance.md 5장 DoD-18

## 작업 기록
- 2026-12-29 시작 / PR #14 / 머지 커밋 해시는 main 이력 참조(D-331 방식)
