// J5 `proper_noun` 검사 항목(14 8.3 CF-PN, 06 FR-420·421, 09 12.2, D-86, T-303 B). 검색 결과 캐시는 실제 DB를 쓰고,
// LLM 분류·추출은 FakeLlmClient 스크립트, 웹 검색은 FakeWebSearchProvider로 넣는다(14 1.1-1).
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { copyrightReports, jobs, properNounSearchCache, users } from '@/db/schema';
import type { WebSearchHit } from '@/db/schema/json-types';
import { FakeWebSearchProvider } from '@/server/adapters/web-search';
import type { ExternalError } from '@/server/errors';
import {
  CheckIncompleteError,
  type CheckedName,
  createCopyrightItemRegistry,
  type CopyrightTarget,
  normalizeProperNoun,
  type ProperNounCandidate,
  properNounQuery,
  runCopyrightItems,
  saveSearchCache,
} from '@/server/domain/copyright';
import {
  createDocumentCheckService,
  type DocumentCheckService,
  loadDocumentSummary,
} from '@/server/domain/document';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import { createProperNounItem } from '@/server/jobs/handlers/proper-noun-check';
import type { JobData } from '@/server/jobs/registry';
import { FakeLlmClient } from '@/server/llm';
import type { LlmResult } from '@/server/llm/client';
import type { ProperNounClassifyOutput } from '@/server/llm/output-schemas/copyright';

import { addVersion, sha256 } from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  type SeededOwner,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { fakeCopyrightEngine, fakeCopyrightItems } from '../../helpers/fake-copyright';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

const DAY_MS = 86_400_000;

let clock: FakeClock;
let owner: SeededOwner;
let ownerId: string;
let llm: FakeLlmClient;
let search: FakeWebSearchProvider;

const db = () => getDb();
const now = () => new Date(clock.now());

type Classified = ProserClassified;
type ProserClassified = ProperNounClassifyOutput['results'][number];

const llmResult = (parsed: unknown): LlmResult => ({
  text: JSON.stringify(parsed),
  parsed,
  content: [],
  model: 'claude-sonnet-5-5',
  stopReason: 'end_turn',
  usage: {
    inputTokens: 10,
    outputTokens: 10,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 0,
  },
  durationMs: 1,
});

const classify = (...results: Omit<Classified, 'candidateId'>[]) =>
  llmResult({
    results: results.map((r, i) => ({ candidateId: `N${String(i + 1).padStart(2, '0')}`, ...r })),
    notes: [],
  });

const none = (): Omit<Classified, 'candidateId'> => ({
  matchType: 'none',
  sourceKind: 'other',
  distinctiveness: 'low',
  sources: [],
});

const webSource = (url: string, work = '기존 작품') => ({
  url,
  work,
  medium: 'web_novel' as const,
  description: `${work}에 나오는 이름`,
});

const hit = (url: string, title = '기존 작품'): WebSearchHit => ({
  title,
  url,
  snippet: `${title} 소개`,
});

const seedCandidate = (
  name: string,
  kind: ProperNounCandidate['kind'],
  start: number | null = 0,
): ProperNounCandidate => ({
  name,
  normalizedName: normalizeProperNoun(name),
  kind,
  firstSpan: start === null ? null : { start, end: start + Array.from(name).length },
  source: 'parsed',
});

const target = (text: string, overrides: Partial<CopyrightTarget> = {}): CopyrightTarget => {
  const versionId = uuidv7();
  return {
    ownerId,
    projectId: uuidv7(),
    targetType: 'document',
    targetId: uuidv7(),
    versionId,
    versionNo: 1,
    subjectKind: 'project_brief',
    episodeNumber: null,
    text,
    contentHash: sha256(text),
    authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
    versionSource: 'ai_generate',
    inputFilterResult: null,
    properNounSeeds: null,
    genreTemplate: 'modern_fantasy',
    genreTemplateVersion: 'modern_fantasy@1',
    excludeSourceVersionIds: [versionId],
    settingsSnapshot: {
      textWarnChars: 20,
      textBlockChars: 50,
      properNounMaxSearch: 60,
      searchCacheDays: 30,
      selfSimilarityMin: 0.85,
      llmChunkChars: 40_000,
    },
    ...overrides,
  };
};

const item = () =>
  createProperNounItem({
    db: db(),
    clock,
    logger: createMemoryLogger().logger,
    llm,
    webSearch: () => search,
    maxResults: 5,
    random: () => 0.5,
  });

const run = (t: CopyrightTarget, onLlmResult?: (code: string, r: unknown) => void) =>
  item().run(t, {
    now,
    jobId: 'job-pn',
    ...(onLlmResult === undefined ? {} : { onLlmResult }),
  });

const checked = (extra: Record<string, unknown> | undefined) =>
  (extra?.checkedNames ?? []) as CheckedName[];

// 재시도 대기·타임아웃을 FakeClock으로 진행한다. 중간 DB 왕복은 실제 I/O라 대기 등록을 기다린다.
async function drive<T>(promise: Promise<T>): Promise<T> {
  const state = { done: false };
  const tracked = promise.finally(() => {
    state.done = true;
  });
  while (!state.done) {
    if (clock.pendingCount > 0) await clock.runAll();
    else await new Promise((resolve) => setTimeout(resolve, 2));
  }
  return tracked;
}

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 2, 3, 0));
  owner = await seedOwner();
});

afterAll(() => {
  owner.auth.dispose();
});

// 테스트마다 새 소유자를 둬 검색 캐시(소유자별)가 섞이지 않게 한다.
beforeEach(async () => {
  ownerId = uuidv7();
  await db()
    .insert(users)
    .values({ id: ownerId, loginId: `pn-${ownerId}`, passwordHash: 'x' });
  llm = new FakeLlmClient({ clock });
  search = new FakeWebSearchProvider({ clock });
});

describe('CF-PN 판정(시드 후보, fake 분류)', () => {
  it('CF-PN-01 AC-421-1 GWT-421-1 제목 "나 혼자만 레벨업" exact·work_title·출처 1 → block R-PN-2, 캐시 저장', async () => {
    const name = '나 혼자만 레벨업';
    const c = seedCandidate(name, 'title');
    search.respond(properNounQuery(c), [hit('https://novel.example/solo', name)]);
    llm.script('copyright_review', [
      {
        ok: classify({
          matchType: 'exact',
          sourceKind: 'work_title',
          distinctiveness: 'high',
          sources: [webSource('https://novel.example/solo', name)],
        }),
      },
    ]);
    const out = await run(target(`## 제목 후보\n- ${name}`, { properNounSeeds: [c] }));

    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      verdict: 'block',
      details: { rule: 'R-PN-2', cached: false },
      comparison: { sourceType: 'web', url: 'https://novel.example/solo' },
    });
    expect(checked(out.extra)).toEqual([
      expect.objectContaining({ name, verdict: 'block', rule: 'R-PN-2', cached: false }),
    ]);
    expect(out.model).toBe('claude-sonnet-5-5');
    // 06 FR-421 2단계: (normalizedName, 질의) 캐시 30일
    const rows = await db()
      .select()
      .from(properNounSearchCache)
      .where(eq(properNounSearchCache.ownerId, ownerId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      provider: 'fake',
      normalizedName: normalizeProperNoun(name),
      query: properNounQuery(c),
    });
    expect(rows[0]!.expiresAt.getTime() - rows[0]!.fetchedAt.getTime()).toBe(30 * DAY_MS);
    // NFR-802: 분류 호출 system은 A_review, 분류 입력에 본문 문장이 없다
    expect(llm.calls[0]?.effort).toBe('medium');
    expect(llm.calls[0]?.maxTokens).toBe(16_000);
    expect(JSON.stringify(llm.calls[0]?.messages)).not.toContain('## 제목 후보');
  });

  it('CF-PN-02 R-PN-3 제목 부분 일치 → warn / CF-PN-04 AC-421-2 "김민준" low → pass, finding 없음', async () => {
    const title = seedCandidate('레벨업 나 혼자', 'title', 0);
    const person = seedCandidate('김민준', 'person', 10);
    llm.script('copyright_review', [
      {
        ok: classify(
          {
            matchType: 'partial',
            sourceKind: 'work_title',
            distinctiveness: 'medium',
            sources: [],
          },
          { matchType: 'exact', sourceKind: 'character', distinctiveness: 'low', sources: [] },
        ),
      },
    ]);
    const out = await run(
      target('레벨업 나 혼자 그리고 김민준', { properNounSeeds: [title, person] }),
    );
    expect(out.findings.map((f) => [f.verdict, f.details?.rule])).toEqual([['warn', 'R-PN-3']]);
    expect(checked(out.extra).map((n) => [n.name, n.verdict, n.rule])).toEqual([
      ['레벨업 나 혼자', 'warn', 'R-PN-3'],
      ['김민준', 'pass', 'R-PN-1'],
    ]);
  });

  it('CF-PN-03 R-PN-4 "천마신교" exact·high·출처 2 → block / CF-PN-05 GWT-421-3 exact·medium → warn R-PN-5', async () => {
    const a = seedCandidate('천마신교', 'organization', 0);
    const b = seedCandidate('흑염검제', 'person', 5);
    search.respond(properNounQuery(a), [hit('https://a.example/1'), hit('https://a.example/2')]);
    llm.script('copyright_review', [
      {
        ok: classify(
          {
            matchType: 'exact',
            sourceKind: 'character',
            distinctiveness: 'medium',
            sources: [],
          },
          {
            matchType: 'exact',
            sourceKind: 'organization',
            distinctiveness: 'high',
            sources: [webSource('https://a.example/1'), webSource('https://a.example/2')],
          },
        ),
      },
    ]);
    const out = await run(target('천마신교 흑염검제', { properNounSeeds: [a, b] }));
    // 정렬: 인물 > 조직이라 흑염검제가 N01이다
    expect(checked(out.extra).map((n) => [n.name, n.verdict, n.rule])).toEqual([
      ['흑염검제', 'warn', 'R-PN-5'],
      ['천마신교', 'block', 'R-PN-4'],
    ]);
  });

  it('CF-PN-06 AC-421-3 EC-CR-08 R-EX-CR-6 exact·high인데 제시 URL이 검색 결과에 없음 → 출처 0, 최대 warn(R-PN-5)', async () => {
    const c = seedCandidate('은빛 바람 검법', 'ability');
    search.respond(properNounQuery(c), [hit('https://real.example/1')]);
    llm.script('copyright_review', [
      {
        ok: classify({
          matchType: 'exact',
          sourceKind: 'ability',
          distinctiveness: 'high',
          sources: [webSource('https://hallucinated.example/x')],
        }),
      },
    ]);
    const out = await run(target('은빛 바람 검법', { properNounSeeds: [c] }));
    expect(out.findings[0]).toMatchObject({
      verdict: 'warn',
      details: { rule: 'R-PN-5', sources: [] },
    });
  });

  it('CF-PN-07 EC-CR-03 R-EX-CR-8 검색 정상 0건 → none → pass, checkedNames에 기록', async () => {
    const c = seedCandidate('잿빛 항구', 'place');
    search.script([{ hits: [] }]);
    llm.script('copyright_review', [{ ok: classify(none()) }]);
    const out = await run(target('잿빛 항구', { properNounSeeds: [c] }));
    expect(out.findings).toEqual([]);
    expect(checked(out.extra)).toEqual([
      expect.objectContaining({ name: '잿빛 항구', verdict: 'pass', rule: 'R-PN-1' }),
    ]);
    expect(out.summary).toContain('고유명사 1개 검사');
  });

  it('CF-PN-08 AC-421-4 GWT-421-2 R-EX-CR-5 신규 후보 75개 → 60개 검색·분류(20개 묶음 3회), notSearched 15, 항목 ≥ warn', async () => {
    const names = Array.from({ length: 75 }, (_, i) => `가상인물${String(i).padStart(2, '0')}`);
    const seeds = names.map((n, i) => seedCandidate(n, 'person', i * 10));
    llm.script(
      'copyright_review',
      [0, 1, 2].map(() => ({ ok: classify(...Array.from({ length: 20 }, none)) })),
    );
    const out = await run(target(names.join(' '), { properNounSeeds: seeds }));
    expect(search.calls).toHaveLength(60);
    expect(llm.calls).toHaveLength(3);
    expect(checked(out.extra)).toHaveLength(60);
    expect((out.extra?.notSearched as unknown[]).length).toBe(15);
    expect(out.findings).toEqual([
      expect.objectContaining({
        verdict: 'warn',
        details: expect.objectContaining({ rule: 'R-PN-7' }) as unknown,
      }),
    ]);
    // NFR-802: 웹 검색 질의는 후보 이름 + 06 FR-421 질의 형식뿐이다
    for (const call of search.calls) {
      expect(call.query).toMatch(/^"가상인물\d{2}" 웹소설 OR 웹툰 OR 등장인물 OR 세계관$/);
    }
  });

  it('CF-PN-11 AC-421-5 D-86 25일 전에 검색한 이름 → 웹 검색 0회, cached = true, 캐시 결과로 판정', async () => {
    const c = seedCandidate('흑염검제', 'person');
    await saveSearchCache(db(), {
      ownerId,
      provider: 'fake',
      normalizedName: c.normalizedName,
      query: properNounQuery(c),
      results: [hit('https://cached.example/1')],
      fetchedAt: new Date(clock.now() - 25 * DAY_MS),
      cacheDays: 30,
    });
    llm.script('copyright_review', [
      {
        ok: classify({
          matchType: 'exact',
          sourceKind: 'character',
          distinctiveness: 'high',
          sources: [webSource('https://cached.example/1')],
        }),
      },
    ]);
    const out = await run(target('흑염검제', { properNounSeeds: [c] }));
    expect(search.calls).toHaveLength(0);
    expect(out.findings[0]).toMatchObject({
      verdict: 'block',
      details: { rule: 'R-PN-4', cached: true },
    });
  });

  it('D-86 캐시가 30일을 넘었으면 다시 검색하고 행을 새 결과로 바꾼다. 캐시 이름은 상한에 세지 않는다', async () => {
    const stale = seedCandidate('흑염검제', 'person', 0);
    const fresh = seedCandidate('청풍 상단', 'organization', 5);
    const cachedOne = seedCandidate('잿빛 항구', 'place', 10);
    for (const [c, days] of [
      [stale, 31],
      [cachedOne, 1],
    ] as const) {
      await saveSearchCache(db(), {
        ownerId,
        provider: 'fake',
        normalizedName: c.normalizedName,
        query: properNounQuery(c),
        results: [],
        fetchedAt: new Date(clock.now() - days * DAY_MS),
        cacheDays: 30,
      });
    }
    search.respond(properNounQuery(stale), [hit('https://new.example/1')]);
    llm.script('copyright_review', [{ ok: classify(none(), none()) }]);
    const out = await run(
      target('흑염검제 청풍 상단 잿빛 항구', {
        properNounSeeds: [stale, fresh, cachedOne],
        settingsSnapshot: { ...target('').settingsSnapshot, properNounMaxSearch: 1 },
      }),
    );
    // 상한 1: 캐시 적중(잿빛 항구)은 세지 않고, 인물(흑염검제)이 먼저 검색된다
    expect(search.calls.map((c) => c.query)).toEqual([properNounQuery(stale)]);
    expect((out.extra?.notSearched as { name: string }[]).map((n) => n.name)).toEqual([
      '청풍 상단',
    ]);
    const [row] = await db()
      .select()
      .from(properNounSearchCache)
      .where(
        and(
          eq(properNounSearchCache.ownerId, ownerId),
          eq(properNounSearchCache.normalizedName, stale.normalizedName),
        ),
      );
    expect(row?.results).toEqual([hit('https://new.example/1')]);
    expect(row?.fetchedAt.getTime()).toBe(clock.now());
  });
});

describe('FR-420 ④⑤⑥·회차 추출 경로(P-CR-PN-X)', () => {
  it('CF-PN-12 AC-420-2 설정 사전 인물 "이서준"은 빼고 새 인물 "강도윤"만 검사한다', async () => {
    const text = '이서준은 강도윤과 마주 섰다.';
    llm.script('copyright_review', [
      {
        ok: llmResult({
          candidates: [
            { name: '이서준', kind: 'person', quote: '이서준은' },
            { name: '강도윤', kind: 'person', quote: '강도윤과' },
          ],
          notes: [],
        }),
      },
      { ok: classify(none()) },
    ]);
    const out = await run(
      target(text, {
        targetType: 'episode',
        subjectKind: 'episode',
        episodeNumber: 3,
        properNounDictionary: [{ name: '이서준', aliases: ['서준'] }],
      }),
    );
    expect(checked(out.extra).map((n) => n.name)).toEqual(['강도윤']);
    expect(search.calls.map((c) => c.query)).toEqual([
      '"강도윤" 웹소설 OR 웹툰 OR 등장인물 OR 세계관',
    ]);
    // 추출 호출에는 사전 목록과 대상 텍스트가 들어간다(10 5.2.1)
    const extractText = JSON.stringify(llm.calls[0]?.messages);
    expect(extractText).toContain('- 이서준 (별칭: 서준)');
    expect(extractText).toContain('episode@v1 · 묶음 1/1');
  });

  it('후보 0개면 분류·검색 없이 pass(06 FR-421 항목 판정)', async () => {
    llm.script('copyright_review', [{ ok: llmResult({ candidates: [], notes: [] }) }]);
    const out = await run(target('그는 길을 걸었다.', { subjectKind: 'arc_structure' }));
    expect(out).toMatchObject({ findings: [], summary: '검사할 고유명사 없음' });
    expect(search.calls).toHaveLength(0);
    expect(llm.calls).toHaveLength(1);
  });

  it('10 5.2.3 candidateId가 입력과 1:1이 아니면 출력 검증 재요청, 3번 모두 실패하면 llm_output_invalid', async () => {
    const c = seedCandidate('잿빛 항구', 'place');
    const bad = llmResult({ results: [], notes: [] });
    llm.script('copyright_review', [{ ok: bad }, { ok: classify(none()) }]);
    const out = await run(target('잿빛 항구', { properNounSeeds: [c] }));
    expect(llm.calls).toHaveLength(2);
    expect(llm.calls[1]?.meta.purpose).toBe('retry_output');
    expect(checked(out.extra)).toHaveLength(1);

    llm.script('copyright_review', [{ ok: bad }, { ok: bad }, { ok: bad }]);
    const error = await run(target('잿빛 항구', { properNounSeeds: [c] })).catch((e: unknown) => e);
    expect((error as ExternalError).reason).toBe('llm_output_invalid');
  });
});

describe('R-EX-CR 웹 검색 실패 → CHECK_INCOMPLETE', () => {
  const registry = () =>
    createCopyrightItemRegistry([
      ...fakeCopyrightItems().filter((i) => i.itemCode !== 'proper_noun'),
      item(),
    ]);

  it('CF-PN-09 EC-CR-01 R-EX-CR-1 검색 503×3 → 항목 실패 cause = search_failed', async () => {
    const c = seedCandidate('흑염검제', 'person');
    search.script([{ error: 503 }, { error: 503 }, { error: 503 }]);
    const error = await drive(
      runCopyrightItems(target('흑염검제', { properNounSeeds: [c] }), {
        registry: registry(),
        signal: new AbortController().signal,
        now,
      }).catch((e: unknown) => e),
    );
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'proper_noun', failureCause: 'search_failed' });
    expect(search.calls).toHaveLength(3);
    expect(llm.calls).toHaveLength(0);
  });

  it('CF-PN-10 EC-CR-02 GWT-402-3 검색 60초 무응답(재시도 포함) → cause = timeout', async () => {
    const c = seedCandidate('흑염검제', 'person');
    search.script([{ delayMs: 61_000 }, { delayMs: 61_000 }, { delayMs: 61_000 }]);
    const error = await drive(
      runCopyrightItems(target('흑염검제', { properNounSeeds: [c] }), {
        registry: registry(),
        signal: new AbortController().signal,
        now,
      }).catch((e: unknown) => e),
    );
    expect(error).toMatchObject({ item: 'proper_noun', failureCause: 'timeout' });
  });
});

describe('J5 문서 검사 연결(09 1.6, 06 FR-420 ①)', () => {
  let checkService: DocumentCheckService;
  let queue: ReturnType<typeof createMemoryQueue>;

  beforeEach(() => {
    queue = createMemoryQueue();
    checkService = createDocumentCheckService({
      db: db(),
      queue,
      clock,
      logger: createMemoryLogger().logger,
      publish: () => Promise.resolve(),
      loadSummary: loadDocumentSummary,
      properNounMaxSearch: 60,
      searchCacheDays: 30,
    });
  });

  it('AC-421-1 ① 제목 후보 block → 보고서 block, checkedNames·notSearched, jobs.usage·engine 호출 수', async () => {
    const { projectId } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
    });
    const titles = ['나 혼자만 레벨업', '검은 탑의 서기', '잉크와 칼'];
    await addVersion(
      ownerId,
      projectId,
      'project_brief',
      [
        '# 작품 기획서',
        '',
        '## 제목 후보',
        ...titles.map((t) => `- ${t}`),
        '',
        '## 로그라인',
        '몰락한 서기관의 이야기.',
      ].join('\n'),
      { now: now() },
    );
    await clock.advance(1_000);
    const { jobId } = await checkService.submit(ownerId, projectId, 'project_brief');
    search.respond('"나 혼자만 레벨업" 소설 OR 웹툰 OR 드라마 OR 영화 OR 게임', [
      hit('https://novel.example/solo', '나 혼자만 레벨업'),
    ]);
    llm.script('copyright_review', [
      {
        ok: classify(
          {
            matchType: 'exact',
            sourceKind: 'work_title',
            distinctiveness: 'high',
            sources: [webSource('https://novel.example/solo', '나 혼자만 레벨업')],
          },
          none(),
          none(),
        ),
      },
    ]);

    const engine = fakeCopyrightEngine();
    const handler = createCopyrightCheckHandler({
      db: db(),
      clock,
      publish: () => Promise.resolve(),
      registry: createCopyrightItemRegistry([
        ...fakeCopyrightItems().filter((i) => i.itemCode !== 'proper_noun'),
        item(),
      ]),
      engineBase: {
        appVersion: engine.appVersion,
        webSearch: engine.webSearch,
        embedding: engine.embedding,
        lexiconVersion: engine.lexiconVersion,
        normalizerVersion: engine.normalizerVersion,
      },
    });
    const job = {
      name: 'copyright_check',
      data: { jobId },
      attemptsMade: 0,
    } as unknown as Job<JobData>;
    await handler({ job, logger: createMemoryLogger().logger });

    const [jobRow] = await db().select().from(jobs).where(eq(jobs.id, jobId));
    expect(jobRow).toMatchObject({ status: 'succeeded', result: { verdict: 'block' } });
    expect(jobRow?.usage).not.toBeNull();
    const [report] = await db()
      .select()
      .from(copyrightReports)
      .where(eq(copyrightReports.jobId, jobId));
    expect(report?.verdict).toBe('block');
    const pn = report?.items.find((i) => i.itemCode === 'proper_noun');
    expect(checked(pn?.extra).map((n) => [n.name, n.rule])).toEqual([
      ['나 혼자만 레벨업', 'R-PN-2'],
      ['검은 탑의 서기', 'R-PN-1'],
      ['잉크와 칼', 'R-PN-1'],
    ]);
    expect(pn?.extra.notSearched).toEqual([]);
    expect(report?.engine.models).toEqual([
      expect.objectContaining({ itemCode: 'proper_noun', model: 'claude-sonnet-5-5', calls: 1 }),
    ]);
    expect(report?.engine.promptVersions.proper_noun).toMatch(/^\d{8}\.\d+$/);
  });
});
