// 평가 결과 저장·리포트(14 3.5, T-310). 결과 JSON은 tests/llm-eval/results/<PROMPT_VERSION>.json에 세트별로 합쳐
// 이전 버전과 비교하고, 사람이 읽는 요약은 reports/llm-eval/<date>.md로 남긴다. 파일 쓰기는 호출자가 한다.
import { checkEvCrCriteria, type CaseResult, type EvCrMetrics } from './scoring';

export const RESULTS_DIR = 'tests/llm-eval/results';
export const REPORTS_DIR = 'reports/llm-eval';

export interface EvalRunInfo {
  // KST 날짜 YYYY-MM-DD
  date: string;
  promptVersion: string;
  model: string;
  // 실제 사용량 기준 추정 비용(09 11.2). 가격표에 없는 모델이면 null
  costUsd: number | null;
  calls: number;
}

export interface EvCrSetResult {
  run: EvalRunInfo;
  metrics: EvCrMetrics;
  passed: boolean;
  cases: CaseResult[];
}

export interface EvalResultsFile {
  promptVersion: string;
  sets: Record<string, EvCrSetResult>;
}

// 같은 PROMPT_VERSION 결과 파일에 EV-CR 결과를 넣는다(다른 세트 결과는 그대로 둔다, T-412 재사용).
export function mergeResults(
  existing: EvalResultsFile | null,
  setName: string,
  result: EvCrSetResult,
): EvalResultsFile {
  return {
    promptVersion: result.run.promptVersion,
    sets: { ...(existing?.sets ?? {}), [setName]: result },
  };
}

export const kstDate = (date: Date): string =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

const pct = (n: number): string => n.toFixed(3);
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export function renderEvCrReport(result: EvCrSetResult): string {
  const { run, metrics, cases } = result;
  const checks = checkEvCrCriteria(metrics);
  const failed = cases.filter((c) => !c.correct);
  const rerun = cases.filter((c) => c.attempts.length > 1);
  const lines = [
    `# LLM 평가 세트 결과 ${run.date}`,
    '',
    `- 세트: EV-CR 저작권 심사(14 3.5)`,
    `- PROMPT_VERSION: \`${run.promptVersion}\``,
    `- 모델: \`${run.model}\``,
    `- 호출 수: ${String(run.calls)} · 추정 비용: ${run.costUsd === null ? '알 수 없음' : `$${run.costUsd.toFixed(2)}`}`,
    `- 결과: **${result.passed ? '합격' : '불합격'}** (맞음 ${String(metrics.correct)}/${String(metrics.total)}, 재실행 ${String(rerun.length)}건)`,
    '',
    '## 합격 기준',
    '',
    '| 지표 | 실제 | 기준 | 결과 |',
    '|---|---|---|---|',
    ...checks.map(
      (c) => `| ${c.name} | ${pct(c.actual)} | ${c.threshold} | ${c.passed ? '통과' : '미달'} |`,
    ),
    '',
    '## 틀린 건',
    '',
  ];
  if (failed.length === 0) {
    lines.push('없음');
  } else {
    lines.push('| ID | 기대 | 최종 | 시도 |', '|---|---|---|---|');
    for (const c of failed) {
      const attempts = c.attempts.map((a) => `${a.verdict}(${a.detail})`).join(' / ');
      lines.push(`| ${c.id} | ${c.expected} | ${c.final} | ${cell(attempts)} |`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
