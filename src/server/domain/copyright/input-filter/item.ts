import 'server-only';

// J5 `input_filter` 검사 항목(06 FR-401 ※1, D-82). 문서·회차 보고서는 새로 검사하지 않고 검사 대상 버전을 만든 입력의
// `input_filter_result`를 복사한다. 구간은 지시문 기준이라 대상 텍스트 구간으로 쓰지 않는다(unlocated).
// 프로젝트 입력(project_input)은 J7이 직접 L1+L2를 돌려 보고서를 만든다(09 1.8).
import type { CopyrightCheckItem, FindingDraft, ItemRunOutput } from '../types';
import { inputFilterSummary, toInputFilterDraft } from './result';

export function createInputFilterItem(): CopyrightCheckItem {
  return {
    itemCode: 'input_filter',
    run(target): Promise<ItemRunOutput> {
      if (target.targetType === 'project_input') {
        return Promise.reject(new Error('[input_filter] 프로젝트 입력은 J7 input_filter가 검사함'));
      }
      const result = target.inputFilterResult;
      const origin =
        target.authorship?.source === 'revert'
          ? 'copied_from_version'
          : (result?.origin ?? 'version_input');
      // 지시문이 비어 있고 ①이 아니어서 결과가 없으면 pass, 발견 0건(06 FR-401 ※1)
      if (result === null) {
        return Promise.resolve({
          findings: [],
          summary: '검사할 지시문 없음 — 발견 사항 없음',
          model: null,
          extra: { origin },
        });
      }
      const findings: FindingDraft[] = result.findings.map((finding) => ({
        ...toInputFilterDraft(finding),
        span: null,
        excerpt: null,
      }));
      // L2 실패 결과는 발견 0건이어도 warn이다(06 FR-411). 항목 판정이 pass로 접히지 않게 표지 1건을 둔다.
      if (result.status === 'l2_failed' && findings.length === 0) {
        findings.push({
          verdict: 'warn',
          span: null,
          evidence: 'FR-411 l2_failed: LLM 심사를 마치지 못해 사전·패턴 검사 결과만 남음',
          details: { detector: 'l2_llm', status: 'l2_failed' },
        });
      }
      return Promise.resolve({
        findings,
        summary: inputFilterSummary(result),
        model: result.model,
        extra: { origin, status: result.status, promptVersion: result.promptVersion },
      });
    },
  };
}
