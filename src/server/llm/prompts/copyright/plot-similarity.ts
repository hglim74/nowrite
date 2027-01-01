import 'server-only';

// 설정·플롯 유사도 프롬프트 P-CR-PL(10 5.2.4, 06 FR-430). system은 블록 A_review(장르 관용 요소 목록 포함).
// 자체 생성물 후보는 `S1`~`S5` 머리표와 청크 원문만 넣고 프로젝트·버전 ID는 넣지 않는다(10 5.2.4).
import { z } from 'zod';

import { PlotSimilarityOutput } from '../../output-schemas/copyright';
import { header, renderTemplate, sanitizeUserText } from '../render';
import type { PromptTemplate } from '../types';

export const PlotSimilarityPromptVars = z.strictObject({
  subjectKind: z.string().min(1),
  versionNo: z.int().min(1),
  chunkIndex: z.int().min(1),
  chunkCount: z.int().min(1),
  text: z.string(),
  // S1~S5 순서. 청크 600자 이하는 호출자가 맞춘다(09 7.5)
  selfCandidates: z.array(z.strictObject({ content: z.string() })).max(5),
});
export type PlotSimilarityPromptVars = z.infer<typeof PlotSimilarityPromptVars>;

const PLOT_TPL = `[작업] 검사 대상 텍스트를 네가 아는 기존 작품, 그리고 아래 자체 생성물 후보(S1…)와 비교해 일치하는 요소를 모두 나열한다.
[범주 category]
- world_rule: 세계 규칙·능력 체계의 고유한 조합(예: "탑 100층을 오르면 소원 1개, 층마다 시험관이 이름을 부여"). "던전과 헌터 등급" 같은 장르 관용은 해당하지 않는다.
- cast_setup: 주요 인물의 배경·관계·역할 조합. "회귀한 주인공" 단독은 해당하지 않는다.
- plot_sequence: 주요 사건 3개 이상이 같은 순서로 이어짐.
- unique_device: 특정 작품을 떠올리게 하는 고유 장치·반전.
[규칙]
1. 요소마다 targetQuote에 대상 텍스트 일부를 그대로 복사한다.
2. 기존 작품과의 일치는 sourceType = llm_knowledge, sourceWork에 작품명과 아는 범위의 작가·플랫폼·연도(모르면 null). 작품을 특정할 수 없으면 sourceWork = null.
3. 자체 생성물 후보와의 일치는 sourceType = self_corpus, selfCandidateId에 S번호, sourceWork = null.
4. isConventional은 장르 관용 요소 목록에 있거나 세 편 이상 작품에서 흔하면 true.
5. 같은 작품과의 일치 요소는 범주가 같아도 서로 다른 요소면 따로 낸다.
{{selfCandidates}}
{{targetHeader}}
{{text}}`;

const renderSelfCandidates = (candidates: PlotSimilarityPromptVars['selfCandidates']): string =>
  candidates.length === 0
    ? '### [자체 생성물 후보]\n없음'
    : candidates
        .map((c, i) => `### [자체 생성물 후보 S${String(i + 1)}]\n${sanitizeUserText(c.content)}`)
        .join('\n');

export const renderPlotSimilarityInstruction = (vars: PlotSimilarityPromptVars): string =>
  renderTemplate(PLOT_TPL, {
    selfCandidates: renderSelfCandidates(vars.selfCandidates),
    targetHeader: header(
      '검사 대상',
      `${vars.subjectKind}@v${String(vars.versionNo)} · 묶음 ${String(vars.chunkIndex)}/${String(vars.chunkCount)}`,
    ),
    text: sanitizeUserText(vars.text),
  });

export const PLOT_SIMILARITY_PROMPT: PromptTemplate<
  PlotSimilarityPromptVars,
  PlotSimilarityOutput
> = {
  id: 'P-CR-PL',
  code: 'copyright.plot_similarity',
  task: 'copyright_review',
  outputKind: 'json',
  schema: PlotSimilarityOutput,
  varsSchema: PlotSimilarityPromptVars,
  render: renderPlotSimilarityInstruction,
};
