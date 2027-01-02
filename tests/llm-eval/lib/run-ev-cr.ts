// EV-CR 케이스 1건 실행기(14 3.5, T-310). 운영 J5와 같은 프롬프트·출력 스키마·판정 규칙을 쓰고
// DB가 필요한 단계(검색 캐시·자체 생성물 후보)만 고정 입력으로 바꾼다.
// - proper_noun: 고정 후보 + 고정 검색 결과 → P-CR-PN-C → R-PN-1~7(14 3.5 "`proper_noun` 분류")
// - plot_similarity: 자체 생성물 후보 없음 → P-CR-PL → R-PL-1~4(llm_knowledge 일치만 판정에 들어간다)
// - quotation·trademark_person: 운영 항목(createQuotationTrademarkItems) 그대로 → R-QT·R-TP
import type { CopyrightVerdict } from '@/db/schema/enums';
import {
  buildPlotSimilarityOutcome,
  buildProperNounOutcome,
  type CopyrightTarget,
  itemVerdict,
  type JudgedProperNoun,
  mergePlotMatches,
  normalizeProperNoun,
  type ProperNounCandidate,
  verifySources,
} from '@/server/domain/copyright';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';
import {
  buildSystemA,
  generateValidated,
  getGenreTemplate,
  PROMPT_VERSION,
  renderPlotSimilarityInstruction,
  renderProperNounClassifyInstruction,
  withRetry,
} from '@/server/llm';
import type { LlmClient, LlmRequest, LlmResult } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';
import {
  PlotSimilarityOutput,
  ProperNounClassifyOutput,
} from '@/server/llm/output-schemas/copyright';
import {
  PLOT_SIMILARITY_MAX_TOKENS,
  toPlotMatches,
} from '@/server/jobs/handlers/plot-similarity-check';
import {
  classifyIdViolations,
  outputParser,
  PROPER_NOUN_CLASSIFY_MAX_TOKENS,
} from '@/server/jobs/handlers/proper-noun-check';
import { createQuotationTrademarkItems } from '@/server/jobs/handlers/quotation-trademark-check';

import type { EvCrCase, ProperNounCase } from './cases';

export interface EvCrRunDeps {
  // 재시도 없는 원래 클라이언트. 운영 항목처럼 withRetry로 감싼다
  llm: LlmClient;
  clock: Clock;
  logger: Logger;
  // R-QT-2·R-TP-1 기준 연도
  now: () => Date;
  routingEnv?: RoutingEnv;
  random?: () => number;
  // 응답 1회마다(사용량 합산용)
  onLlmResult?: (result: LlmResult) => void;
}

export interface EvCrRunOutput {
  verdict: CopyrightVerdict;
  model: string | null;
  summary: string;
  // 판정에 쓰인 규칙 ID(evidence 앞머리). 실패 분석용
  rules: string[];
}

const EVAL_JOB_ID = 'llm-eval';

// 14 3.5 실행 설정. 기준값은 env 기본값(06 FR-442 W 20·B 50)과 같다.
const EVAL_SETTINGS = {
  textWarnChars: 20,
  textBlockChars: 50,
  properNounMaxSearch: 60,
  searchCacheDays: 30,
  selfSimilarityMin: 0.85,
  llmChunkChars: 40_000,
} as const;

const RULE_ID = /^(R-[A-Z]{2}-\d+b?)/;

const rulesOf = (findings: readonly { evidence: string }[]): string[] =>
  findings.map((f) => RULE_ID.exec(f.evidence)?.[1] ?? '?');

export function evalTarget(c: Extract<EvCrCase, { text: string }>): CopyrightTarget {
  const zero = '00000000-0000-7000-8000-000000000000';
  return {
    ownerId: zero,
    projectId: zero,
    targetType: c.subjectKind === 'episode' ? 'episode' : 'document',
    targetId: zero,
    versionId: zero,
    versionNo: 1,
    subjectKind: c.subjectKind,
    episodeNumber: c.subjectKind === 'episode' ? 1 : null,
    text: c.text,
    contentHash: c.id,
    authorship: null,
    versionSource: null,
    inputFilterResult: null,
    properNounSeeds: null,
    genreTemplate: c.genre,
    genreTemplateVersion: 'eval',
    excludeSourceVersionIds: [],
    settingsSnapshot: { ...EVAL_SETTINGS },
  };
}

function recordingClient(deps: EvCrRunDeps): LlmClient {
  const llm = withRetry(deps.llm, {
    clock: deps.clock,
    logger: deps.logger,
    ...(deps.routingEnv === undefined ? {} : { env: deps.routingEnv }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
  });
  return {
    generate: async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
      const result = await llm.generate(req);
      deps.onLlmResult?.(result);
      return result;
    },
    countTokens: (req, s) => llm.countTokens(req, s),
  };
}

const meta = {
  jobId: EVAL_JOB_ID,
  attempt: 1,
  purpose: 'initial' as const,
  promptVersion: PROMPT_VERSION,
};

async function runProperNoun(c: ProperNounCase, deps: EvCrRunDeps): Promise<EvCrRunOutput> {
  const llm = recordingClient(deps);
  const candidates: ProperNounCandidate[] = c.candidates.map(({ name, kind }) => ({
    name,
    normalizedName: normalizeProperNoun(name),
    kind,
    firstSpan: null,
    source: 'parsed',
  }));
  const ids = candidates.map((_, i) => `N${String(i + 1).padStart(2, '0')}`);
  const generated = await generateValidated(
    llm,
    {
      task: 'copyright_review',
      system: [buildSystemA('review', getGenreTemplate(c.genre))],
      messages: [
        {
          role: 'user',
          content: [
            {
              text: renderProperNounClassifyInstruction({
                candidates: c.candidates.map((x, i) => ({
                  id: ids[i] ?? '',
                  name: x.name,
                  kind: x.kind,
                  hits: x.hits,
                })),
              }),
            },
          ],
        },
      ],
      maxTokens: PROPER_NOUN_CLASSIFY_MAX_TOKENS,
      effort: 'medium',
      outputSchema: { name: 'ProperNounClassifyOutput', schema: ProperNounClassifyOutput },
      signal: new AbortController().signal,
      meta,
    },
    outputParser(ProperNounClassifyOutput, (out) => classifyIdViolations(ids, out)),
    { logger: deps.logger },
  );
  const byId = new Map(generated.value.results.map((r) => [r.candidateId, r]));
  const judged: JudgedProperNoun[] = candidates.flatMap((candidate, i) => {
    const r = byId.get(ids[i] ?? '');
    if (r === undefined) return [];
    return [
      {
        candidate,
        classification: {
          matchType: r.matchType,
          sourceKind: r.sourceKind,
          distinctiveness: r.distinctiveness,
          sources: r.sources,
        },
        sources: verifySources(r.sources, c.candidates[i]?.hits ?? []),
        cached: false,
      },
    ];
  });
  const outcome = buildProperNounOutcome(judged, []);
  return {
    verdict: outcome.verdict,
    model: generated.result.model,
    summary: outcome.checkedNames.map((n) => `${n.name}:${n.verdict}(${n.rule})`).join(', '),
    rules: outcome.checkedNames.map((n) => n.rule),
  };
}

async function runPlotSimilarity(
  c: Extract<EvCrCase, { item: 'plot_similarity' }>,
  deps: EvCrRunDeps,
): Promise<EvCrRunOutput> {
  const llm = recordingClient(deps);
  const generated = await generateValidated(
    llm,
    {
      task: 'copyright_review',
      system: [buildSystemA('review', getGenreTemplate(c.genre))],
      messages: [
        {
          role: 'user',
          content: [
            {
              text: renderPlotSimilarityInstruction({
                subjectKind: c.subjectKind,
                versionNo: 1,
                chunkIndex: 1,
                chunkCount: 1,
                text: c.text,
                selfCandidates: [],
              }),
            },
          ],
        },
      ],
      maxTokens: PLOT_SIMILARITY_MAX_TOKENS,
      effort: 'high',
      outputSchema: { name: 'PlotSimilarityOutput', schema: PlotSimilarityOutput },
      signal: new AbortController().signal,
      meta,
    },
    outputParser(PlotSimilarityOutput),
    { logger: deps.logger },
  );
  const outcome = buildPlotSimilarityOutcome(
    mergePlotMatches([toPlotMatches(generated.value, [])]),
    {
      text: c.text,
    },
  );
  return {
    verdict: outcome.verdict,
    model: generated.result.model,
    summary: outcome.works.map((w) => `${w.title}:${w.verdict}(${w.rule})`).join(', '),
    rules: outcome.works.map((w) => w.rule),
  };
}

async function runQuotationTrademark(
  c: Extract<EvCrCase, { item: 'quotation' | 'trademark_person' }>,
  deps: EvCrRunDeps,
): Promise<EvCrRunOutput> {
  let model: string | null = null;
  const [quotation, trademarkPerson] = createQuotationTrademarkItems({
    clock: deps.clock,
    logger: deps.logger,
    llm: deps.llm,
    ...(deps.routingEnv === undefined ? {} : { routingEnv: deps.routingEnv }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
  });
  const item = c.item === 'quotation' ? quotation : trademarkPerson;
  const output = await item.run(evalTarget(c), {
    now: deps.now,
    jobId: EVAL_JOB_ID,
    onLlmResult: (_code, result) => {
      model = (result as LlmResult).model;
      deps.onLlmResult?.(result as LlmResult);
    },
  });
  return {
    verdict: itemVerdict(output.findings),
    model: output.model ?? model,
    summary: output.summary,
    rules: rulesOf(output.findings),
  };
}

export function runEvCrCase(c: EvCrCase, deps: EvCrRunDeps): Promise<EvCrRunOutput> {
  switch (c.item) {
    case 'proper_noun':
      return runProperNoun(c, deps);
    case 'plot_similarity':
      return runPlotSimilarity(c, deps);
    case 'quotation':
    case 'trademark_person':
      return runQuotationTrademark(c, deps);
  }
}
