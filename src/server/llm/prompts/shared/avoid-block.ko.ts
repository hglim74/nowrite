import 'server-only';

// 차단 회피 지시 블록(10 2.5, 06 FR-462, D-89). avoidReportId가 있는 생성 작업의 messages[0] 끝(09 7.2.1 항목 8)에 넣는다.
// 시스템 문구라 <user_instruction> 밖에 두고 입력 필터 대상이 아니다. 도메인 타입은 import하지 않는다(01 3.3-7).
// 발견 사항 정렬·20건 상한은 호출부(copyright findAvoidBlockSource)가 맞춰 넘긴다.
import { z } from 'zod';

import { header, PromptTemplateError, sanitizeUserText } from '../render';

export const AVOID_BLOCK_LINE_MAX_CHARS = 300;
export const AVOID_BLOCK_EXCERPT_SHORT_CHARS = 120;
export const AVOID_BLOCK_EVIDENCE_CHARS = 150;
const MAX_FINDINGS = 20;

// 10 2.5 itemLabel(화면 라벨 06 15.1보다 짧다)
const ITEM_LABELS: Readonly<Record<string, string>> = {
  input_filter: '입력 필터',
  proper_noun: '고유명사',
  plot_similarity: '설정·플롯',
  text_similarity: '텍스트 유사도',
  quotation: '인용',
  trademark_person: '상표·실존 인물',
};

export const AvoidBlockVars = z.strictObject({
  reportId: z.string().min(8),
  findings: z
    .array(
      z.strictObject({
        itemCode: z.string().refine((code) => Object.hasOwn(ITEM_LABELS, code)),
        excerpt: z.string().nullable(),
        evidence: z.string(),
      }),
    )
    .min(1)
    .max(MAX_FINDINGS),
});
export type AvoidBlockVars = z.infer<typeof AvoidBlockVars>;

// ①~⑳(U+2460~2473)
const circled = (n: number): string => String.fromCodePoint(0x2460 + n - 1);

const chars = (text: string): string[] => Array.from(text);

// 줄바꿈을 공백으로 접고 마커 위조를 막는다. 발췌·근거는 생성물·검사 결과에서 온 텍스트다.
const oneLine = (text: string): string => sanitizeUserText(text.replace(/\s+/g, ' ').trim());

const head = (text: string, n: number): string => chars(text).slice(0, n).join('');

function renderLine(
  n: number,
  { itemCode, excerpt, evidence }: AvoidBlockVars['findings'][number],
): string {
  const label = ITEM_LABELS[itemCode] ?? itemCode;
  const summary = head(oneLine(evidence), AVOID_BLOCK_EVIDENCE_CHARS);
  const line = (quote: string | null) =>
    `${circled(n)} ${label}${quote === null ? '' : ` ‘${quote}’`} — ${summary}`;
  const quote = excerpt === null ? null : oneLine(excerpt);
  const full = line(quote);
  if (chars(full).length <= AVOID_BLOCK_LINE_MAX_CHARS || quote === null) return full;
  const short = line(`${head(quote, AVOID_BLOCK_EXCERPT_SHORT_CHARS)}…`);
  return head(short, AVOID_BLOCK_LINE_MAX_CHARS);
}

export function renderAvoidBlock(vars: AvoidBlockVars): string {
  const parsed = AvoidBlockVars.safeParse(vars);
  if (!parsed.success) {
    throw new PromptTemplateError(`renderAvoidBlock 입력 오류: ${parsed.error.message}`);
  }
  const { reportId, findings } = parsed.data;
  return [
    header('차단 회피 지시', `copyright_report:${reportId.slice(0, 8)}`),
    '다음 구간은 저작권 검사에서 차단되었다. 같은 표현·이름·설정을 쓰지 말라:',
    ...findings.map((finding, i) => renderLine(i + 1, finding)),
  ].join('\n');
}
