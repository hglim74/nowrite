---
id: T-612
title: 백업·복원
milestone: M6
size: M
depends_on: [T-611, T-603]
refs: [NFR-306, NFR-506, DoD-16]
branch: chore/T-612-backup-restore
---

## 목표
DB를 매일 암호화 백업하고, 복원 훈련으로 2시간 안에 무결성까지 맞는 상태로 되살릴 수 있음을 증명한다.

## 범위
- 포함:
  - `scripts/ops/backup.sh` `pg_dump -Fc` + age 암호화
  - 보관 일별 14개·월별 12개
  - 백업 크기 50% 감소 경고
  - `docs/ops/restore.md`
- 제외:
  - (없음)

## 완료 조건
- [ ] 복원 훈련 1회(MT-04): 2시간 안에 복원
- [ ] 복원 DB 무결성 검증 일치·보고서 수 일치
- [ ] 훈련 기록을 `docs/ops/maintenance-log.md`에 남김
- [ ] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.6 T-612
- spec/12-nfr.md 4.3
- spec/14-test-plan.md 11.1 MT-04
- spec/13-edge-cases-acceptance.md 5.4 DoD-16
- spec/15-roadmap-tasks.md 6 RK-08
- decisions.md D-169

## 작업 기록
- YYYY-MM-DD 시작 / PR #번호 / 머지 커밋 해시
