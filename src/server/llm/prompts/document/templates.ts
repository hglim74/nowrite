import 'server-only';

// 기획 문서 생성 프롬프트(10 3.1~3.7·3.8.1). render()는 messages[0] 블록 1 "작업 지시"(공통 문서 지시 + 문서별 지시
// + 장르 문서 지침)만 만든다. 블록 B·프로젝트 설정·추가 지시·현재 버전은 맥락 조립기(09 7.2)가 잇는다(D-727).
import { z } from 'zod';

import { type DocumentType, GENRE_TEMPLATES } from '@/db/schema/enums';

import { arcDefaultsFor, getGenreTemplate } from '../../genre-templates';
import { renderGenreDocumentGuidance } from '../../genre-templates/guidance';
import { DocumentTextOutput } from '../../output-schemas/document';
import { header, renderTemplate, wrapUserInstruction } from '../render';
import type { PromptTemplate } from '../types';

// 10 3.1 블록 머리표의 문서 라벨
export const DOCUMENT_LABELS: Readonly<Record<DocumentType, string>> = {
  project_brief: '작품 기획서',
  worldbuilding: '세계관 설정',
  characters: '인물 설정',
  arc_structure: '전체 구성',
  episode_outline: '회차별 아웃라인',
  style_guide: '문체 가이드',
};

// 10 3.1.1 maxChars. ⑤는 분할 범위 회차 수 × 350 + 500(OUTLINE_ITEM_MAX_CHARS)
export const DOCUMENT_MAX_CHARS: Readonly<
  Record<Exclude<DocumentType, 'episode_outline'>, number>
> = {
  project_brief: 8_000,
  worldbuilding: 30_000,
  characters: 30_000,
  arc_structure: 20_000,
  style_guide: 12_000,
};

const COMMON_TPL = `[작업] {{docLabel}}({{docType}}) 문서를 Markdown으로 작성한다.
[형식 규칙]
1. 아래 "필수 섹션"을 표에 적힌 제목 그대로 H2(## 제목)로 모두 쓴다. 섹션 순서는 표 순서를 따른다. 필수 섹션 밖의 H2를 추가해도 되지만 3개 이하로 한다.
2. 항목 제목은 H3(### 제목), 필드는 "- **필드명**: 값" 한 줄로 쓴다. 값이 여러 개면 쉼표로 구분한다.
3. 표는 GFM 표로 쓰고 헤더 문자열을 지시와 똑같이 쓴다.
4. 문서 전체는 {{maxChars}}자 이하로 쓴다.
5. 블록 B의 앞 문서와 모순되는 내용을 쓰지 않는다. 앞 문서에 있는 인물·용어 이름은 같은 표기로 쓴다.
6. 금지 요소 목록의 소재와 표현은 어느 섹션에도 쓰지 않는다.
7. 문서 본문이 끝나면 필요할 때만 <<<NOTES>>> 줄을 쓰고 그 아래에 "- "로 시작하는 메모를 5줄 이하, 합계 300자 이하로 적는다.`;

const BRIEF_TPL = `[필수 섹션]
## 제목 후보 — 번호 목록 3~5개. {{fixedTitleSentence}}기존 작품 제목과 같거나 한두 글자만 다른 제목을 쓰지 않는다.
## 로그라인 — 주인공, 목표, 갈등이 드러나는 1~2문장, 300자 이하.
## 장르 — "- **메인 장르**: {{genreLabel}}"와 "- **하위장르**: 태그1, 태그2"(1~3개).
## 타깃 독자 — 연령대, 선호 취향, 주 이용 플랫폼 유형을 각 1줄 필드로.
## 톤 — 톤 키워드 3~5개를 목록으로, 키워드마다 1문장 설명.
## 핵심 재미 요소 — 목록 3~5개.
## 차별점 — 목록 2~4개, 항목마다 "관습: … → 이 작품: …" 형식. 관습은 장르 관용 요소 수준으로만 쓴다.
## 시놉시스 — 전체 줄거리 300~2,000자.
키워드는 로그라인·핵심 재미 요소·차별점 중 두 곳 이상에 반영한다. <user_instruction>의 기획 메모는 방향 참고로 쓰고, 기존 작품을 언급한 부분은 저작권 고정 규칙 1을 따른다.`;

const FIXED_TITLE_TPL = '1번은 "{{fixedTitle}}"로 둔다. ';

const WORLDBUILDING_TPL = `[필수 섹션]
## 시대·장소 — 시대 배경 1문단 + 주요 무대 지역 목록 2개 이상(항목마다 "지역명: 설명").
## 사회 구조 — 신분·계급, 정치 체제, 주요 세력·조직(목록 2개 이상, 항목마다 "세력명: 성격, 목표").
## 규칙 체계 — 이 세계의 능력 체계. 원천, 등급(단계), 제약, 대가를 각각 H3(### 원천 / ### 등급 / ### 제약 / ### 대가)로 쓴다. 등급은 단계 이름과 단계별 가능한 일을 표나 목록으로 쓴다.
## 고유명사 사전 — 헤더가 정확히 "| 용어 | 분류 | 설명 | 별칭 |"인 GFM 표. 분류는 인물·지명·조직·능력·물품·사건·기타 중 하나만 쓴다. 데이터 행 8~40개, 같은 용어는 한 번만. 별칭은 쉼표로 구분하고 없으면 빈 칸.
## 역사·연표 — 주요 과거 사건 3~8개를 "시점: 사건" 목록으로.
고유명사 사전의 용어는 모두 새로 지은 이름이어야 한다. 실재 지명·국가는 현대 배경일 때만 배경으로 쓰고 사전에는 "지명"으로 분류한다.`;

const CHARACTERS_TPL = `[필수 섹션]
## 주연 — 인물 1~4명. 인물마다 "### 이름" 아래 필드 8개: 역할, 나이, 외형, 성격, 목표, 결핍, 말투, 말투 예시. 말투 예시는 따옴표로 묶은 대사 2~3개.
## 조연 — 인물 3~10명. 인물마다 "### 이름" 아래 필드 6개: 역할, 나이, 성격, 목표, 주인공과의 관계, 말투 예시.
## 관계도 — 헤더가 정확히 "| 인물 A | 인물 B | 관계 | 변화 방향 |"인 GFM 표, 4행 이상. 인물 이름은 주연·조연 H3 이름과 글자까지 같게 쓴다.
## 성장 곡선 — 주연마다 "### 이름" 아래 필드 3개: 시작 상태, 전환점(아크 이름 또는 "n-m화" 구간), 도달 상태.
같은 이름을 주연과 조연에 함께 쓰지 않는다. ② 고유명사 사전에 "인물"로 있는 이름은 같은 표기로 쓴다. 실존 인물의 이름·경력을 쓰지 않는다.`;

const ARC_TPL = `[필수 섹션]
## 아크 분할 — 헤더가 정확히 "| 아크 | 이름 | 회차 범위 | 핵심 목표 |"인 GFM 표. 회차 범위는 "시작-끝"(예: 1-25). 범위들이 1화부터 {{totalEpisodes}}화까지 빈틈과 겹침 없이 오름차순으로 이어져야 한다.
## 주요 사건 — 아크마다 "### 아크 이름"(아크 분할 표의 이름과 같게) 아래 사건 목록 3개 이상, 사건마다 끝에 "(n화)".
## 반전 — 목록 1~5개, 항목마다 끝에 "(n화)", n ≤ {{totalEpisodes}}.
## 결말 방향 — 결말과 주요 인물의 최종 상태, 100~1,500자.
## 떡밥 목록 — 헤더가 정확히 "| ID | 떡밥 | 심는 회차 | 회수 회차 |"인 GFM 표. ID는 F-001부터 3자리 일련번호. 심는 회차 < 회수 회차 ≤ {{totalEpisodes}}. 떡밥 수는 총 회차 10화당 1개 이상 3개 이하(최소 3개).
[장르 기본 아크 구조 — 작품에 맞게 바꿔도 된다]
{{arcDefaults}}`;

const ARC_DEFAULT_LINE = '- 아크 {{i}} {{name}}: {{from}}-{{to}}화 — {{goal}}';

const STYLE_TPL = `[필수 섹션]
## 시점·시제 — "- **시점**: 값"(1인칭 주인공·1인칭 관찰자·3인칭 제한·3인칭 전지 중 하나), "- **시제**: 값"(과거·현재 중 하나).
## 문장 길이 — "- **평균 문장 길이**: 최소-최대자"(예: 20-40자), "- **문단당 문장 수**: 최소-최대문장".
## 대사 비율 — "- **대사 비율**: 최소-최대%"(0~100 정수).
## 금지 표현 — 목록 5개 이상. 프로젝트 금지 요소를 빠짐없이 먼저 쓰고, 이 작품에서 피할 말버릇·상투 표현을 더한다.
## 예시 문단 — "### 예시 1"(서술 위주), "### 예시 2"(대사 포함). 각 300~800자. 이 작품의 인물·설정으로 새로 쓴다. 기존 작품의 문장을 쓰지 않는다.
[장르 문체 기본값 — 특별한 이유가 없으면 이 값을 쓴다]
- 시점: {{pov}} / 시제: {{tense}} / 평균 문장 길이: {{sentenceLength}} / 문단당 문장 수: {{sentencesPerParagraph}} / 대사 비율: {{dialogueRatio}}`;

// 10 3.8.1 P-DOC-RV 블록 3
const REVISE_TPL = `{{currentHeader}}
{{currentContent}}

[수정 작업] 위 현재 버전을 아래 요청대로 고친 문서 전체를 출력한다. 요청과 관계없는 섹션·문장은 글자 그대로 유지한다. 필수 섹션 형식 규칙은 그대로 지킨다.
{{instruction}}`;

// 10 3.6 P-DOC-05. 분할 여부와 무관하게 H2 없이 `### n화:` 항목만 쓴다(D-139).
const OUTLINE_TPL = `[작업] {{from}}화부터 {{to}}화까지의 회차별 아웃라인 항목만 작성한다. "## " 제목은 쓰지 않는다.
[항목 형식] 회차마다 아래 5줄을 쓴다. 항목 하나는 350자 이하.
### n화: 회차 제목
- **핵심 사건**: 1~2문장
- **등장인물**: 이름, 이름(③ 인물 설정·② 사전의 표기)
- **절단 신공**: 회차 마지막 장면의 긴장 요소 1문장
- **회수할 떡밥**: 떡밥 ID를 쉼표로, 없으면 "없음"
- **심을 떡밥**: 떡밥 ID를 쉼표로, 없으면 "없음"
[규칙]
1. {{from}}~{{to}}화의 모든 번호를 빠짐없이 정확히 한 번씩, 번호 오름차순으로 쓴다.
2. 블록 B ④의 아크 범위와 주요 사건 위치 "(n화)"를 지킨다. 사건이 표기된 회차에는 그 사건을 핵심 사건으로 둔다.
3. 떡밥 ID는 ④ 떡밥 목록에 있는 ID만 쓰고, 심는 회차·회수 회차가 n화인 떡밥은 그 회차의 "심을 떡밥"·"회수할 떡밥"에 반드시 넣는다.
[이 범위의 떡밥]
{{foreshadowingRows}}`;

const OUTLINE_PREV_TPL = `[바로 앞 회차 항목 — 이어지게 쓴다. 다시 출력하지 않는다]
{{prevItems}}`;

// ⑤ 수정 요청(P-DOC-RV × 분할, D-728). 현재 버전 중 이 범위 항목만 싣고 범위 항목만 다시 받는다.
const OUTLINE_REVISE_TPL = `{{currentHeader}}
{{currentContent}}

[수정 작업] 위 현재 버전 항목을 아래 요청대로 고쳐 {{from}}~{{to}}화 항목 전체를 출력한다. 요청과 관계없는 항목·문장은 글자 그대로 유지한다. 항목 형식 규칙은 그대로 지킨다.
{{instruction}}`;

const ADDITIONAL_INSTRUCTION_TPL = '[추가 지시]\n{{instruction}}';

// 문서 작업 지시 입력. ①만 fixedTitle을 쓰고(기본 제목이면 null), ④만 totalEpisodes로 아크 기본값을 계산한다.
export const DocumentInstructionVars = z.strictObject({
  genre: z.enum(GENRE_TEMPLATES),
  totalEpisodes: z.int().min(1).max(500),
  fixedTitle: z.string().min(1).max(100).nullable(),
});
export type DocumentInstructionVars = z.infer<typeof DocumentInstructionVars>;

export type SingleCallDocumentType = keyof typeof DOCUMENT_MAX_CHARS;

// 03 FR-115 항목당 상한, 10 3.1.1 ⑤ maxChars = 회차 수 × 350 + 500
export const OUTLINE_ITEM_MAX_CHARS = 350;
// 09 7.2.3-3 연결용 앞 항목(최대 3개, 1,050자)
export const OUTLINE_PREV_ITEMS = 3;
export const OUTLINE_PREV_MAX_CHARS = 1_050;

// P-DOC-05 입력(10 3.6). foreshadowingRows는 호출부가 ④ 떡밥 표 행을 GFM 표로 만든 문자열(없으면 "없음")이다.
export const OutlineInstructionVars = z
  .strictObject({
    genre: z.enum(GENRE_TEMPLATES),
    range: z.strictObject({ from: z.int().min(1), to: z.int().min(1).max(500) }),
    foreshadowingRows: z.string().min(1),
    prevItems: z.string().min(1).max(OUTLINE_PREV_MAX_CHARS).nullable(),
  })
  .refine((vars) => vars.range.from <= vars.range.to, { path: ['range'] });
export type OutlineInstructionVars = z.infer<typeof OutlineInstructionVars>;

// 천 단위 쉼표(10 2.4와 같은 방식). 런타임 로캘에 기대지 않는다.
const formatCount = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

const range = ([from, to]: readonly [number, number], unit: string) =>
  `${String(from)}-${String(to)}${unit}`;

function renderSections(docType: SingleCallDocumentType, vars: DocumentInstructionVars): string {
  const genre = getGenreTemplate(vars.genre);
  switch (docType) {
    case 'project_brief':
      return renderTemplate(BRIEF_TPL, {
        genreLabel: genre.label,
        fixedTitleSentence:
          vars.fixedTitle === null
            ? ''
            : renderTemplate(FIXED_TITLE_TPL, { fixedTitle: vars.fixedTitle }),
      });
    case 'worldbuilding':
      return WORLDBUILDING_TPL;
    case 'characters':
      return CHARACTERS_TPL;
    case 'arc_structure':
      return renderTemplate(ARC_TPL, {
        totalEpisodes: vars.totalEpisodes,
        arcDefaults: arcDefaultsFor(genre, vars.totalEpisodes)
          .map((arc, index) =>
            renderTemplate(ARC_DEFAULT_LINE, {
              i: index + 1,
              name: arc.name,
              from: arc.from,
              to: arc.to,
              goal: arc.goal,
            }),
          )
          .join('\n'),
      });
    case 'style_guide': {
      const style = genre.styleDefaults;
      return renderTemplate(STYLE_TPL, {
        pov: style.pov,
        tense: style.tense,
        sentenceLength: range(style.sentenceLength, '자'),
        sentencesPerParagraph: range(style.sentencesPerParagraph, '문장'),
        dialogueRatio: range(style.dialogueRatio, '%'),
      });
    }
  }
}

// 작업 지시 = 공통 문서 지시(3.1.1) + 문서별 지시(3.2~3.7) + 장르 문서 지침(8장). 빈 줄 하나로 잇는다.
export function renderDocumentInstruction(
  docType: SingleCallDocumentType,
  vars: DocumentInstructionVars,
): string {
  const common = renderTemplate(COMMON_TPL, {
    docLabel: DOCUMENT_LABELS[docType],
    docType,
    maxChars: formatCount(DOCUMENT_MAX_CHARS[docType]),
  });
  return [
    common,
    renderSections(docType, vars),
    renderGenreDocumentGuidance(getGenreTemplate(vars.genre), docType),
  ].join('\n\n');
}

// P-DOC-05 작업 지시 = 공통 문서 지시(maxChars는 범위 기준) + ⑤ 지시 + 장르 문서 지침 + (있으면) 연결용 앞 항목.
export function renderOutlineInstruction(vars: OutlineInstructionVars): string {
  const { from, to } = vars.range;
  const common = renderTemplate(COMMON_TPL, {
    docLabel: DOCUMENT_LABELS.episode_outline,
    docType: 'episode_outline',
    maxChars: formatCount((to - from + 1) * OUTLINE_ITEM_MAX_CHARS + 500),
  });
  const blocks = [
    common,
    renderTemplate(OUTLINE_TPL, { from, to, foreshadowingRows: vars.foreshadowingRows }),
    renderGenreDocumentGuidance(getGenreTemplate(vars.genre), 'episode_outline'),
  ];
  if (vars.prevItems !== null) {
    blocks.push(renderTemplate(OUTLINE_PREV_TPL, { prevItems: vars.prevItems }));
  }
  return blocks.join('\n\n');
}

// 10 3.1 블록 3(generate): 추가 지시가 있을 때만
export const renderAdditionalInstruction = (instruction: string): string =>
  wrapUserInstruction(renderTemplate(ADDITIONAL_INSTRUCTION_TPL, { instruction }));

// 10 3.8.1 블록 3(revise)
export const renderReviseBlock = (input: {
  docType: DocumentType;
  currentVersionNo: number;
  currentContent: string;
  instruction: string;
}): string =>
  renderTemplate(REVISE_TPL, {
    currentHeader: header('현재 버전', `${input.docType}@v${String(input.currentVersionNo)}`),
    currentContent: input.currentContent,
    instruction: wrapUserInstruction(input.instruction),
  });

// ⑤ revise 블록 3. currentContent는 현재 버전 중 이 범위 항목(D-728)
export const renderOutlineReviseBlock = (input: {
  currentVersionNo: number;
  currentContent: string;
  range: { from: number; to: number };
  instruction: string;
}): string =>
  renderTemplate(OUTLINE_REVISE_TPL, {
    currentHeader: header('현재 버전', `episode_outline@v${String(input.currentVersionNo)}`),
    currentContent: input.currentContent,
    from: input.range.from,
    to: input.range.to,
    instruction: wrapUserInstruction(input.instruction),
  });

const documentTemplate = (
  docType: SingleCallDocumentType,
  id: string,
): PromptTemplate<DocumentInstructionVars, DocumentTextOutput> => ({
  id,
  code: `document.${docType}`,
  task: 'document_generation',
  outputKind: 'text',
  schema: DocumentTextOutput,
  varsSchema: DocumentInstructionVars,
  render: (vars) => renderDocumentInstruction(docType, vars),
});

// P-DOC-05. 분할 범위·연결 항목을 받아 입력 모양이 달라 따로 둔다.
export const OUTLINE_PROMPT: PromptTemplate<OutlineInstructionVars, DocumentTextOutput> = {
  id: 'P-DOC-05',
  code: 'document.episode_outline',
  task: 'document_generation',
  outputKind: 'text',
  schema: DocumentTextOutput,
  varsSchema: OutlineInstructionVars,
  render: renderOutlineInstruction,
};

// P-DOC-01~04·06
export const DOCUMENT_PROMPTS: readonly PromptTemplate<
  DocumentInstructionVars,
  DocumentTextOutput
>[] = [
  documentTemplate('project_brief', 'P-DOC-01'),
  documentTemplate('worldbuilding', 'P-DOC-02'),
  documentTemplate('characters', 'P-DOC-03'),
  documentTemplate('arc_structure', 'P-DOC-04'),
  documentTemplate('style_guide', 'P-DOC-06'),
];
