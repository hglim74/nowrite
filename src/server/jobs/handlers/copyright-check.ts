import 'server-only';

// J5 `copyright_check` 핸들러(09 1.6, 06 FR-402·FR-460·FR-470). preparing(CopyrightTarget 조립) → checking(항목 실행)
// → aggregating(보고서 조립) → saving(보고서 INSERT + TD-08/TD-09). 항목 하나라도 실패하면 보고서 없이
// CHECK_INCOMPLETE로 끝나고 TD-10으로 check_entry에 돌아간다(GWT-402-*). 회차 대상(TE-11~13 합류)은 T-403이 붙인다.
import { uuidv7 } from 'uuidv7';

import { type Db, getDb } from '@/db/client';
import type { CopyrightEngine, CorpusSnapshot } from '@/db/schema/json-types';
import { DISCLAIMER_VERSION } from '@/lib/copyright/disclaimer';
import { charCount } from '@/lib/text';
import type { CopyrightItemCode } from '@/db/schema/enums';
import type { EmbeddingProvider } from '@/server/adapters/embedding';
import {
  createPlagiarismChecker,
  NonePlagiarismChecker,
  type PlagiarismChecker,
} from '@/server/adapters/plagiarism';
import {
  createWebSearchProvider,
  WEB_SEARCH_TOOL_VERSION,
  type WebSearchProvider,
} from '@/server/adapters/web-search';
import { env } from '@/server/config/env';
import {
  buildReport,
  type CopyrightCheckItem,
  type CopyrightItemRegistry,
  createCopyrightItemRegistry,
  createInputFilterItem,
  createTextSimilarityItem,
  getLexiconIndex,
  type ItemOutcome,
  NORMALIZER_VERSION,
  type ReportDraft,
  runCopyrightItems,
  type TextSimilarityExtra,
} from '@/server/domain/copyright';
import {
  buildDocumentCheckTarget,
  COPYRIGHT_SPLIT_CHARS,
  onDocumentCheckFailed,
  saveDocumentCheckResult,
} from '@/server/domain/document';
import { createProjectEventPublisher } from '@/server/events/publisher';
import { type Logger, logger } from '@/server/infra/logger';
import { APP_VERSION } from '@/server/infra/version';
import { type Clock, systemClock } from '@/server/lib/clock';
import { createLlmClient, PROMPT_VERSION, UsageAccumulator } from '@/server/llm';
import type { LlmClient, LlmResult } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';

import { DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC } from '../queue-config';
import type { JobHandler } from '../registry';
import type { PublishJobEvent, RecoveredRef } from '../service';
import { createPlotSimilarityItem } from './plot-similarity-check';
import { createProperNounItem } from './proper-noun-check';
import { createQuotationTrademarkItems } from './quotation-trademark-check';
import { runJob } from './run-job';

// 09 5.3 문서 J5 마감. 분할 수는 글자 수 / 분할 단위로 어림한다(H2 경계 분할 묶음 수와 다를 수 있다, D-722·D-741): min(1,800, 600 + 120 × (분할 묶음 수 − 1))초
export const documentCheckTimeoutSec = (chars: number, splitChars = COPYRIGHT_SPLIT_CHARS) =>
  Math.min(
    DOCUMENT_COPYRIGHT_MAX_TIMEOUT_SEC,
    600 + 120 * (Math.max(1, Math.ceil(chars / splitChars)) - 1),
  );

// 보고서 engine 중 항목 실행과 무관한 값(06 FR-470). 항목 모델·프롬프트 버전은 실행 결과로 채운다.
export type EngineBase = Omit<CopyrightEngine, 'models' | 'promptVersions'>;

export interface CopyrightCheckHandlerDeps {
  db: Db;
  clock: Clock;
  publish: PublishJobEvent;
  registry: CopyrightItemRegistry;
  engineBase: EngineBase;
  // 외부 표절 검사(06 FR-492). 없으면 `none` 구현이다
  plagiarism?: PlagiarismChecker;
  cancelPollMs?: number;
}

// 텍스트 유사도 항목이 비적용·임시 항목이면 빈 코퍼스다(D-722).
const EMPTY_CORPUS: CorpusSnapshot = {
  documents: 0,
  episodes: 0,
  shingleRows: 0,
  indexedUntil: null,
};

// 텍스트 유사도 항목 extra(06 FR-441 corpus, 09 1.6 corpusPendingSourceIds). 없으면 빈 값이다.
function textSimilarityExtraOf(
  outcomes: readonly ItemOutcome[],
): Pick<TextSimilarityExtra, 'corpus' | 'corpusPendingSourceIds'> {
  const outcome = outcomes.find((o) => o.itemCode === 'text_similarity');
  const extra =
    outcome?.applicable === true && outcome.status === 'completed'
      ? (outcome.output.extra as Partial<TextSimilarityExtra> | undefined)
      : undefined;
  return {
    corpus: extra?.corpus ?? EMPTY_CORPUS,
    corpusPendingSourceIds: extra?.corpusPendingSourceIds ?? [],
  };
}

// 공동 심사 항목(10 5.2.5 P-CR-QT). 호출은 앞 항목으로만 세고 뒤 항목은 그 호출 수를 함께 쓴다(D-742).
const SHARED_CALLS: Partial<Record<CopyrightItemCode, CopyrightItemCode>> = {
  trademark_person: 'quotation',
};

const engineOf = (
  base: EngineBase,
  genreTemplateVersion: string,
  outcomes: readonly ItemOutcome[],
  llmCalls: ReadonlyMap<CopyrightItemCode, number>,
): CopyrightEngine => {
  const callsOf = (code: CopyrightItemCode) => {
    const shared = SHARED_CALLS[code];
    return llmCalls.get(code) ?? (shared === undefined ? undefined : llmCalls.get(shared));
  };
  const models = outcomes.flatMap((outcome) =>
    outcome.applicable && outcome.status === 'completed' && outcome.output.model !== null
      ? [
          {
            itemCode: outcome.itemCode,
            model: outcome.output.model,
            calls: callsOf(outcome.itemCode) ?? 1,
            inputTokens: 0,
            outputTokens: 0,
          },
        ]
      : [],
  );
  const codes = new Set([...llmCalls.keys(), ...models.map((m) => m.itemCode)]);
  return {
    ...base,
    models,
    promptVersions: {
      genreTemplate: genreTemplateVersion,
      ...Object.fromEntries([...codes].map((code) => [code, PROMPT_VERSION])),
    },
  };
};

interface CheckOutput {
  documentId: string;
  versionId: string;
  draft: ReportDraft;
  corpusPendingSourceIds: string[];
}

export function createCopyrightCheckHandler(deps: CopyrightCheckHandlerDeps): JobHandler {
  const { db, clock, publish, registry, engineBase, cancelPollMs } = deps;
  const plagiarism = deps.plagiarism ?? new NonePlagiarismChecker();
  return (ctx) => {
    // 항목의 LLM·웹 검색 호출 사용량(09 11.2, 09 12.2)과 항목별 호출 수(06 FR-470 engine.models)
    const usage = new UsageAccumulator({ logger: ctx.logger });
    const llmCalls = new Map<CopyrightItemCode, number>();
    const onLlmResult = (itemCode: CopyrightItemCode, result: unknown) => {
      const r = result as LlmResult;
      usage.record('copyright_review', r, { promptVersion: PROMPT_VERSION });
      llmCalls.set(itemCode, (llmCalls.get(itemCode) ?? 0) + 1);
    };
    return runJob<'copyright_check', CheckOutput>(
      ctx,
      {
        type: 'copyright_check',
        timeoutSec: () => documentCheckTimeoutSec(0),
        execute: async ({ row, payload, signal, now, checkpoint, reportProgress, setDeadline }) => {
          if (payload.target.targetType !== 'document') {
            throw new Error('[J5] 회차 대상 검사는 아직 지원하지 않음(T-403)');
          }
          await reportProgress({ stage: 'preparing', percent: 0 });
          const target = await buildDocumentCheckTarget(db, row.ownerId, row.projectId, payload);
          if (target === null) throw new Error(`[J5] 검사 대상 버전 없음: ${row.id}`);
          setDeadline(
            documentCheckTimeoutSec(charCount(target.text), payload.settingsSnapshot.splitChars),
          );
          await checkpoint();

          const checkStartedAt = now();
          await reportProgress({ stage: 'checking', percent: 0 });
          // 외부 표절 검사는 항목 실행(text_similarity 단계)과 함께 부르고 결과는 보고서 필드로만 남긴다(06 FR-492).
          // 실패하면 다른 항목과 같이 검사 전체가 실패한다(D-86)
          const [outcomes, externalPlagiarism] = await Promise.all([
            runCopyrightItems(target, {
              registry,
              signal,
              now,
              jobId: row.id,
              onLlmResult,
              onItemStart: ({ item, done, total }) =>
                reportProgress({
                  stage: 'checking',
                  percent: total === 0 ? 100 : Math.floor((100 * done) / total),
                  done,
                  total,
                  item,
                }),
            }),
            plagiarism.check(target.text, { signal }),
          ]);
          await checkpoint();

          await reportProgress({ stage: 'aggregating', percent: null });
          const { corpus, corpusPendingSourceIds } = textSimilarityExtraOf(outcomes);
          const draft = buildReport({
            id: uuidv7(),
            target,
            items: outcomes,
            newFindingId: uuidv7,
            checkStartedAt,
            checkCompletedAt: now(),
            engine: engineOf(engineBase, target.genreTemplateVersion, outcomes, llmCalls),
            corpusSnapshot: corpus,
            externalPlagiarism,
            jobId: row.id,
            disclaimerVersion: DISCLAIMER_VERSION,
          });
          await reportProgress({ stage: 'saving', percent: null });
          return {
            documentId: target.targetId,
            versionId: target.versionId,
            draft,
            corpusPendingSourceIds,
          };
        },
        save: async (tx, row, out, now) => {
          const saved = await saveDocumentCheckResult(tx, {
            ownerId: row.ownerId,
            documentId: out.documentId,
            versionId: out.versionId,
            draft: out.draft,
            now,
          });
          if (saved.kind === 'target_changed') return saved;
          const reportId = saved.stored.report.id;
          return {
            kind: 'saved',
            result: {
              reportId,
              verdict: saved.verdict,
              notes: [],
              promptVersion: PROMPT_VERSION,
              ...(out.corpusPendingSourceIds.length > 0
                ? { corpusPendingSourceIds: out.corpusPendingSourceIds }
                : {}),
            },
            published: { reportId, verdict: saved.verdict },
            entity: saved.entity,
          };
        },
        recover: async (tx, row, canceled, now): Promise<RecoveredRef | null> => {
          if (row.targetType !== 'document') return null;
          return onDocumentCheckFailed(tx, {
            ownerId: row.ownerId,
            documentId: row.targetId,
            canceled,
            now,
          });
        },
        usage: () => (llmCalls.size === 0 ? null : usage.toJobUsage()),
      },
      { db, clock, publish, cancelPollMs },
    );
  };
}

// 운영 기본값. 항목 6종(T-301·T-303~T-306)이 모두 운영 구현이다(D-187, T-307에서 임시 항목 삭제).
export const defaultEngineBase = (): EngineBase => ({
  appVersion: APP_VERSION,
  webSearch: { provider: env.WEB_SEARCH_PROVIDER, toolVersion: WEB_SEARCH_TOOL_VERSION },
  embedding: { provider: env.EMBEDDING_PROVIDER, model: env.EMBEDDING_MODEL },
  lexiconVersion: getLexiconIndex().version,
  normalizerVersion: NORMALIZER_VERSION,
});

export interface DefaultCopyrightItemDeps {
  db: Db;
  clock: Clock;
  llm: LlmClient;
  embedding: EmbeddingProvider;
  logger?: Logger;
  // 웹 검색 어댑터. 없으면 WEB_SEARCH_PROVIDER 값으로 만든다(테스트는 fake를 넣는다)
  webSearch?: (searchLlm: LlmClient) => WebSearchProvider;
  routingEnv?: RoutingEnv;
  random?: () => number;
}

// 운영 항목 6종(COPYRIGHT_ITEM_CODES 순서가 아니어도 레지스트리가 정렬한다). 어댑터만 바꿔 테스트에도 쓴다.
export const createDefaultCopyrightItems = ({
  db,
  clock,
  llm,
  embedding,
  logger: log = logger,
  webSearch = (searchLlm) => createWebSearchProvider({ env, llm: searchLlm, clock }),
  routingEnv = env,
  random,
}: DefaultCopyrightItemDeps): CopyrightCheckItem[] => {
  const common = {
    clock,
    logger: log,
    llm,
    routingEnv,
    ...(random === undefined ? {} : { random }),
  };
  return [
    createInputFilterItem(),
    createProperNounItem({
      ...common,
      db,
      maxResults: env.WEB_SEARCH_MAX_RESULTS,
      webSearch,
    }),
    createPlotSimilarityItem({ ...common, db, embedding }),
    createTextSimilarityItem({ db, clock, logger: log }),
    ...createQuotationTrademarkItems(common),
  ];
};

export const createDefaultCopyrightCheckHandler = (embedding: EmbeddingProvider): JobHandler =>
  createCopyrightCheckHandler({
    db: getDb(),
    clock: systemClock,
    publish: createProjectEventPublisher(),
    registry: createCopyrightItemRegistry(
      createDefaultCopyrightItems({
        db: getDb(),
        clock: systemClock,
        llm: createLlmClient({ env }),
        embedding,
      }),
    ),
    engineBase: defaultEngineBase(),
    plagiarism: createPlagiarismChecker({ env }),
  });
