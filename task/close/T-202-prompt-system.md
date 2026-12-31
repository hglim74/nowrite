---
id: T-202
title: 프롬프트 체계
milestone: M2
size: L
depends_on: [T-201]
refs: [FR-413]
branch: feat/T-202-prompt-system
---

## 목표
모든 LLM 작업이 같은 규칙으로 프롬프트를 조립하도록 `prompts/` 렌더러와 공통 시스템 블록, 장르 템플릿, 프롬프트 버전 관리를 만든다. 프롬프트가 바뀌면 `PROMPT_VERSION`도 바뀌도록 CI에서 강제한다.

## 범위
- 포함:
  - `prompts/` 렌더러(10 1.3)
  - 블록 A·A_review·A_light(10 2.1~2.3)
  - `copyright-rules.ko.ts`: FR-413 원문 그대로
  - 프로젝트 설정 블록(10 2.4)
  - `sanitizeUserText`(D-144)
  - `PROMPT_VERSION`
  - 장르 템플릿 4종(D-11·D-146)
  - `scripts/check-prompt-version.ts`와 CI 6단계(`check-prompt-version`) 추가
- 제외:
  - 작업별 프롬프트 본문(P-DOC-01~06 등)은 해당 작업(예: 문서 생성 J1은 T-206)
  - 입력 필터(L1·L2 P-IF)는 T-301
  - LLM 평가 세트 실행은 T-310·T-412

## 완료 조건
- [x] 14 3.3 스키마 계약 테스트(스키마별 정상 1 + 위반 1 이상) 통과
- [x] 마커 위조 입력 테스트 통과
- [x] 프롬프트 파일 변경 + `PROMPT_VERSION` 미변경 PR에서 CI 6단계 실패
- [x] 0.1 공통 완료 조건(DoW) 6개

## 참고 명세
- spec/15-roadmap-tasks.md 3.2 T-202, 4.4 P-3
- spec/design/10-prompts-templates.md 1장, 2.1~2.4
- spec/requirements/06-fr-copyright.md FR-413
- spec/design/09-jobs-llm-pipeline.md 9.4
- spec/12-nfr.md 5.6
- spec/14-test-plan.md 3.3, 9.3
- decisions.md D-11, D-144, D-146, D-582~D-593

## 작업 기록
- 2026-12-31 시작 / PR #22 / 머지 커밋은 decisions.md에 기록(D-348 관례)
- 2026-12-31 로컬 CI 전체 재현 통과(unit 1033·integration 154·e2e 3, 커버리지 하락 없음, D-605)
- 2026-12-31 CI 6단계 음성 검증: PR base(`main`)에 `prompts/index.ts`가 없어 최초 도입 규칙(D-587)으로 PR 안에서는 재현할 수 없다. 통합 테스트 (a)와 로컬 임시 커밋(`writer-role.ko.ts` 공백 1자, `--base HEAD~1` → 종료 코드 1)으로 확인했다(D-606).
