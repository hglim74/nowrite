import 'server-only';

// J5 `proper_noun` 검사 항목(06 FR-420·421, 09 1.6·12.2, 10 5.2.1~5.2.3). 후보 추출(①②③ 시드 또는 P-CR-PN-X)
// → 검색 계획(캐시 30일·신규 60개 상한, D-86) → 웹 검색(동시 4개, 재시도 2회·60초) → P-CR-PN-C 분류(20개 묶음)
// → R-PN-1~7 판정. LLM·웹 검색을 쓰므로 도메인(01 3.3 domain-no-llm)이 아니라 작업 계층에 둔다.
// 웹 검색 최종 실패는 reason search_failed·timeout으로 올라가 CHECK_INCOMPLETE(보고서 없음)가 된다(R-EX-CR-1).
import type { z } from 'zod';

import type { DbOrTx } from '@/db/client';
import type { WebSearchHit } from '@/db/schema/json-types';
import { err, ok } from '@/lib/result';
import { searchWithRetry, type WebSearchProvider } from '@/server/adapters/web-search';
import {
  buildProperNounOutcome,
  type CopyrightCheckItem,
  extractedCandidates,
  findCachedSearches,
  type ItemRunOutput,
  type JudgedProperNoun,
  normalizeProperNoun,
  planProperNounSearch,
  type ProperNounCandidate,
  properNounQuery,
  type RawProperNoun,
  saveSearchCache,
  searchCacheKeyOf,
  sortCandidates,
  splitForLlm,
  verifySources,
} from '@/server/domain/copyright';
import type { Logger } from '@/server/infra/logger';
import type { Clock } from '@/server/lib/clock';
import {
  buildSystemA,
  generateValidated,
  getGenreTemplate,
  type OutputParser,
  type OutputViolation,
  PROMPT_VERSION,
  renderProperNounClassifyInstruction,
  renderProperNounExtractInstruction,
  withRetry,
} from '@/server/llm';
import type { LlmClient, LlmRequest, LlmResult } from '@/server/llm/client';
import type { RoutingEnv } from '@/server/llm/models';
import {
  ProperNounClassifyOutput,
  ProperNounExtractOutput,
} from '@/server/llm/output-schemas/copyright';

// 06 FR-421 분류 묶음 크기, 09 1.6 웹 검색 동시 수
export const PROPER_NOUN_CLASSIFY_BATCH = 20;
export const WEB_SEARCH_CONCURRENCY = 4;
// 10 1.2 / 09 8.2: 추출은 copyright_review 기본 8,000, 분류 16,000·medium
export const PROPER_NOUN_EXTRACT_MAX_TOKENS = 8_000;
export const PROPER_NOUN_CLASSIFY_MAX_TOKENS = 16_000;

export interface ProperNounItemDeps {
  db: DbOrTx;
  clock: Clock;
  logger: Logger;
  // 재시도 없는 원래 클라이언트. 호출마다 withRetry로 감싼다
  llm: LlmClient;
  // LLM 클라이언트(웹 검색용, 재시도 없음) → 웹 검색 어댑터. fake는 인자를 쓰지 않는다
  webSearch: (llm: LlmClient) => WebSearchProvider;
  // WEB_SEARCH_MAX_RESULTS
  maxResults: number;
  routingEnv?: RoutingEnv;
  random?: () => number;
}

// zod 스키마 검증 + 도메인 검증 → 출력 파서(09 10.3). 구조화 출력의 parsed가 없으면 텍스트를 JSON으로 읽는다.
export function outputParser<T>(
  schema: z.ZodType<T>,
  domain: (value: T) => OutputViolation[] = () => [],
): OutputParser<T> {
  return (result) => {
    let raw: unknown = result.parsed;
    if (raw === undefined) {
      try {
        raw = JSON.parse(result.text) as unknown;
      } catch {
        return err([{ code: 'json_invalid', message: '출력이 JSON 객체가 아닙니다.' }]);
      }
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      return err(
        parsed.error.issues.map((issue): OutputViolation => ({
          code: 'schema',
          path: issue.path.join('.'),
          message: `${issue.path.join('.') || '(루트)'}: ${issue.message}`,
        })),
      );
    }
    const violations = domain(parsed.data);
    return violations.length === 0 ? ok(parsed.data) : err(violations);
  };
}

// 10 5.2.3: candidateId가 입력 후보와 1:1이 아니면(누락·중복·없는 ID) 출력 검증 실패
export function classifyIdViolations(
  ids: readonly string[],
  output: ProperNounClassifyOutput,
): OutputViolation[] {
  const expected = new Set(ids);
  const seen = new Set<string>();
  const violations: OutputViolation[] = [];
  for (const { candidateId } of output.results) {
    if (!expected.has(candidateId)) {
      violations.push({ code: 'domain', message: `입력에 없는 candidateId: ${candidateId}` });
    } else if (seen.has(candidateId)) {
      violations.push({ code: 'domain', message: `candidateId 중복: ${candidateId}` });
    }
    seen.add(candidateId);
  }
  for (const id of ids) {
    if (!seen.has(id)) violations.push({ code: 'domain', message: `결과 누락: ${id}` });
  }
  return violations;
}

const candidateId = (index: number): string => `N${String(index + 1).padStart(2, '0')}`;

// 작업을 limit개씩 동시에 돌린다. 하나가 실패하면 나머지를 끊고(abort) 첫 오류를 던진다.
async function forEachLimit<T>(
  items: readonly T[],
  limit: number,
  signal: AbortSignal,
  run: (item: T, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const local = new AbortController();
  const combined = AbortSignal.any([signal, local.signal]);
  const state: { next: number; failure: { error: unknown } | null } = { next: 0, failure: null };
  const worker = async () => {
    while (!local.signal.aborted && state.next < items.length) {
      const item = items[state.next++] as T;
      try {
        await run(item, combined);
      } catch (error) {
        if (state.failure === null) {
          state.failure = { error };
          local.abort('item_failed');
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (state.failure !== null) throw state.failure.error;
}

function summaryOf(outcome: ReturnType<typeof buildProperNounOutcome>): string {
  const { checkedNames, notSearched } = outcome;
  if (checkedNames.length === 0 && notSearched.length === 0) return '검사할 고유명사 없음';
  const block = checkedNames.filter((n) => n.verdict === 'block').length;
  const warn = checkedNames.filter((n) => n.verdict === 'warn').length;
  const rest = notSearched.length > 0 ? ` · 미검사 ${String(notSearched.length)}개` : '';
  return `고유명사 ${String(checkedNames.length)}개 검사 — 차단 ${String(block)}·경고 ${String(warn)}${rest}`;
}

export function createProperNounItem(deps: ProperNounItemDeps): CopyrightCheckItem {
  const { db, clock, logger } = deps;
  const retryDeps = {
    clock,
    logger,
    ...(deps.routingEnv === undefined ? {} : { env: deps.routingEnv }),
    ...(deps.random === undefined ? {} : { random: deps.random }),
  };

  return {
    itemCode: 'proper_noun',
    async run(target, ctx): Promise<ItemRunOutput> {
      const signal = ctx.signal ?? new AbortController().signal;
      const jobId = ctx.jobId ?? 'unscoped';
      let model: string | null = null;
      // 응답마다 작업 사용량에 합산한다(웹 검색 호출 포함, 09 12.2)
      const recording = (client: LlmClient): LlmClient => ({
        generate: async <T>(req: LlmRequest<T>): Promise<LlmResult<T>> => {
          const result = await client.generate(req);
          ctx.onLlmResult?.('proper_noun', result);
          return result;
        },
        countTokens: (req, s) => client.countTokens(req, s),
      });
      const llm = recording(withRetry(deps.llm, retryDeps));
      // 웹 검색 재시도는 searchWithRetry가 2회로 맡는다(09 5.1). LLM 계층 재시도는 끈다
      const provider = deps.webSearch(
        recording(withRetry(deps.llm, { ...retryDeps, maxRetries: 0 })),
      );
      const reviewSystem = [buildSystemA('review', getGenreTemplate(target.genreTemplate))];
      const meta = {
        jobId,
        attempt: 1,
        purpose: 'initial' as const,
        promptVersion: PROMPT_VERSION,
      };

      // 1. 후보(06 FR-420)
      const extract = async (): Promise<ProperNounCandidate[]> => {
        if (target.text.trim() === '') return [];
        const dictionary = target.properNounDictionary ?? [];
        const chunks = splitForLlm(target.text, target.settingsSnapshot.llmChunkChars);
        const extracted: RawProperNoun[] = [];
        for (const [index, text] of chunks.entries()) {
          const generated = await generateValidated(
            llm,
            {
              task: 'copyright_review',
              system: reviewSystem,
              messages: [
                {
                  role: 'user',
                  content: [
                    {
                      text: renderProperNounExtractInstruction({
                        subjectKind: target.subjectKind,
                        versionNo: target.versionNo,
                        chunkIndex: index + 1,
                        chunkCount: chunks.length,
                        text,
                        dictionary,
                      }),
                    },
                  ],
                },
              ],
              maxTokens: PROPER_NOUN_EXTRACT_MAX_TOKENS,
              effort: 'medium',
              outputSchema: { name: 'ProperNounExtractOutput', schema: ProperNounExtractOutput },
              signal,
              meta,
            },
            outputParser(ProperNounExtractOutput),
            { logger },
          );
          model = generated.result.model;
          extracted.push(...generated.value.candidates.map(({ name, kind }) => ({ name, kind })));
        }
        const keys = new Set(
          dictionary.flatMap((e) => [e.name, ...e.aliases]).map(normalizeProperNoun),
        );
        return extractedCandidates(target.text, extracted, keys);
      };
      const candidates = target.properNounSeeds ?? (await extract());

      // 2. 검색 계획(캐시에 있는 이름은 상한에 세지 않는다)
      const keyOf = (c: ProperNounCandidate) =>
        searchCacheKeyOf({ normalizedName: c.normalizedName, query: properNounQuery(c) });
      const cached = await findCachedSearches(
        db,
        target.ownerId,
        provider.name,
        candidates.map((c) => ({ normalizedName: c.normalizedName, query: properNounQuery(c) })),
        ctx.now(),
      );
      const plan = planProperNounSearch(
        candidates,
        target.settingsSnapshot.properNounMaxSearch,
        (c) => cached.has(keyOf(c)),
      );

      // 3. 웹 검색(후보 이름만 보낸다, NFR-802)
      const hitsByKey = new Map<string, WebSearchHit[]>(cached);
      await forEachLimit(plan.toSearch, WEB_SEARCH_CONCURRENCY, signal, async (c, s) => {
        const query = properNounQuery(c);
        const result = await searchWithRetry(
          provider,
          query,
          { maxResults: deps.maxResults, signal: s, jobId },
          retryDeps,
        );
        hitsByKey.set(keyOf(c), result.hits);
        await saveSearchCache(db, {
          ownerId: target.ownerId,
          provider: provider.name,
          normalizedName: c.normalizedName,
          query,
          results: result.hits,
          fetchedAt: ctx.now(),
          cacheDays: target.settingsSnapshot.searchCacheDays,
        });
      });

      // 4. 분류(20개 묶음, 정렬 순서)
      const cachedNames = new Set(plan.cached.map((c) => c.normalizedName));
      const toJudge = sortCandidates([...plan.cached, ...plan.toSearch]);
      const judged: JudgedProperNoun[] = [];
      for (let start = 0; start < toJudge.length; start += PROPER_NOUN_CLASSIFY_BATCH) {
        const batch = toJudge.slice(start, start + PROPER_NOUN_CLASSIFY_BATCH);
        const ids = batch.map((_, i) => candidateId(i));
        const generated = await generateValidated(
          llm,
          {
            task: 'copyright_review',
            system: reviewSystem,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    text: renderProperNounClassifyInstruction({
                      candidates: batch.map((c, i) => ({
                        id: ids[i] ?? candidateId(i),
                        name: c.name,
                        kind: c.kind,
                        hits: (hitsByKey.get(keyOf(c)) ?? []).map(({ title, url, snippet }) => ({
                          title,
                          url,
                          snippet,
                        })),
                      })),
                    }),
                  },
                ],
              },
            ],
            maxTokens: PROPER_NOUN_CLASSIFY_MAX_TOKENS,
            effort: 'medium',
            outputSchema: { name: 'ProperNounClassifyOutput', schema: ProperNounClassifyOutput },
            signal,
            meta,
          },
          outputParser(ProperNounClassifyOutput, (out) => classifyIdViolations(ids, out)),
          { logger },
        );
        model = generated.result.model;
        const byId = new Map(generated.value.results.map((r) => [r.candidateId, r]));
        batch.forEach((candidate, i) => {
          const r = byId.get(ids[i] ?? '');
          if (r === undefined) return;
          judged.push({
            candidate,
            classification: {
              matchType: r.matchType,
              sourceKind: r.sourceKind,
              distinctiveness: r.distinctiveness,
              sources: r.sources,
            },
            sources: verifySources(r.sources, hitsByKey.get(keyOf(candidate)) ?? []),
            cached: cachedNames.has(candidate.normalizedName),
          });
        });
      }

      // 5. 판정(R-PN-1~7)
      const outcome = buildProperNounOutcome(judged, plan.notSearched);
      return {
        findings: outcome.findings,
        summary: summaryOf(outcome),
        model,
        extra: { checkedNames: outcome.checkedNames, notSearched: outcome.notSearched },
      };
    },
  };
}
