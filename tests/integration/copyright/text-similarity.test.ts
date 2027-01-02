// J5 `text_similarity` 항목의 SQL 경로(14 8.1 CF-TX ★ 행, 06 FR-440·FR-441, 09 3.4, D-129, T-305 B).
// 회차 확정 작업(T-407) 전이라 확정 회차는 DB 제약을 지키는 직접 쓰기로 만들고(D-716과 같은 예외), 색인은 replaceTextIndex로 넣는다.
// 문서 출처는 seedApprovedDocs(제출 → J5 fake → 승인)가 등록한 J10 행을 핸들러로 실행해 만든다.
import type { Job } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import {
  copyrightReports,
  episodeBeatsVersions,
  episodes,
  episodeVersions,
  jobs,
  projects,
  users,
} from '@/db/schema';
import type { CopyrightTargetType } from '@/db/schema/enums';
import type { LengthResult } from '@/db/schema/json-types';
import {
  buildTextShingles,
  createCopyrightItemRegistry,
  type CopyrightTarget,
  createTextSimilarityItem,
  replaceTextIndex,
  TEXT_INDEX_WAIT_MS,
  type TextSimilarityExtra,
} from '@/server/domain/copyright';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  type DocumentApprovalService,
  type DocumentCheckService,
  loadDocumentSummary,
} from '@/server/domain/document';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import { createTextIndexHandler } from '@/server/jobs/handlers/text-index';
import type { JobData } from '@/server/jobs/registry';

import { addVersion, docRow, seedApprovedDocs, sha256 } from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  type SeededOwner,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { fakeCopyrightEngine, fakeCopyrightItems } from '../../helpers/fake-copyright';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger, type MemoryLogger } from '../../helpers/memory-logger';

let clock: FakeClock;
let owner: SeededOwner;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;
let log: MemoryLogger;

const db = () => getDb();

// 공백·문장부호 없는 창작 문장 161자(단위 테스트와 같은 구성). 20자 창이 한 번씩만 나온다.
const POOL = Array.from(
  '그날밤바람이거세게불어오자검은옷을입은사내가성문앞에멈춰서서오래된칼자루를천천히움켜쥐었다' +
    '하늘에는별하나보이지않았고멀리서종소리만희미하게울려퍼졌다사내는숨을고르며지난십년동안' +
    '잊으려애썼던얼굴들을하나씩떠올렸다스승의마지막당부와불타던마을의비명소리가아직도귓가에' +
    '선명했다그는이번에야말로모든빚을갚겠노라다짐하며성문을밀었다',
);
const common = (length: number, from = 0) => POOL.slice(from, from + length).join('');
const targetText = (middle: string) => `어느날 ${middle} 라고했다`;
const sourceText = (middle: string) => `옛날옛적 ${middle} 였다`;

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

const LENGTH_RESULT = (chars: number): LengthResult => ({
  charCount: chars,
  targetMin: 0,
  targetMax: 100_000,
  tolerance: 0,
  allowedMin: 0,
  allowedMax: 100_000,
  status: 'within',
  inTarget: true,
  deltaToAllowed: 0,
  segmentCharCounts: [chars],
  adjustmentFailed: false,
});

// pending 회차 행(seedProject가 만든 number 행)에 본문 버전 1개를 달아 locked(확정본) 또는 discarded로 만든다.
// locked 회차는 폐기할 수 없으므로(episodes_locked_guard) discarded는 확정 전 회차가 폐기된 경우다.
async function lockEpisode(
  projectId: string,
  number: number,
  body: string,
  status: 'locked' | 'discarded' = 'locked',
) {
  const [episode] = await db()
    .select()
    .from(episodes)
    .where(and(eq(episodes.projectId, projectId), eq(episodes.number, number)));
  if (episode === undefined) throw new Error(`${String(number)}화 행 없음`);
  const now = new Date(clock.now());
  const beatsVersionId = uuidv7();
  const versionId = uuidv7();
  await db()
    .insert(episodeBeatsVersions)
    .values({
      id: beatsVersionId,
      ownerId,
      projectId,
      episodeId: episode.id,
      versionNo: 1,
      beats: [{ index: 1, purpose: '도입', characters: [], summary: '사내가 성문에 선다' }],
      beatCount: 1,
      contentHash: sha256(`beats-${versionId}`),
      createdBy: 'human',
      source: 'human_edit',
      createdAt: now,
    });
  await db()
    .insert(episodeVersions)
    .values({
      id: versionId,
      ownerId,
      projectId,
      episodeId: episode.id,
      versionNo: 1,
      beatsVersionId,
      segments: [body],
      body,
      contentHash: sha256(body),
      charCount: Array.from(body).length,
      segmentCharCounts: [Array.from(body).length],
      lengthResult: LENGTH_RESULT(Array.from(body).length),
      createdBy: 'human',
      source: 'human_edit',
      createdAt: now,
    });
  await db()
    .update(episodes)
    .set({
      status,
      currentBeatsVersionId: beatsVersionId,
      currentVersionId: versionId,
      ...(status === 'locked'
        ? { lockedVersionId: versionId, lockedAt: now }
        : { discardedAt: now }),
      updatedAt: now,
    })
    .where(eq(episodes.id, episode.id));
  return { episodeId: episode.id, versionId };
}

// 확정 회차 + J10 색인(09 1.11 결과와 같은 행).
async function indexedEpisode(
  projectId: string,
  number: number,
  body: string,
  status: 'locked' | 'discarded' = 'locked',
) {
  const locked = await lockEpisode(projectId, number, body, status);
  await db().transaction((tx) =>
    replaceTextIndex(tx, {
      ownerId,
      projectId,
      sourceType: 'episode',
      sourceId: locked.episodeId,
      versionId: locked.versionId,
      shingles: buildTextShingles(body, 'episode'),
      now: new Date(clock.now()),
    }),
  );
  return locked;
}

const runIndex = (jobId: string) => {
  const handler = createTextIndexHandler({ db: db(), clock, publish: () => Promise.resolve() });
  const job = { name: 'text_index', data: { jobId }, attemptsMade: 0 } as unknown as Job<JobData>;
  return handler({ job, logger: createMemoryLogger().logger });
};

const queuedTextIndexJobs = () =>
  db()
    .select()
    .from(jobs)
    .where(
      and(
        eq(jobs.ownerId, ownerId),
        eq(jobs.type, 'text_index'),
        inArray(jobs.status, ['queued', 'running']),
      ),
    );

async function runQueuedIndexes() {
  for (const row of await queuedTextIndexJobs()) await runIndex(row.id);
}

// 다른 프로젝트 승인 문서 ②(J10까지 실행).
async function approvedWorldbuilding(content: string, { index = true } = {}) {
  const projectId = await seed();
  await seedApprovedDocs(projectId, {
    ownerId,
    clock,
    checkService,
    approvalService,
    upTo: 'worldbuilding',
    contents: { worldbuilding: content },
  });
  if (index) await runQueuedIndexes();
  return { projectId, doc: await docRow(projectId, 'worldbuilding') };
}

const target = (
  projectId: string,
  text: string,
  overrides: Partial<CopyrightTarget> = {},
): CopyrightTarget => {
  const targetType: CopyrightTargetType = overrides.targetType ?? 'episode';
  const versionId = uuidv7();
  return {
    ownerId,
    projectId,
    targetType,
    targetId: uuidv7(),
    versionId,
    versionNo: 1,
    subjectKind: targetType === 'episode' ? 'episode' : 'worldbuilding',
    episodeNumber: targetType === 'episode' ? 9 : null,
    text,
    contentHash: sha256(text),
    authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
    versionSource: 'ai_generate',
    inputFilterResult: null,
    properNounSeeds: null,
    genreTemplate: 'fantasy',
    genreTemplateVersion: 'fantasy@1',
    excludeSourceVersionIds: [versionId],
    settingsSnapshot: {
      textWarnChars: 20,
      textBlockChars: 50,
      properNounMaxSearch: 30,
      searchCacheDays: 30,
      selfSimilarityMin: 0.85,
      llmChunkChars: 40_000,
    },
    ...overrides,
  };
};

const item = () => createTextSimilarityItem({ db: db(), clock, logger: log.logger });

const runItem = (t: CopyrightTarget) => item().run(t, { now: () => new Date(clock.now()) });

// 색인 대기(2초 폴링)를 FakeClock으로 진행한다. 폴링 사이 DB 조회는 실제 I/O라 대기 등록을 기다린다.
async function drive<T>(promise: Promise<T>, onTick?: (elapsedMs: number) => Promise<void>) {
  const state = { done: false };
  const tracked = promise.finally(() => {
    state.done = true;
  });
  const startedAt = clock.now();
  while (!state.done) {
    if (clock.pendingCount > 0) {
      await clock.advance(2_000);
      await onTick?.(clock.now() - startedAt);
    } else {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
  }
  return tracked;
}

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 5, 0));
  owner = await seedOwner();
});

afterAll(() => {
  owner.auth.dispose();
});

// 테스트마다 새 소유자를 둬 코퍼스(같은 소유자의 text_shingles)와 활성 J10이 서로 섞이지 않게 한다.
beforeEach(async () => {
  ownerId = uuidv7();
  await db()
    .insert(users)
    .values({ id: ownerId, loginId: `tx-${ownerId}`, passwordHash: 'x' });
  queue = createMemoryQueue();
  log = createMemoryLogger();
  const publish = () => Promise.resolve();
  const logger = createMemoryLogger().logger;
  checkService = createDocumentCheckService({
    db: db(),
    queue,
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
    properNounMaxSearch: 30,
    searchCacheDays: 30,
  });
  approvalService = createDocumentApprovalService({ db: db(), queue, clock, logger, publish });
});

describe('CF-TX SQL 경로(14 8.1 ★ 행, W=20·B=50)', () => {
  it('CF-TX-01 R-TX-4 다른 프로젝트 확정 회차와 19자 일치 → finding 0', async () => {
    const other = await seed();
    await indexedEpisode(other, 1, sourceText(common(19)));
    const out = await runItem(target(await seed(), targetText(common(19))));
    expect(out.findings).toEqual([]);
  });

  it.each([
    ['CF-TX-02', 20, 'warn', 'R-TX-3'],
    ['CF-TX-04', 49, 'warn', 'R-TX-3'],
    ['CF-TX-05', 50, 'block', 'R-TX-1'],
  ] as const)(
    '%s 다른 프로젝트 확정 회차와 %i자 일치 → %s(%s), details.source는 출처 회차·원문 구간',
    async (_id, length, verdict, rule) => {
      const other = await seed();
      const source = await indexedEpisode(other, 1, sourceText(common(length, 30)));
      const out = await runItem(target(await seed(), targetText(common(length, 30))));
      expect(out.findings).toHaveLength(1);
      const [finding] = out.findings;
      expect(finding).toMatchObject({
        verdict,
        section: null,
        excerpt: common(length, 30),
        details: {
          matchLength: length,
          rule,
          sameProject: false,
          otherSources: 0,
          source: {
            sourceType: 'self_corpus',
            projectId: other,
            targetType: 'episode',
            episodeNumber: 1,
            versionId: source.versionId,
            versionNo: 1,
            excerpt: common(length, 30),
          },
        },
      });
      expect(finding?.evidence).toContain(`연속 ${String(length)}자 일치`);
    },
  );

  it('CF-TX-07 R-TX-1 다른 프로젝트 승인 문서 ② 50자 → block, 문서 검사 section은 H2 제목', async () => {
    const { projectId, doc } = await approvedWorldbuilding(
      `# 세계관 설정\n\n## 전설\n${sourceText(common(50, 60))}`,
    );
    const text = `# 세계관 설정\n\n## 역사\n${targetText(common(50, 60))}`;
    const out = await runItem(target(await seed(), text, { targetType: 'document' }));
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      verdict: 'block',
      section: '역사',
      details: {
        rule: 'R-TX-1',
        source: {
          projectId,
          targetType: 'document',
          docType: 'worldbuilding',
          versionId: doc.approvedVersionId,
        },
      },
    });
  });

  it('CF-TX-08 R-TX-2 같은 프로젝트 직전 확정 회차와 120자 → warn, sameProject = true', async () => {
    const projectId = await seed();
    await indexedEpisode(projectId, 1, sourceText(common(120)));
    const out = await runItem(target(projectId, targetText(common(120))));
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      verdict: 'warn',
      details: { rule: 'R-TX-2', matchLength: 120, sameProject: true },
    });
  });

  it('CF-TX-10 FR-440 띄어쓰기·전각·곡선 따옴표만 다른 표기 → 정규화 후 50자 연속, block', async () => {
    const other = await seed();
    await indexedEpisode(other, 1, sourceText(`"${common(23, 100)}! ${common(24, 123)}"`));
    const spaced = `“${common(12, 100)} ${common(11, 112)}！${common(24, 123)}”`;
    const out = await runItem(target(await seed(), targetText(spaced)));
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({ verdict: 'block', details: { matchLength: 50 } });
  });

  it('CF-TX-19 FR-440 discarded 회차·승인된 적 없는 문서 버전 → finding 0(코퍼스 제외)', async () => {
    const other = await seed();
    // 색인 행이 남아 있어도(지연된 정리) discarded 회차는 출처 원문 조회에서 빠진다.
    await indexedEpisode(other, 1, sourceText(common(60)), 'discarded');
    const now = new Date(clock.now());
    const draftProject = await seed();
    await addVersion(ownerId, draftProject, 'project_brief', sourceText(common(60, 80)), { now });

    const out = await runItem(target(await seed(), `${targetText(common(60))}${common(60, 80)}`));
    expect(out.findings).toEqual([]);
  });

  it('CF-TX-20 FR-440 보관된 다른 프로젝트의 확정 회차 50자 → block(보관도 포함)', async () => {
    const other = await seed();
    await indexedEpisode(other, 1, sourceText(common(50, 40)));
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, other));
    const out = await runItem(target(await seed(), targetText(common(50, 40))));
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({
      verdict: 'block',
      details: { source: { projectId: other } },
    });
  });

  it('FR-441 extra: thresholds·corpus(비교 범위 안의 색인 규모)·corpusPendingSourceIds []', async () => {
    const other = await seed();
    await indexedEpisode(other, 1, sourceText(common(30)));
    const out = await runItem(target(await seed(), targetText(common(10))));
    const extra = out.extra as unknown as TextSimilarityExtra;
    expect(extra.thresholds).toEqual({ warn: 20, block: 50 });
    expect(extra.corpusPendingSourceIds).toEqual([]);
    expect(extra.corpus.episodes).toBeGreaterThanOrEqual(1);
    expect(extra.corpus.shingleRows).toBeGreaterThan(0);
    expect(extra.corpus.indexedUntil).not.toBeNull();
    expect(out.model).toBeNull();
  });
});

describe('CF-TX-21 색인 대기(09 3.4, D-129, EC-CR-19)', () => {
  it('CF-TX-21 EC-CR-19 활성 J10이 120초 뒤에도 남음 → 색인 전 출처는 빼고 계산, corpusPendingSourceIds·copyright.corpus_pending warn', async () => {
    const text = `# 세계관 설정\n\n## 전설\n${sourceText(common(60, 90))}`;
    const { doc } = await approvedWorldbuilding(text, { index: false });
    const pendingIds = (await queuedTextIndexJobs()).map((row) => row.targetId).sort();
    expect(pendingIds).toContain(doc.approvedVersionId);
    const startedAt = clock.now();

    const out = await drive(runItem(target(await seed(), targetText(common(60, 90)))));

    expect(clock.now() - startedAt).toBe(TEXT_INDEX_WAIT_MS);
    expect(out.findings).toEqual([]);
    expect((out.extra as unknown as TextSimilarityExtra).corpusPendingSourceIds).toEqual(
      pendingIds,
    );
    const [warned] = log.lines('copyright.corpus_pending');
    expect(warned).toMatchObject({
      level: 40,
      ownerId,
      pendingSourceCount: pendingIds.length,
      waitedMs: TEXT_INDEX_WAIT_MS,
    });
    expect(log.raw()).not.toContain(common(60, 90));
  });

  it('CF-TX-21 09 3.4 대기 중 J10이 끝남 → 새 색인까지 비교해 block, corpusPendingSourceIds [], 경고 없음', async () => {
    const text = `# 세계관 설정\n\n## 전설\n${sourceText(common(60, 90))}`;
    await approvedWorldbuilding(text, { index: false });
    let indexed = false;

    const out = await drive(
      runItem(target(await seed(), targetText(common(60, 90)))),
      async (elapsed) => {
        if (!indexed && elapsed >= 10_000) {
          indexed = true;
          await runQueuedIndexes();
        }
      },
    );

    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]?.verdict).toBe('block');
    expect((out.extra as unknown as TextSimilarityExtra).corpusPendingSourceIds).toEqual([]);
    expect(log.lines('copyright.corpus_pending')).toEqual([]);
  });
});

describe('J5 핸들러 연결(09 1.6, 06 FR-470 corpusSnapshot)', () => {
  it('FR-441 문서 제출 → J5(text_similarity 운영 항목) → 보고서 block·corpus_snapshot, settingsSnapshot 기준값 사용', async () => {
    await approvedWorldbuilding(`# 세계관 설정\n\n## 전설\n${sourceText(common(55, 20))}`);
    const projectId = await seed();
    await seedApprovedDocs(projectId, {
      ownerId,
      clock,
      checkService,
      approvalService,
      upTo: 'project_brief',
      // 다른 프로젝트 ①(기본 본문)이 이미 색인돼 있어 같은 본문이면 운영 text_similarity가 warn을 낸다.
      contents: { project_brief: '# 작품 기획서\n\n## 로그라인\n눈먼 궁수가 변방 성채를 지킨다.' },
    });
    await runQueuedIndexes();
    await addVersion(
      ownerId,
      projectId,
      'worldbuilding',
      `# 세계관 설정\n\n## 역사\n${targetText(common(55, 20))}`,
      { now: new Date(clock.now()) },
    );
    await clock.advance(1_000);
    const { jobId } = await checkService.submit(ownerId, projectId, 'worldbuilding');

    const engine = fakeCopyrightEngine();
    const handler = createCopyrightCheckHandler({
      db: db(),
      clock,
      publish: () => Promise.resolve(),
      registry: createCopyrightItemRegistry([
        ...fakeCopyrightItems().filter((i) => i.itemCode !== 'text_similarity'),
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
    expect(jobRow?.result).not.toHaveProperty('corpusPendingSourceIds');
    const [report] = await db()
      .select()
      .from(copyrightReports)
      .where(eq(copyrightReports.jobId, jobId));
    expect(report?.verdict).toBe('block');
    expect(report?.corpusSnapshot.documents).toBeGreaterThanOrEqual(1);
    expect(report?.corpusSnapshot.shingleRows).toBeGreaterThan(0);
    expect(report?.settingsSnapshot).toMatchObject({ textWarnChars: 20, textBlockChars: 50 });
  });
});
