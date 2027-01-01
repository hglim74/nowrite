import 'server-only';

// J5 `plot_similarity` 검사 항목(06 FR-430, 09 1.6·7.5, 10 5.2.4·5.2.6). 대상 텍스트 600자 청크를 질의로
// 임베딩 → pgvector 자체 생성물 후보(다른 프로젝트, 유사도 ≥ selfSimilarityMin, 상위 5개) → 묶음마다 P-CR-PL 심사
// → 묶음 결과 합치기 → R-PL-1~4 판정. 임베딩·LLM을 쓰므로 도메인(01 3.3 domain-no-llm)이 아니라 작업 계층에 둔다.
// ⑥ 비적용(LLM 호출 0회)은 항목 실행기가 정한다(06 FR-401, AC-430-5).
import type { DbOrTx } from '@/db/client';
import {
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_BATCH_TIMEOUT_MS,
  EMBEDDING_MAX_RETRIES,
  type EmbeddingProvider,
} from '@/server/adapters/embedding';
import {
  buildPlotSimilarityOutcome,
  type CopyrightCheckItem,
  findSelfCorpusCandidates,
  h2SectionAt,
  type ItemRunOutput,
  mergePlotMatches,
  type PlotMatch,
  plotSimilaritySummary,
  type SelfCorpusCandidate,
  selfCorpusLabel,
  splitForLlm,
} from '@/server/domain/copyright';
import { RetryableExternalError } from '@/server/errors';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';
import { splitTextChunks } from '@/lib/text-chunks';
import {
  buildSystemA,
  generateValidated,
  getGenreTemplate,
  PROMPT_VERSION,
  renderPlotSimilarityInstruction,
  withRetry,
} from '@/server/llm';
import type { LlmClient, LlmRequest, LlmResult } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';
import { PlotSimilarityOutput } from '@/server/llm/output-schemas/copyright';
import { retryTransient } from '@/server/llm/retry';

import { outputParser } from './proper-noun-check';

// 10 1.2 / 09 8.2: P-CR-PL 16,000·high
export const PLOT_SIMILARITY_MAX_TOKENS = 16_000;

export interface PlotSimilarityItemDeps {
  db: DbOrTx;
  clock: Clock;
  logger: Logger;
  // 재시도 없는 원래 클라이언트. 호출마다 withRetry로 감싼다
  llm: LlmClient;
  // 워커 시작 때 차원(384)을 검사한 임베딩 어댑터(09 12.3)
  embedding: EmbeddingProvider;
  routingEnv?: RoutingEnv;
  random?: () => number;
}

// 출력 일치 요소 → 판정 입력. self_corpus인데 S번호가 없거나 입력 후보에 없으면 근거 불명이라 버린다(10 5.2.4).
export function toPlotMatches(
  output: PlotSimilarityOutput,
  candidates: readonly SelfCorpusCandidate[],
): PlotMatch[] {
  return output.matches.flatMap((m): PlotMatch[] => {
    const base = {
      category: m.category,
      isConventional: m.isConventional,
      targetQuote: m.targetQuote,
      sourceElement: m.sourceElement,
      reason: m.reason,
    };
    if (m.sourceType === 'llm_knowledge') {
      return [{ ...base, sourceType: 'llm_knowledge', sourceWork: m.sourceWork, sourceRef: null }];
    }
    const candidate =
      m.selfCandidateId === null ? undefined : candidates[Number(m.selfCandidateId.slice(1)) - 1];
    if (candidate === undefined) return [];
    return [
      {
        ...base,
        sourceType: 'self_corpus',
        sourceWork: null,
        sourceRef: {
          projectId: candidate.projectId,
          versionId: candidate.versionId,
          chunkStart: candidate.chunkStart,
          chunkEnd: candidate.chunkEnd,
          label: selfCorpusLabel(candidate),
        },
      },
    ];
  });
}

export function createPlotSimilarityItem(deps: PlotSimilarityItemDeps): CopyrightCheckItem {
  const { db, clock, logger, embedding } = deps;
  const retryDeps = {
    clock,
    logger,
    ...(deps.routingEnv === undefined ? {} : { env: deps.routingEnv }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
  };

  // 질의 임베딩 배치 1개(배치당 30초, 일시 오류 2회 재시도, 09 5.1·5.3)
  const embedQueries = async (texts: string[], signal: AbortSignal, jobId: string) => {
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(start, start + EMBEDDING_BATCH_SIZE);
      const out = await retryTransient(
        async () => {
          const timeout = AbortSignal.timeout(EMBEDDING_BATCH_TIMEOUT_MS);
          try {
            return await embedding.embed(batch, 'query', AbortSignal.any([signal, timeout]));
          } catch (error) {
            if (timeout.aborted && !signal.aborted) {
              throw new RetryableExternalError('timeout', { original: error });
            }
            throw error;
          }
        },
        {
          clock,
          logger,
          signal,
          maxRetries: EMBEDDING_MAX_RETRIES,
          event: 'embedding.retry',
          logContext: { jobId, provider: embedding.name, model: embedding.model },
          ...(deps.random === undefined ? {} : { random: deps.random }),
        },
      );
      vectors.push(...out);
    }
    return vectors;
  };

  return {
    itemCode: 'plot_similarity',
    async run(target, ctx): Promise<ItemRunOutput> {
      const signal = ctx.signal ?? new AbortController().signal;
      const jobId = ctx.jobId ?? 'unscoped';
      if (target.text.trim() === '') {
        const empty = buildPlotSimilarityOutcome([], { text: target.text });
        return {
          findings: [],
          summary: plotSimilaritySummary(empty),
          model: null,
          extra: { works: [], selfCandidates: 0 },
        };
      }

      // 1. 자체 생성물 후보(06 FR-430 방법 1)
      const queries = splitTextChunks(target.text).map((c) => c.content);
      const candidates = await findSelfCorpusCandidates(db, {
        ownerId: target.ownerId,
        projectId: target.projectId,
        queries: await embedQueries(queries, signal, jobId),
        minSimilarity: target.settingsSnapshot.selfSimilarityMin,
      });

      // 2. LLM 심사(묶음마다 같은 후보 S1~S5)
      const llm = withRetry(deps.llm, retryDeps);
      const recording: LlmClient = {
        generate: async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
          const result = await llm.generate(req);
          ctx.onLlmResult?.('plot_similarity', result);
          return result;
        },
        countTokens: (req, s) => llm.countTokens(req, s),
      };
      const system = [buildSystemA('review', getGenreTemplate(target.genreTemplate))];
      const chunks = splitForLlm(target.text, target.settingsSnapshot.llmChunkChars);
      const perChunk: PlotMatch[][] = [];
      let model: string | null = null;
      for (const [index, text] of chunks.entries()) {
        const generated = await generateValidated(
          recording,
          {
            task: 'copyright_review',
            system,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    text: renderPlotSimilarityInstruction({
                      subjectKind: target.subjectKind,
                      versionNo: target.versionNo,
                      chunkIndex: index + 1,
                      chunkCount: chunks.length,
                      text,
                      selfCandidates: candidates.map((c) => ({ content: c.content })),
                    }),
                  },
                ],
              },
            ],
            maxTokens: PLOT_SIMILARITY_MAX_TOKENS,
            effort: 'high',
            outputSchema: { name: 'PlotSimilarityOutput', schema: PlotSimilarityOutput },
            signal,
            meta: { jobId, attempt: 1, purpose: 'initial', promptVersion: PROMPT_VERSION },
          },
          outputParser(PlotSimilarityOutput),
          { logger },
        );
        model = generated.result.model;
        perChunk.push(toPlotMatches(generated.value, candidates));
      }

      // 3. 판정(R-PL-1~4)
      const outcome = buildPlotSimilarityOutcome(mergePlotMatches(perChunk), {
        text: target.text,
        ...(target.targetType === 'document' ? { sectionAt: h2SectionAt } : {}),
      });
      return {
        findings: outcome.findings,
        summary: plotSimilaritySummary(outcome),
        model,
        extra: { works: outcome.works, selfCandidates: candidates.length },
      };
    },
  };
}
