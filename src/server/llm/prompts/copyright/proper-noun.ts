import 'server-only';

// 고유명사 충돌 프롬프트(10 5.2.1~5.2.3, 06 FR-420·421). system은 블록 A_review(buildSystemA('review')),
// P-CR-WS는 system 없이 웹 검색 도구만 쓴다(09 12.2). 원문 최소 전송(01 6.1-7, NFR-802): P-CR-WS에는 질의 문자열만 넣는다.
import { z } from 'zod';

import { ProperNounClassifyOutput, ProperNounExtractOutput } from '../../output-schemas/copyright';
import { header, renderTemplate, sanitizeUserText } from '../render';
import type { PromptTemplate } from '../types';

const PROPER_NOUN_KINDS = ['title', 'person', 'place', 'ability', 'organization'] as const;

// ── P-CR-PN-X ─────────────────────────────────────────

export const ProperNounExtractPromptVars = z.strictObject({
  subjectKind: z.string().min(1),
  versionNo: z.int().min(1),
  chunkIndex: z.int().min(1),
  chunkCount: z.int().min(1),
  text: z.string(),
  // 설정 사전 이름·별칭(10 5.2.1 `- 이서준 (별칭: 서준)` 형식, ≤10,000자는 호출자가 맞춘다)
  dictionary: z.array(z.strictObject({ name: z.string().min(1), aliases: z.array(z.string()) })),
});
export type ProperNounExtractPromptVars = z.infer<typeof ProperNounExtractPromptVars>;

const EXTRACT_TPL = `[작업] 검사 대상 텍스트에 나오는 고유명사 중 아래 설정 사전에 없는 것을 최대 30개 뽑는다.
[대상 종류 kind] title(작품·책·노래 등의 제목), person(인물명), place(지명), ability(능력·기술·무공·마법의 이름), organization(조직·단체·문파·길드·회사 이름). 물품·사건·일반 명사는 뽑지 않는다.
[규칙] 1자 이름은 뽑지 않는다. 같은 이름은 한 번만, 텍스트에 처음 나온 순서대로 쓴다. quote에는 그 이름이 처음 나온 문장 일부를 그대로 복사한다.
### [설정 사전]
{{dictionaryNames}}
{{targetHeader}}
{{text}}`;

const dictionaryLine = ({ name, aliases }: ProperNounExtractPromptVars['dictionary'][number]) =>
  aliases.length === 0
    ? `- ${sanitizeUserText(name)}`
    : `- ${sanitizeUserText(name)} (별칭: ${aliases.map(sanitizeUserText).join(', ')})`;

export function renderProperNounExtractInstruction(vars: ProperNounExtractPromptVars): string {
  return renderTemplate(EXTRACT_TPL, {
    dictionaryNames:
      vars.dictionary.length === 0 ? '없음' : vars.dictionary.map(dictionaryLine).join('\n'),
    targetHeader: header(
      '검사 대상',
      `${vars.subjectKind}@v${String(vars.versionNo)} · 묶음 ${String(vars.chunkIndex)}/${String(vars.chunkCount)}`,
    ),
    text: sanitizeUserText(vars.text),
  });
}

export const PROPER_NOUN_EXTRACT_PROMPT: PromptTemplate<
  ProperNounExtractPromptVars,
  ProperNounExtractOutput
> = {
  id: 'P-CR-PN-X',
  code: 'copyright.proper_noun_extract',
  task: 'copyright_review',
  outputKind: 'json',
  schema: ProperNounExtractOutput,
  varsSchema: ProperNounExtractPromptVars,
  render: renderProperNounExtractInstruction,
};

// ── P-CR-WS ───────────────────────────────────────────

export const WebSearchPromptVars = z.strictObject({ query: z.string().min(1).max(500) });
export type WebSearchPromptVars = z.infer<typeof WebSearchPromptVars>;

// 09 12.2 확정 문구
const WEB_SEARCH_TPL =
  '다음 질의로 web_search를 정확히 1번 실행하고, 결과를 요약하지 말고 끝내라: {{query}}';

export const renderWebSearchInstruction = (vars: WebSearchPromptVars): string =>
  renderTemplate(WEB_SEARCH_TPL, { query: vars.query });

export const WEB_SEARCH_PROMPT: PromptTemplate<WebSearchPromptVars, string> = {
  id: 'P-CR-WS',
  code: 'copyright.web_search',
  task: 'copyright_review',
  outputKind: 'text',
  schema: z.string(),
  varsSchema: WebSearchPromptVars,
  render: renderWebSearchInstruction,
};

// ── P-CR-PN-C ─────────────────────────────────────────

export const ProperNounClassifyPromptVars = z.strictObject({
  candidates: z
    .array(
      z.strictObject({
        // N01부터(D-141)
        id: z.string().regex(/^N\d{2}$/),
        name: z.string().min(1),
        kind: z.enum(PROPER_NOUN_KINDS),
        hits: z.array(z.strictObject({ title: z.string(), url: z.string(), snippet: z.string() })),
      }),
    )
    .min(1)
    .max(20),
});
export type ProperNounClassifyPromptVars = z.infer<typeof ProperNounClassifyPromptVars>;

const CLASSIFY_TPL = `[작업] 후보 이름마다 기존 작품·상표에서 같은 이름이 쓰였는지 검색 결과로 판단해 JSON으로 출력한다. 모든 후보(N01…)에 결과를 하나씩 낸다.
[필드]
- matchType: exact(공백·대소문자를 무시하면 완전히 같음) | partial(기존 이름을 포함하거나 기존 이름에 포함됨, 또는 한 글자만 다르고 길이 4자 이상) | none
- sourceKind: 기존 쓰임의 종류 work_title | character | place | ability | organization | brand | other. matchType = none이면 other
- distinctiveness: high(특정 작품을 위해 만든 조어나 고유한 조합) | medium(조어이나 여러 작품에 드물게 쓰임) | low(일반 명사, 장르 관용어(예: 천마, 마탑), 흔한 한국 인명(예: 김민준), 실재 지명)
- sources: 판단 근거로 쓴 검색 결과. url은 아래 검색 결과에 있는 URL을 글자 그대로 복사한다. 근거가 없으면 빈 배열
{{candidates}}`;

const oneLine = (text: string) => sanitizeUserText(text.replace(/\s+/gu, ' ').trim());
const clip = (text: string, max: number) => Array.from(text).slice(0, max).join('');

const renderCandidate = (c: ProperNounClassifyPromptVars['candidates'][number]): string => {
  const hits =
    c.hits.length === 0
      ? '검색 결과 없음'
      : c.hits
          .map(
            (hit, i) =>
              `R${String(i + 1)}. ${oneLine(hit.title)} | ${hit.url} | ${oneLine(clip(hit.snippet, 300))}`,
          )
          .join('\n');
  return `### [후보 ${c.id} · ${c.kind}] ${oneLine(c.name)}\n${hits}`;
};

export const renderProperNounClassifyInstruction = (vars: ProperNounClassifyPromptVars): string =>
  renderTemplate(CLASSIFY_TPL, { candidates: vars.candidates.map(renderCandidate).join('\n') });

export const PROPER_NOUN_CLASSIFY_PROMPT: PromptTemplate<
  ProperNounClassifyPromptVars,
  ProperNounClassifyOutput
> = {
  id: 'P-CR-PN-C',
  code: 'copyright.proper_noun_classify',
  task: 'copyright_review',
  outputKind: 'json',
  schema: ProperNounClassifyOutput,
  varsSchema: ProperNounClassifyPromptVars,
  render: renderProperNounClassifyInstruction,
};

export const PROPER_NOUN_PROMPTS = [
  PROPER_NOUN_EXTRACT_PROMPT,
  WEB_SEARCH_PROMPT,
  PROPER_NOUN_CLASSIFY_PROMPT,
] as const;
