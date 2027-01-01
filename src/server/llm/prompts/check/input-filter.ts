import 'server-only';

// P-IF 입력 필터 L2(10 5.3, 06 FR-410·411). render()는 messages[0] "작업 지시 + 검사 입력 + L1 힌트"를 만든다.
// system은 블록 A_light(buildSystemA('light'))다. 입력·힌트는 호출자(작업 핸들러)가 도메인 L1 결과로 넘긴다.
import { z } from 'zod';

import { InputFilterOutput } from '../../output-schemas/check';
import { renderTemplate, sanitizeUserText } from '../render';
import type { PromptTemplate } from '../types';

export const INPUT_FILTER_FIELDS = ['title', 'keywords', 'forbiddenElements', 'ideaMemo'] as const;

export const InputFilterPromptVars = z.strictObject({
  // 생성 지시문은 field = null 1개, J7 프로젝트 입력은 4필드(10 5.3)
  inputs: z
    .array(z.strictObject({ field: z.enum(INPUT_FILTER_FIELDS).nullable(), text: z.string() }))
    .min(1),
  // L1-a "모방 요청 후보"(06 FR-410)
  hints: z.array(
    z.strictObject({ patternId: z.string().min(1), quote: z.string(), target: z.string() }),
  ),
});
export type InputFilterPromptVars = z.infer<typeof InputFilterPromptVars>;

const INPUT_FILTER_TPL = `[작업] 아래 입력에서 실존 작가(필명 포함), 기존 작품명(소설·웹소설·웹툰·만화·영화·드라마·게임·애니메이션), 기존 캐릭터명, 실존 인물, 특정 작품·작가를 모방하라는 요청을 찾아 JSON으로 출력한다.
[kind] real_author | existing_work | existing_character | real_person | imitation_request
[규칙]
1. quote는 입력에서 그대로 복사한다. name은 그 대상의 정식 명칭을 쓴다(모방 요청이면 모방 대상의 이름).
2. 아래 "모방 요청 후보"는 규칙 검사가 찾은 표현이다. 후보의 대상이 기존 작품·작가·캐릭터일 때만 imitation_request로 내고, 비유(예: 얼음처럼 차가운)는 내지 않는다.
3. field는 입력 태그의 field 값을 그대로 쓰고, field가 없는 입력이면 null.
[입력]
{{inputs}}
### [모방 요청 후보]
{{hints}}`;

const USER_INSTRUCTION_CLOSE = '</user_instruction>';

// 필드별 격리 태그(10 1.3-3, 5.3). 지시문은 field 속성이 없다.
const wrapInput = ({ field, text }: InputFilterPromptVars['inputs'][number]) =>
  `${field === null ? '<user_instruction>' : `<user_instruction field="${field}">`}\n${sanitizeUserText(text)}\n${USER_INSTRUCTION_CLOSE}`;

// 10 5.3 힌트 형식: - imitate_like: "○○처럼 써줘" (대상: ○○). 없으면 "없음"
const renderHint = (hint: InputFilterPromptVars['hints'][number]) =>
  `- ${hint.patternId}: "${sanitizeUserText(hint.quote)}" (대상: ${sanitizeUserText(hint.target)})`;

export function renderInputFilterInstruction(vars: InputFilterPromptVars): string {
  return renderTemplate(INPUT_FILTER_TPL, {
    inputs: vars.inputs.map(wrapInput).join('\n'),
    hints: vars.hints.length === 0 ? '없음' : vars.hints.map(renderHint).join('\n'),
  });
}

export const INPUT_FILTER_PROMPT: PromptTemplate<InputFilterPromptVars, InputFilterOutput> = {
  id: 'P-IF',
  code: 'check.input_filter',
  task: 'input_filter',
  outputKind: 'json',
  schema: InputFilterOutput,
  varsSchema: InputFilterPromptVars,
  render: renderInputFilterInstruction,
};
