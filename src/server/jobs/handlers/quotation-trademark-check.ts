import 'server-only';

// J5 `quotation`·`trademark_person` 검사 항목(06 FR-450·451, 09 1.6, 10 5.2.5·5.2.6). 묶음마다 P-CR-QT 1호출로
// 인용과 상표·실존 인물을 함께 찾고, 묶음 결과를 합친 뒤 R-QT-1~6·R-TP-1~8을 코드로 판정한다.
// 항목 인터페이스는 항목별이라 두 항목이 같은 대상의 공동 심사 결과 하나를 나눠 쓴다(D-742).
// LLM을 쓰므로 도메인(01 3.3 domain-no-llm)이 아니라 작업 계층에 둔다.
import {
  buildEntityOutcome,
  buildQuotationOutcome,
  type BuildQuoteOutcomeOptions,
  type CopyrightCheckItem,
  type CopyrightTarget,
  type Entity,
  entitySummary,
  h2SectionAt,
  type ItemRunContext,
  type ItemRunOutput,
  kstYearOf,
  mergeEntities,
  mergeQuotations,
  type Quotation,
  quotationSummary,
  splitForLlm,
} from '@/server/domain/copyright';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';
import {
  buildSystemA,
  generateValidated,
  getGenreTemplate,
  PROMPT_VERSION,
  renderQuotationTrademarkInstruction,
  withRetry,
} from '@/server/llm';
import type { LlmClient, LlmRequest, LlmResult } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';
import { QuotationTrademarkOutput } from '@/server/llm/output-schemas/copyright';

import { outputParser } from './proper-noun-check';

// 10 1.2 / 09 8.2: P-CR-QT 16,000·high
export const QUOTATION_TRADEMARK_MAX_TOKENS = 16_000;

export interface QuotationTrademarkItemDeps {
  clock: Clock;
  logger: Logger;
  // 재시도 없는 원래 클라이언트. 호출마다 withRetry로 감싼다
  llm: LlmClient;
  routingEnv?: RoutingEnv;
  random?: () => number;
}

// 공동 심사 결과(묶음 합치기까지). 판정은 항목마다 따로 한다.
export interface QuotationTrademarkReview {
  quotations: Quotation[];
  entities: Entity[];
  // 마지막 응답 모델 ID. 대상 텍스트가 비어 호출하지 않았으면 null
  model: string | null;
}

// P-CR-QT 출력 → 판정 입력(10 5.2.5 필드 이름 그대로)
export const toQuotations = (output: QuotationTrademarkOutput): Quotation[] =>
  output.quotations.map((q) => ({ ...q }));

export const toEntities = (output: QuotationTrademarkOutput): Entity[] =>
  output.entities.map((e) => ({ ...e }));

export function createQuotationTrademarkItems(
  deps: QuotationTrademarkItemDeps,
): [CopyrightCheckItem, CopyrightCheckItem] {
  const { clock, logger } = deps;
  const retryDeps = {
    clock,
    logger,
    ...(deps.routingEnv === undefined ? {} : { env: deps.routingEnv }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
  };

  const review = async (
    target: CopyrightTarget,
    ctx: ItemRunContext,
  ): Promise<QuotationTrademarkReview> => {
    if (target.text.trim() === '') return { quotations: [], entities: [], model: null };
    const signal = ctx.signal ?? new AbortController().signal;
    const jobId = ctx.jobId ?? 'unscoped';
    const llm = withRetry(deps.llm, retryDeps);
    // 공동 호출 1회는 quotation 항목으로 한 번만 센다(사용량 중복 방지, D-742).
    const recording: LlmClient = {
      generate: async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
        const result = await llm.generate(req);
        ctx.onLlmResult?.('quotation', result);
        return result;
      },
      countTokens: (req, s) => llm.countTokens(req, s),
    };
    const system = [buildSystemA('review', getGenreTemplate(target.genreTemplate))];
    const chunks = splitForLlm(target.text, target.settingsSnapshot.llmChunkChars);
    const quotations: Quotation[][] = [];
    const entities: Entity[][] = [];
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
                  text: renderQuotationTrademarkInstruction({
                    subjectKind: target.subjectKind,
                    versionNo: target.versionNo,
                    chunkIndex: index + 1,
                    chunkCount: chunks.length,
                    text,
                  }),
                },
              ],
            },
          ],
          maxTokens: QUOTATION_TRADEMARK_MAX_TOKENS,
          effort: 'high',
          outputSchema: { name: 'QuotationTrademarkOutput', schema: QuotationTrademarkOutput },
          signal,
          meta: { jobId, attempt: 1, purpose: 'initial', promptVersion: PROMPT_VERSION },
        },
        outputParser(QuotationTrademarkOutput),
        { logger },
      );
      model = generated.result.model;
      quotations.push(toQuotations(generated.value));
      entities.push(toEntities(generated.value));
    }
    return {
      quotations: mergeQuotations(target.text, quotations),
      entities: mergeEntities(target.text, entities),
      model,
    };
  };

  // 같은 대상(항목 실행기가 두 항목에 같은 객체를 넘긴다)은 공동 심사를 한 번만 한다.
  const reviews = new WeakMap<CopyrightTarget, Promise<QuotationTrademarkReview>>();
  const reviewOnce = (target: CopyrightTarget, ctx: ItemRunContext) => {
    let pending = reviews.get(target);
    if (pending === undefined) {
      pending = review(target, ctx);
      reviews.set(target, pending);
      // 실패한 심사는 다시 부를 수 있게 지운다. 오류는 호출한 항목이 받는다.
      pending.catch(() => reviews.delete(target));
    }
    return pending;
  };

  const optionsOf = (target: CopyrightTarget, ctx: ItemRunContext): BuildQuoteOutcomeOptions => ({
    text: target.text,
    checkYear: kstYearOf(ctx.now()),
    ...(target.targetType === 'document' ? { sectionAt: h2SectionAt } : {}),
  });

  const quotation: CopyrightCheckItem = {
    itemCode: 'quotation',
    async run(target, ctx): Promise<ItemRunOutput> {
      const result = await reviewOnce(target, ctx);
      const outcome = buildQuotationOutcome(
        result.quotations,
        {
          warnChars: target.settingsSnapshot.textWarnChars,
          blockChars: target.settingsSnapshot.textBlockChars,
        },
        optionsOf(target, ctx),
      );
      return {
        findings: outcome.findings,
        summary: quotationSummary(outcome),
        model: result.model,
      };
    },
  };

  const trademarkPerson: CopyrightCheckItem = {
    itemCode: 'trademark_person',
    async run(target, ctx): Promise<ItemRunOutput> {
      const result = await reviewOnce(target, ctx);
      const outcome = buildEntityOutcome(result.entities, optionsOf(target, ctx));
      return {
        findings: outcome.findings,
        summary: entitySummary(outcome),
        model: result.model,
      };
    },
  };

  return [quotation, trademarkPerson];
}
