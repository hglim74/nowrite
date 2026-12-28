---
id: T-611
title: 배포 구성·운영 문서
milestone: M6
size: M
depends_on: [T-605]
refs: [NFR-307, NFR-604, NFR-803, NFR-902, DoD-18]
branch: build/T-611-deploy-ops-docs
---

## 목표
기준 호스트에 운영 구성으로 배포하고, 운영자가 문서만 보고 배포·비밀값 관리·비밀번호 재설정을 할 수 있게 한다.

## 범위
- 포함:
  - `Dockerfile` web·worker 타깃
  - 운영 compose `restart: unless-stopped`·포트 비공개·로그 500MB
  - TLS 프록시 SSE 버퍼링 off
  - `docs/ops/deploy.md`·`secrets.md`·`maintenance-log.md`
  - 비밀번호 재설정 절차
- 제외:
  - 백업·복원 스크립트와 `docs/ops/restore.md`는 T-612

## 완료 조건
- [ ] 기준 호스트에서 운영 compose 기동 → `/api/health` 200
- [ ] 웹 2인스턴스 세션·SSE 정상(NFR-902)
- [ ] 외부에서 5432·6379 접속 불가
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-611
- spec/01-architecture.md 8.3
- spec/12-nfr.md 4.4, 7.5, 9.3, 10
- spec/13-edge-cases-acceptance.md 2.5 EC-SYS-13, 5.4 DoD-18
- spec/15-roadmap-tasks.md 4.4 P-9

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
