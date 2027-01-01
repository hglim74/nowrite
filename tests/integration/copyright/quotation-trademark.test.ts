// J5 `quotation`·`trademark_person` 검사 항목(14 8.5·8.6 CF-QT·CF-TP, 06 FR-450·451, 10 5.2.5, D-90, T-306).
// P-CR-QT 공동 심사는 FakeLlmClient 스크립트로 넣는다(14 1.1-1). 판정 규칙 경계는 단위 테스트가 맡는다.
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { copyrightReports, jobs } from '@/db/schema';
import {
  CheckIncompleteError,
  createCopyrightItemRegistry,
  type CopyrightTarget,
  runCopyrightItems,
} from '@/server/domain/copyright';
import { createDocumentCheckService, loadDocumentSummary } from '@/server/domain/document';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import { createQuotationTrademarkItems } from '@/server/jobs/handlers/quotation-trademark-check';
import type { JobData } from '@/server/jobs/registry';
import { FakeLlmClient } from '@/server/llm';
import type { LlmResult } from '@/server/llm/client';
import type { QuotationTrademarkOutput } from '@/server/llm/output-schemas/copyright';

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

let clock: FakeClock;
let owner: SeededOwner;
let llm: FakeLlmClient;

const db = () => getDb();
const now = () => new Date(clock.now());

type QuotationOut = QuotationTrademarkOutput['quotations'][number];
type EntityOut = QuotationTrademarkOutput['entities'][number];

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

const output = (quotations: QuotationOut[], entities: EntityOut[] = []) =>
  llmResult({ quotations, entities, notes: [] });

const LYRICS = '너를 사랑해 오늘도 내일도';
const CRIME = '배우 김모씨가 살인 용의자로 지목됐다';

const lyrics = (quote = LYRICS): QuotationOut => ({
  kind: 'lyrics',
  quote,
  sourceWork: '어떤 노래',
  creator: '작사가',
  verbatim: true,
  lineCount: 1,
  creatorDeathYear: null,
  reason: '후렴 1행을 그대로 옮겼다',
});

const crime = (quote = CRIME): EntityOut => ({
  entityType: 'real_person',
  name: '김모씨',
  quote,
  usage: 'negative',
  livingStatus: 'living',
  deathYear: null,
  reason: '생존 배우를 범죄와 연결했다',
});

const TEXT = [
  '# 회차 개요',
  '',
  '## 3화',
  `라디오에서 ${LYRICS} 후렴이 흘러나왔다.`,
  '',
  '## 4화',
  `${CRIME}. 편의점에서 콜라를 샀다.`,
].join('\n');

const target = (overrides: Partial<CopyrightTarget> = {}): CopyrightTarget => {
  const versionId = uuidv7();
  const text = overrides.text ?? TEXT;
  return {
    ownerId: owner.user.id,
    projectId: uuidv7(),
    targetType: 'document',
    targetId: uuidv7(),
    versionId,
    versionNo: 1,
    subjectKind: 'episode_outline',
    episodeNumber: null,
    text,
    contentHash: sha256(text),
    authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
    versionSource: 'ai_generate',
    inputFilterResult: null,
    properNounSeeds: [],
    genreTemplate: 'romance_fantasy',
    genreTemplateVersion: 'romance_fantasy@1',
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

const items = () =>
  createQuotationTrademarkItems({
    clock,
    logger: createMemoryLogger().logger,
    llm,
    random: () => 0.5,
  });

const registry = () =>
  createCopyrightItemRegistry([
    ...fakeCopyrightItems().filter(
      (i) => i.itemCode !== 'quotation' && i.itemCode !== 'trademark_person',
    ),
    ...items(),
  ]);

const completed = (outcomes: Awaited<ReturnType<typeof runCopyrightItems>>, code: string) => {
  const outcome = outcomes.find((o) => o.itemCode === code);
  if (outcome?.applicable !== true || outcome.status !== 'completed') {
    throw new Error(`항목 미완료: ${code}`);
  }
  return outcome.output;
};

// 재시도 대기를 FakeClock으로 진행한다.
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

beforeEach(() => {
  llm = new FakeLlmClient({ clock });
});

describe('14 8.5·8.6 CF-QT·CF-TP 공동 심사 항목(P-CR-QT → R-QT·R-TP 판정)', () => {
  it('CF-QT-01 CF-TP-01 가사 1행 → quotation block, 실존 인물 범죄 묘사 → trademark_person block, 호출 1회(high·16,000)', async () => {
    llm.script('copyright_review', [
      {
        ok: output(
          [lyrics()],
          [
            crime(),
            {
              entityType: 'trademark',
              name: '콜라',
              quote: '콜라',
              usage: 'background',
              livingStatus: null,
              deathYear: null,
              reason: '일상 배경의 상품',
            },
          ],
        ),
      },
    ]);
    const calls: string[] = [];
    const outcomes = await runCopyrightItems(target(), {
      registry: registry(),
      signal: new AbortController().signal,
      now,
      jobId: 'job-qt',
      onLlmResult: (code) => calls.push(code),
    });

    const q = completed(outcomes, 'quotation');
    expect(q.findings).toEqual([
      expect.objectContaining({
        verdict: 'block',
        section: '3화',
        excerpt: LYRICS,
        details: expect.objectContaining({ rule: 'R-QT-3', kind: 'lyrics' }) as unknown,
      }),
    ]);
    expect(q.summary).toBe('인용 1건 — 차단 1·경고 0·note 0');
    expect(q.model).toBe('claude-sonnet-5-5');

    const tp = completed(outcomes, 'trademark_person');
    expect(tp.findings.map((f) => [f.verdict, f.details?.rule, f.section])).toEqual([
      ['block', 'R-TP-3', '4화'],
      ['pass', 'R-TP-8', '4화'],
    ]);
    expect(tp.model).toBe('claude-sonnet-5-5');

    // 공동 심사 1회를 두 항목이 나눠 쓰고, 호출은 quotation으로 한 번만 센다(D-742)
    expect(llm.calls).toHaveLength(1);
    expect(calls).toEqual(['quotation']);
    expect(llm.calls[0]).toMatchObject({
      task: 'copyright_review',
      effort: 'high',
      maxTokens: 16_000,
    });
    const sent = JSON.stringify(llm.calls[0]?.messages);
    expect(sent).toContain('### [검사 대상 · episode_outline@v1 · 묶음 1/1]');
    expect(sent).toContain('[① quotations]');
  });

  it('CF-QT-04 CF-TP-05 제목만 언급·상표 가상 이름 → quotation pass(note), trademark_person warn', async () => {
    llm.script('copyright_review', [
      {
        ok: output(
          [{ ...lyrics(), verbatim: false, lineCount: 0 }],
          [
            {
              entityType: 'trademark',
              name: '콜라',
              quote: '콜라',
              usage: 'in_world_name',
              livingStatus: null,
              deathYear: null,
              reason: '작중 악덕 기업 이름',
            },
          ],
        ),
      },
    ]);
    const outcomes = await runCopyrightItems(target(), {
      registry: registry(),
      signal: new AbortController().signal,
      now,
    });
    expect(completed(outcomes, 'quotation').findings.map((f) => f.verdict)).toEqual(['pass']);
    expect(completed(outcomes, 'trademark_person').findings[0]).toMatchObject({
      verdict: 'warn',
      details: { rule: 'R-TP-7' },
    });
  });

  it('10 5.2.6 분할 묶음마다 심사하고 같은 quote 위치는 1건으로 합친다', async () => {
    const section = (title: string, body: string) => `## ${title}\n${body}\n`;
    const text = section('하나', `${LYRICS} ${'가'.repeat(50)}`) + section('둘', '나'.repeat(60));
    llm.script('copyright_review', [
      { ok: output([lyrics()], [crime(LYRICS)]) },
      { ok: output([lyrics(), { ...lyrics('나'.repeat(12)), kind: 'poem' }], [crime(LYRICS)]) },
    ]);
    const t = target({
      text,
      settingsSnapshot: { ...target().settingsSnapshot, llmChunkChars: 80 },
    });
    const [quotation, trademarkPerson] = items();
    const ctx = { now };
    const q = await quotation.run(t, ctx);
    const tp = await trademarkPerson.run(t, ctx);
    expect(llm.calls).toHaveLength(2);
    expect(JSON.stringify(llm.calls[1]?.messages)).toContain('묶음 2/2');
    expect(q.findings).toHaveLength(2);
    expect(tp.findings).toHaveLength(1);
  });

  it('06 FR-450·451 대상 텍스트가 비면 호출 0회, 두 항목 pass', async () => {
    const t = target({ text: '  ' });
    const [quotation, trademarkPerson] = items();
    const q = await quotation.run(t, { now });
    const tp = await trademarkPerson.run(t, { now });
    expect(llm.calls).toHaveLength(0);
    expect([q.findings, tp.findings, q.model]).toEqual([[], [], null]);
  });
});

describe('EC-CR-05·06 공동 심사 실패 → 작업 실패(보고서 없음)', () => {
  const failureOf = () =>
    drive(
      runCopyrightItems(target(), {
        registry: registry(),
        signal: new AbortController().signal,
        now,
      }).catch((e: unknown) => e),
    );

  it('EC-CR-05 AC-402-3 P-CR-QT 스키마 위반 3회 → quotation 항목 실패 cause = llm_output_invalid', async () => {
    const bad = llmResult({ quotations: [{ kind: 'song' }], entities: [], notes: [] });
    llm.script('copyright_review', [{ ok: bad }, { ok: bad }, { ok: bad }]);
    const error = await failureOf();
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'quotation', failureCause: 'llm_output_invalid' });
    expect(llm.calls).toHaveLength(3);
  });

  it('EC-CR-06 거절 → 항목 실패, trademark_person은 실행되지 않는다', async () => {
    llm.script('copyright_review', [
      { stopReason: 'refusal', refusalCategory: 'cyber' },
      { stopReason: 'refusal', refusalCategory: 'cyber' },
    ]);
    const error = await failureOf();
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'quotation' });
  });
});

describe('J5 문서 검사 연결(09 1.6)', () => {
  it('CF-QT-01 CF-TP-01 J5 → 보고서 block, engine.models quotation·trademark_person, promptVersions 두 항목', async () => {
    const queue = createMemoryQueue();
    const checkService = createDocumentCheckService({
      db: db(),
      queue,
      clock,
      logger: createMemoryLogger().logger,
      publish: () => Promise.resolve(),
      loadSummary: loadDocumentSummary,
      properNounMaxSearch: 60,
      searchCacheDays: 30,
    });
    const ownerId = owner.user.id;
    const { projectId } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
    });
    await addVersion(ownerId, projectId, 'project_brief', TEXT, { now: now() });
    await clock.advance(1_000);
    const { jobId } = await checkService.submit(ownerId, projectId, 'project_brief');
    llm.script('copyright_review', [{ ok: output([lyrics()], [crime()]) }]);

    const engine = fakeCopyrightEngine();
    const handler = createCopyrightCheckHandler({
      db: db(),
      clock,
      publish: () => Promise.resolve(),
      registry: registry(),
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
    const [report] = await db()
      .select()
      .from(copyrightReports)
      .where(eq(copyrightReports.jobId, jobId));
    expect(report?.verdict).toBe('block');
    expect(report?.items.find((i) => i.itemCode === 'quotation')).toMatchObject({
      applicable: true,
      verdict: 'block',
    });
    expect(report?.items.find((i) => i.itemCode === 'trademark_person')).toMatchObject({
      applicable: true,
      verdict: 'block',
    });
    expect(report?.engine.models).toEqual([
      expect.objectContaining({ itemCode: 'quotation', model: 'claude-sonnet-5-5', calls: 1 }),
      expect.objectContaining({
        itemCode: 'trademark_person',
        model: 'claude-sonnet-5-5',
        calls: 1,
      }),
    ]);
    expect(Object.keys(report?.engine.promptVersions ?? {}).sort()).toEqual([
      'genreTemplate',
      'quotation',
      'trademark_person',
    ]);
    expect(llm.calls).toHaveLength(1);
  });
});
