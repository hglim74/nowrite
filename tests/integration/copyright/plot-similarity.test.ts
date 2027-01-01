// J5 `plot_similarity` 검사 항목(14 8.4 CF-PL, 06 FR-430, 10 5.2.4, D-91, T-304). 자체 생성물 후보는 실제 DB(pgvector)에
// 청크를 넣어 찾고, 질의 임베딩은 고정 벡터를 돌려주는 fake, LLM 심사는 FakeLlmClient 스크립트로 넣는다(14 1.1-1).
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { copyrightReports, documentChunks, jobs, projects, users } from '@/db/schema';
import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import type { EmbeddingKind, EmbeddingProvider } from '@/server/adapters/embedding';
import {
  CheckIncompleteError,
  createCopyrightItemRegistry,
  type CopyrightTarget,
  findSelfCorpusCandidates,
  type PlotWork,
  runCopyrightItems,
  type SelfCorpusCandidate,
} from '@/server/domain/copyright';
import { createDocumentCheckService, loadDocumentSummary } from '@/server/domain/document';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import {
  createPlotSimilarityItem,
  toPlotMatches,
} from '@/server/jobs/handlers/plot-similarity-check';
import type { JobData } from '@/server/jobs/registry';
import { FakeLlmClient } from '@/server/llm';
import type { LlmResult } from '@/server/llm/client';
import type { PlotSimilarityOutput } from '@/server/llm/output-schemas/copyright';

import { addVersion, docRow, sha256 } from '../../helpers/documents';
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
let ownerId: string;
let llm: FakeLlmClient;

const db = () => getDb();
const now = () => new Date(clock.now());

// 축 하나만 1인 단위 벡터. 같은 축이면 코사인 유사도 1, 다른 축이면 0이다.
const axis = (i: number): number[] => Array.from({ length: 384 }, (_, j) => (j === i ? 1 : 0));

class AxisEmbedding implements EmbeddingProvider {
  readonly name = 'fake';
  readonly model = 'Xenova/multilingual-e5-small';
  readonly dimensions = 384;
  readonly calls: { texts: string[]; kind: EmbeddingKind }[] = [];
  embed(texts: string[], kind: EmbeddingKind): Promise<number[][]> {
    this.calls.push({ texts, kind });
    return Promise.resolve(texts.map(() => axis(0)));
  }
}

let embedding: AxisEmbedding;

type Match = PlotSimilarityOutput['matches'][number];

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

const output = (...matches: Match[]) => llmResult({ matches, notes: [] });

const workX = { title: '탑의 서기', creator: '김작가', platform: '문피아', year: 2019 };

const known = (
  category: Match['category'],
  targetQuote: string,
  isConventional = false,
): Match => ({
  category,
  isConventional,
  targetQuote,
  sourceType: 'llm_knowledge',
  sourceWork: workX,
  selfCandidateId: null,
  sourceElement: `탑의 서기의 ${category}`,
  reason: '구체 조합이 같다',
});

const selfMatch = (
  category: Match['category'],
  targetQuote: string,
  selfCandidateId: string | null,
): Match => ({
  category,
  isConventional: false,
  targetQuote,
  sourceType: 'self_corpus',
  sourceWork: null,
  selfCandidateId,
  sourceElement: '다른 작품의 같은 설정',
  reason: '설정이 겹친다',
});

const TEXT = [
  '# 시놉시스',
  '',
  '## 인물',
  '몰락 가문 장남 카이엔과 그를 배신한 약혼녀.',
  '',
  '## 세계',
  '탑 100층을 오르면 소원 하나를 얻는다.',
  '',
  '## 줄거리',
  '처형 뒤 7년 전으로 회귀해 약혼을 깨고 북부 대공과 계약한다.',
].join('\n');

const target = (overrides: Partial<CopyrightTarget> = {}): CopyrightTarget => {
  const versionId = uuidv7();
  const text = overrides.text ?? TEXT;
  return {
    ownerId,
    projectId: uuidv7(),
    targetType: 'document',
    targetId: uuidv7(),
    versionId,
    versionNo: 1,
    subjectKind: 'arc_structure',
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

const item = () =>
  createPlotSimilarityItem({
    db: db(),
    clock,
    logger: createMemoryLogger().logger,
    llm,
    embedding,
    random: () => 0.5,
  });

const run = (t: CopyrightTarget, onLlmResult?: (code: string, r: unknown) => void) =>
  item().run(t, {
    now,
    jobId: 'job-pl',
    ...(onLlmResult === undefined ? {} : { onLlmResult }),
  });

const worksOf = (extra: Record<string, unknown> | undefined) => (extra?.works ?? []) as PlotWork[];

// 재시도 대기를 FakeClock으로 진행한다. 중간 DB 왕복은 실제 I/O라 대기 등록을 기다린다.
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

const newProject = async (title?: string) => {
  const { projectId } = await seedProject({
    ownerId,
    service: createTestProjectService(clock, createMemoryQueue()),
  });
  if (title !== undefined)
    await db().update(projects).set({ title }).where(eq(projects.id, projectId));
  return projectId;
};

// 승인 문서 청크 1개를 직접 넣는다(J11 결과 흉내). 벡터 축으로 유사도를 정한다.
const addChunk = async (
  projectId: string,
  type: DocumentType,
  content: string,
  vectorAxis: number,
  chunkIndex = 0,
) => {
  const versionId = await addVersion(ownerId, projectId, type, content, { now: now() });
  const doc = await docRow(projectId, type);
  await db()
    .insert(documentChunks)
    .values({
      id: uuidv7(),
      ownerId,
      projectId,
      documentId: doc.id,
      documentVersionId: versionId,
      documentType: type,
      chunkIndex,
      section: '',
      startOffset: 0,
      endOffset: Array.from(content).length,
      content,
      embedding: axis(vectorAxis),
      embeddingModel: 'Xenova/multilingual-e5-small',
    });
  return versionId;
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 2, 3, 0));
  owner = await seedOwner();
});

afterAll(() => {
  owner.auth.dispose();
});

// 테스트마다 새 소유자를 둬 다른 테스트의 청크가 후보로 섞이지 않게 한다.
beforeEach(async () => {
  ownerId = uuidv7();
  await db()
    .insert(users)
    .values({ id: ownerId, loginId: `pl-${ownerId}`, passwordHash: 'x' });
  llm = new FakeLlmClient({ clock });
  embedding = new AxisEmbedding();
});

describe('14 8.4 CF-PL 설정·플롯 유사도 항목(LLM 심사 → R-PL 판정)', () => {
  it('CF-PL-01 AC-430-1 작품 X와 비관용 cast_setup·world_rule·plot_sequence → block R-PL-1, P-CR-PL high·16,000', async () => {
    const projectId = await newProject();
    llm.script('copyright_review', [
      {
        ok: output(
          known('cast_setup', '몰락 가문 장남 카이엔과 그를 배신한 약혼녀'),
          known('world_rule', '탑 100층을 오르면 소원 하나를 얻는다'),
          known('plot_sequence', '처형 뒤 7년 전으로 회귀해 약혼을 깨고'),
        ),
      },
    ]);
    const calls: string[] = [];
    const out = await run(target({ projectId }), (code) => calls.push(code));
    expect(worksOf(out.extra)).toEqual([
      expect.objectContaining({ title: '탑의 서기', verdict: 'block', rule: 'R-PL-1' }),
    ]);
    expect(out.findings.map((f) => f.verdict)).toEqual(['block', 'block', 'block']);
    expect(out.findings.map((f) => f.section)).toEqual(['인물', '세계', '줄거리']);
    expect(out.model).toBe('claude-sonnet-5-5');
    expect(calls).toEqual(['plot_similarity']);
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]).toMatchObject({
      task: 'copyright_review',
      effort: 'high',
      maxTokens: 16_000,
    });
    const sent = JSON.stringify(llm.calls[0]?.messages);
    expect(sent).toContain('### [검사 대상 · arc_structure@v1 · 묶음 1/1]');
    expect(sent).toContain('### [자체 생성물 후보]\\n없음');
    expect(embedding.calls[0]?.kind).toBe('query');
  });

  it('CF-PL-02 AC-430-2 작품 X 3개 중 1개 isConventional → warn R-PL-3', async () => {
    llm.script('copyright_review', [
      {
        ok: output(
          known('cast_setup', '몰락 가문 장남 카이엔과 그를 배신한 약혼녀'),
          known('world_rule', '탑 100층을 오르면 소원 하나를 얻는다', true),
          known('plot_sequence', '처형 뒤 7년 전으로 회귀해 약혼을 깨고'),
        ),
      },
    ]);
    const out = await run(target({ projectId: await newProject() }));
    expect(worksOf(out.extra)[0]).toMatchObject({
      matchedNonConventional: 2,
      verdict: 'warn',
      rule: 'R-PL-3',
    });
  });

  it('CF-PL-03 AC-430-3 작품 X 1개 + 작품 Y 2개 → 항목 warn(합산 안 함)', async () => {
    const workY = { title: '검은 정원', creator: null, platform: null, year: null };
    llm.script('copyright_review', [
      {
        ok: output(
          known('plot_sequence', '처형 뒤 7년 전으로 회귀해 약혼을 깨고'),
          { ...known('cast_setup', '몰락 가문 장남 카이엔'), sourceWork: workY },
          { ...known('world_rule', '탑 100층을 오르면'), sourceWork: workY },
        ),
      },
    ]);
    const out = await run(target({ projectId: await newProject() }));
    expect(worksOf(out.extra).map((w) => [w.title, w.verdict])).toEqual([
      ['탑의 서기', 'pass'],
      ['검은 정원', 'warn'],
    ]);
  });

  it('CF-PL-04 R-PL-2 world_rule·cast_setup만 3개 → warn / CF-PL-05 R-PL-4 일치 1개 → pass(note)', async () => {
    llm.script('copyright_review', [
      {
        ok: output(
          known('world_rule', '탑 100층을 오르면'),
          known('cast_setup', '몰락 가문 장남 카이엔'),
          known('world_rule', '소원 하나를 얻는다'),
        ),
      },
      { ok: output(known('unique_device', '북부 대공과 계약한다')) },
    ]);
    const projectId = await newProject();
    const warn = await run(target({ projectId }));
    expect(worksOf(warn.extra)[0]).toMatchObject({ verdict: 'warn', rule: 'R-PL-2' });
    const pass = await run(target({ projectId }));
    expect(worksOf(pass.extra)[0]).toMatchObject({ verdict: 'pass', rule: 'R-PL-4' });
    expect(pass.findings).toEqual([expect.objectContaining({ verdict: 'pass' })]);
  });

  it('AC-430-4 D-91 다른 프로젝트 승인 문서와 일치 4개(self_corpus) → pass, note 4건, sourceRef 변환', async () => {
    const projectId = await newProject();
    const other = await newProject('검은 탑');
    const otherVersion = await addChunk(
      other,
      'arc_structure',
      '몰락한 장남이 탑을 오르며 약혼녀에게 복수한다.',
      0,
    );
    // 기준 미만(유사도 0)·같은 프로젝트 청크는 후보가 아니다
    await addChunk(await newProject('먼 작품'), 'arc_structure', '전혀 다른 이야기.', 1);
    await addChunk(projectId, 'project_brief', '같은 프로젝트의 승인 문서.', 0);

    llm.script('copyright_review', [
      {
        ok: output(
          selfMatch('cast_setup', '몰락 가문 장남 카이엔', 'S1'),
          selfMatch('world_rule', '탑 100층을 오르면', 'S1'),
          selfMatch('plot_sequence', '처형 뒤 7년 전으로 회귀해', 'S1'),
          selfMatch('unique_device', '북부 대공과 계약한다', 'S1'),
          // 근거 불명(입력에 없는 S번호·null)은 버린다(10 5.2.4)
          selfMatch('unique_device', '약혼을 깨고', 'S2'),
          selfMatch('world_rule', '소원 하나를 얻는다', null),
        ),
      },
    ]);
    const out = await run(target({ projectId }));
    expect(out.summary).toBe('기존 작품 0편과 비교 — 차단 0·경고 0 · 자체 생성물 note 4건');
    expect(out.extra?.selfCandidates).toBe(1);
    expect(out.findings).toHaveLength(4);
    expect(out.findings.every((f) => f.verdict === 'pass')).toBe(true);
    expect(out.findings[0]?.comparison).toMatchObject({
      sourceType: 'self_corpus',
      title: '다른 작품 「검은 탑」 ④ v1',
      sourceRef: { projectId: other, versionId: otherVersion, span: { start: 0, end: 26 } },
    });
    const sent = JSON.stringify(llm.calls[0]?.messages);
    expect(sent).toContain(
      '### [자체 생성물 후보 S1]\\n몰락한 장남이 탑을 오르며 약혼녀에게 복수한다.',
    );
    expect(sent).not.toContain(other);
    expect(sent).not.toContain('S2]');
  });

  it('06 FR-430 방법 1: 후보는 유사도 순 최대 5개, 같은 청크는 질의가 여러 개여도 1번', async () => {
    const projectId = await newProject();
    const other = await newProject('다른 작품');
    for (const type of DOCUMENT_TYPES) await addChunk(other, type, `${type} 청크`, 0);
    const found: SelfCorpusCandidate[] = await findSelfCorpusCandidates(db(), {
      ownerId,
      projectId,
      queries: [axis(0), axis(0)],
      minSimilarity: 0.85,
    });
    expect(found).toHaveLength(5);
    expect(new Set(found.map((c) => c.versionId)).size).toBe(5);
    expect(found.every((c) => c.similarity > 0.99 && c.projectId === other)).toBe(true);
    // 다른 소유자에게는 보이지 않는다
    const stranger = await findSelfCorpusCandidates(db(), {
      ownerId: owner.user.id,
      projectId,
      queries: [axis(0)],
      minSimilarity: 0.85,
    });
    expect(stranger.filter((c) => c.projectId === other)).toEqual([]);
  });

  it('10 5.2.6 분할 묶음마다 심사하고 같은 workKey+category+targetQuote는 1건으로 합친다', async () => {
    const section = (title: string) => `## ${title}\n${'가'.repeat(60)}\n`;
    const text = section('하나') + section('둘');
    const quote = '가'.repeat(10);
    llm.script('copyright_review', [
      { ok: output(known('cast_setup', quote), known('world_rule', quote)) },
      { ok: output(known('cast_setup', quote), known('plot_sequence', quote)) },
    ]);
    const out = await run(
      target({
        projectId: await newProject(),
        text,
        settingsSnapshot: { ...target().settingsSnapshot, llmChunkChars: 80 },
      }),
    );
    expect(llm.calls).toHaveLength(2);
    expect(JSON.stringify(llm.calls[1]?.messages)).toContain('묶음 2/2');
    expect(out.findings).toHaveLength(3);
    expect(worksOf(out.extra)[0]).toMatchObject({ matchedNonConventional: 3, rule: 'R-PL-1' });
  });

  it('toPlotMatches: llm_knowledge의 selfCandidateId는 무시하고, self_corpus는 S번호로 sourceRef를 붙인다', () => {
    const candidate: SelfCorpusCandidate = {
      sourceType: 'episode',
      projectId: 'p1',
      projectTitle: '검은 탑',
      versionId: 'v1',
      versionNo: null,
      docType: null,
      episodeNumber: 7,
      chunkStart: 10,
      chunkEnd: 50,
      content: '청크',
      similarity: 0.9,
    };
    const matches = toPlotMatches(
      {
        matches: [
          { ...known('cast_setup', 'a'), selfCandidateId: 'S1' },
          selfMatch('world_rule', 'b', 'S1'),
          selfMatch('world_rule', 'c', 'S5'),
        ],
        notes: [],
      },
      [candidate],
    );
    expect(matches).toHaveLength(2);
    expect(matches[0]).toMatchObject({ sourceType: 'llm_knowledge', sourceRef: null });
    expect(matches[1]?.sourceRef).toEqual({
      projectId: 'p1',
      versionId: 'v1',
      chunkStart: 10,
      chunkEnd: 50,
      label: '다른 작품 「검은 탑」 7화',
    });
  });
});

describe('CF-PL-06·07 적용 여부와 작업 실패', () => {
  const registry = () =>
    createCopyrightItemRegistry([
      ...fakeCopyrightItems().filter((i) => i.itemCode !== 'plot_similarity'),
      item(),
    ]);

  it('CF-PL-06 AC-430-5 ⑥ 검사 → LLM 호출 0회, applicable = false', async () => {
    const outcomes = await runCopyrightItems(target({ subjectKind: 'style_guide' }), {
      registry: registry(),
      signal: new AbortController().signal,
      now,
    });
    expect(outcomes.find((o) => o.itemCode === 'plot_similarity')).toEqual({
      itemCode: 'plot_similarity',
      applicable: false,
    });
    expect(llm.calls).toHaveLength(0);
    expect(embedding.calls).toHaveLength(0);
  });

  const failureOf = async () =>
    drive(
      runCopyrightItems(target({ projectId: await newProject() }), {
        registry: registry(),
        signal: new AbortController().signal,
        now,
      }).catch((e: unknown) => e),
    );

  it('CF-PL-07 EC-CR-04 529×4 → 항목 실패 cause = llm_failed', async () => {
    llm.script('copyright_review', [
      { error: { status: 529 } },
      { error: { status: 529 } },
      { error: { status: 529 } },
      { error: { status: 529 } },
    ]);
    const error = await failureOf();
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'plot_similarity', failureCause: 'llm_failed' });
    expect(llm.calls).toHaveLength(4);
  });

  it('CF-PL-07 EC-CR-05 스키마 위반 3회 → cause = llm_output_invalid', async () => {
    const bad = llmResult({ matches: [{ category: 'other' }], notes: [] });
    llm.script('copyright_review', [{ ok: bad }, { ok: bad }, { ok: bad }]);
    const error = await failureOf();
    expect(error).toMatchObject({ item: 'plot_similarity', failureCause: 'llm_output_invalid' });
  });

  it('CF-PL-07 EC-CR-06 거절 → 항목 실패(보고서 없음)', async () => {
    llm.script('copyright_review', [
      { stopReason: 'refusal', refusalCategory: 'cyber' },
      { stopReason: 'refusal', refusalCategory: 'cyber' },
    ]);
    const error = await failureOf();
    expect(error).toBeInstanceOf(CheckIncompleteError);
    expect(error).toMatchObject({ item: 'plot_similarity' });
  });
});

describe('J5 문서 검사 연결(09 1.6)', () => {
  it('CF-PL-01 J5 ④ block → 보고서 block, items[].extra.works, engine.models plot_similarity', async () => {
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
    const { projectId } = await seedProject({
      ownerId,
      service: createTestProjectService(clock, queue),
    });
    await addVersion(ownerId, projectId, 'project_brief', TEXT, { now: now() });
    await clock.advance(1_000);
    const { jobId } = await checkService.submit(ownerId, projectId, 'project_brief');
    llm.script('copyright_review', [
      {
        ok: output(
          known('cast_setup', '몰락 가문 장남 카이엔과 그를 배신한 약혼녀'),
          known('world_rule', '탑 100층을 오르면 소원 하나를 얻는다'),
          known('unique_device', '북부 대공과 계약한다'),
        ),
      },
    ]);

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
    const pl = report?.items.find((i) => i.itemCode === 'plot_similarity');
    expect(pl).toMatchObject({ applicable: true, verdict: 'block' });
    expect(worksOf(pl?.extra)[0]).toMatchObject({ workKey: '탑의서기', rule: 'R-PL-1' });
    expect(report?.engine.models).toEqual([
      expect.objectContaining({
        itemCode: 'plot_similarity',
        model: 'claude-sonnet-5-5',
        calls: 1,
      }),
    ]);
  });

  function registry() {
    return createCopyrightItemRegistry([
      ...fakeCopyrightItems().filter((i) => i.itemCode !== 'plot_similarity'),
      item(),
    ]);
  }
});
