// J11 `embedding_index`(09 1.11·12.3, 07 5.7, D-100, NFR-802, T-209).
// 문서는 seedApprovedDocs(제출 → J5 fake → 승인)로 만들고, 승인이 등록한 J11 행을 핸들러로 직접 실행한다.
import net from 'node:net';

import type { Job } from 'bullmq';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { documentChunks, jobs } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  createEmbeddingProvider,
  type EmbeddingKind,
  type EmbeddingProvider,
  FakeEmbeddingProvider,
  type LocalE5Runtime,
} from '@/server/adapters/embedding';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  type DocumentApprovalService,
  type DocumentCheckService,
  loadDocumentSummary,
} from '@/server/domain/document';
import { RetryableExternalError } from '@/server/errors';
import { createEmbeddingIndexHandler } from '@/server/jobs/handlers/embedding-index';
import type { JobData } from '@/server/jobs/registry';

import { addVersion, docRow, runDocumentCheck, seedApprovedDocs } from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  type SeededOwner,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger, type MemoryLogger } from '../../helpers/memory-logger';
import { installNetworkGuard, normalizeTarget } from '../../helpers/network-guard';
import { type SpawnedWorker, spawnWorker } from '../../helpers/spawn-worker';

const E5_SMALL = 'Xenova/multilingual-e5-small';

let clock: FakeClock;
let owner: SeededOwner;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;
let spawned: SpawnedWorker | undefined;

const db = () => getDb();

// H1 아래 섹션 3개(H3 포함). `역사`는 600자를 넘어 청크 2개로 나뉜다.
const WORLDBUILDING = [
  '# 세계관 설정',
  '',
  '## 고유명사 사전',
  '| 용어 | 분류 | 설명 | 별칭 |',
  '|---|---|---|---|',
  '| 천마신교 | 조직 | 서역의 거대 교단 | 마교 |',
  '',
  '## 역사',
  `${'가'.repeat(398)}다.`,
  '',
  `${'나'.repeat(398)}다.`,
  '',
  '### 정마대전',
  '백 년 전 정파와 마교가 크게 싸웠다.',
].join('\n');

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

const approveDocs = (projectId: string, contents: Partial<Record<DocumentType, string>> = {}) =>
  seedApprovedDocs(projectId, {
    ownerId,
    clock,
    checkService,
    approvalService,
    upTo: 'worldbuilding',
    contents,
  });

const embeddingJobFor = async (versionId: string | null) => {
  const [row] = await db()
    .select()
    .from(jobs)
    .where(and(eq(jobs.type, 'embedding_index'), eq(jobs.targetId, versionId ?? '')));
  if (row === undefined) throw new Error('embedding_index 작업 행 없음');
  return row;
};

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  return row;
};

const chunksOf = (documentId: string) =>
  db()
    .select()
    .from(documentChunks)
    .where(eq(documentChunks.documentId, documentId))
    .orderBy(asc(documentChunks.chunkIndex));

const runIndex = (
  jobId: string,
  embedding: EmbeddingProvider,
  memory: MemoryLogger = createMemoryLogger(),
  attemptsMade = 0,
) => {
  const handler = createEmbeddingIndexHandler({
    db: db(),
    clock,
    publish: () => Promise.resolve(),
    embedding,
    random: () => 0.5,
  });
  const job = {
    name: 'embedding_index',
    data: { jobId },
    attemptsMade,
  } as unknown as Job<JobData>;
  return handler({ job, logger: memory.logger });
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  owner = await seedOwner();
  ownerId = owner.user.id;
});

afterAll(() => {
  owner.auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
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

afterEach(async () => {
  installNetworkGuard('localhost-only');
  await spawned?.stop();
  spawned = undefined;
});

describe('J11 embedding_index(09 1.11)', () => {
  it('T-209 09 1.11 문서 승인 → J11 → document_chunks(600자 이하·섹션 경로·384차원·승인 버전) 생성, succeeded(indexedRows)', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const doc = await docRow(projectId, 'worldbuilding');
    const job = await embeddingJobFor(doc.approvedVersionId);
    const embedding = new FakeEmbeddingProvider({ model: E5_SMALL });

    await runIndex(job.id, embedding);

    const rows = await chunksOf(doc.id);
    expect(rows.map(({ section, chunkIndex }) => ({ section, chunkIndex }))).toEqual([
      { section: '고유명사 사전', chunkIndex: 0 },
      { section: '역사', chunkIndex: 1 },
      { section: '역사', chunkIndex: 2 },
      { section: '역사 > 정마대전', chunkIndex: 3 },
    ]);
    const cps = Array.from(WORLDBUILDING);
    for (const row of rows) {
      expect(Array.from(row.content).length).toBeLessThanOrEqual(600);
      expect(cps.slice(row.startOffset, row.endOffset).join('')).toBe(row.content);
      expect(row.embedding).toHaveLength(384);
      expect(row).toMatchObject({
        ownerId,
        projectId,
        documentVersionId: doc.approvedVersionId,
        documentType: 'worldbuilding',
        embeddingModel: E5_SMALL,
      });
    }
    // 09 12.3: passage로 한 번에(32개 이하) 보낸다.
    expect(embedding.calls).toEqual([{ texts: rows.map((r) => r.content), kind: 'passage' }]);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'succeeded',
      result: { indexedRows: 4, notes: [] },
    });
  });

  it('T-209 07 5.7 재승인 → 이전 버전 청크를 지우고 새 승인본 청크로 교체, 먼저 등록된 옛 버전 J11은 superseded로 저장 없이 succeeded', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const first = await docRow(projectId, 'worldbuilding');
    const oldJob = await embeddingJobFor(first.approvedVersionId);
    const embedding = new FakeEmbeddingProvider({ model: E5_SMALL });
    await runIndex(oldJob.id, embedding);

    // 새 버전을 승인한다(편집 → 제출 → 검사 → 승인).
    await addVersion(
      ownerId,
      projectId,
      'worldbuilding',
      '# 세계관 설정\n\n## 지리\n낙양은 중원의 고도다.',
      {
        now: new Date(clock.now()),
      },
    );
    await clock.advance(1_000);
    const { jobId: checkJobId } = await checkService.submit(ownerId, projectId, 'worldbuilding');
    await clock.advance(1_000);
    await runDocumentCheck(checkJobId, clock);
    await clock.advance(1_000);
    await approvalService.approve(ownerId, projectId, 'worldbuilding', {});
    const second = await docRow(projectId, 'worldbuilding');
    const newJob = await embeddingJobFor(second.approvedVersionId);

    await runIndex(newJob.id, embedding);
    const rows = await chunksOf(first.id);
    expect(rows.map((r) => [r.section, r.content, r.documentVersionId])).toEqual([
      ['지리', '낙양은 중원의 고도다.', second.approvedVersionId],
    ]);

    // 옛 버전 작업이 늦게 다시 돌아도(재등록 등) 저장하지 않는다.
    await db()
      .update(jobs)
      .set({ status: 'queued', finishedAt: null })
      .where(eq(jobs.id, oldJob.id));
    const callsBefore = embedding.calls.length;
    await runIndex(oldJob.id, embedding);
    expect(embedding.calls).toHaveLength(callsBefore);
    expect(await chunksOf(first.id)).toHaveLength(1);
    expect(await jobRow(oldJob.id)).toMatchObject({
      status: 'succeeded',
      result: { skipped: 'superseded', notes: [] },
    });
  });

  it('T-209 09 5.1 배치 일시 오류는 2회까지 재시도하고 embedding.retry 로그에 원문을 남기지 않는다', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const doc = await docRow(projectId, 'worldbuilding');
    const job = await embeddingJobFor(doc.approvedVersionId);
    const inner = new FakeEmbeddingProvider({ model: E5_SMALL });
    let failures = 2;
    const flaky: EmbeddingProvider = {
      name: inner.name,
      model: inner.model,
      dimensions: inner.dimensions,
      embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal) {
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new RetryableExternalError('http_503', { status: 503 }));
        }
        return inner.embed(texts, kind, signal);
      },
    };
    const memory = createMemoryLogger();

    // 재시도 대기는 FakeClock으로 흘려보낸다. DB 왕복이 실제 시간이라 끝날 때까지 조금씩 진행한다.
    const state = { done: false };
    const running = runIndex(job.id, flaky, memory).finally(() => {
      state.done = true;
    });
    while (!state.done) {
      await clock.advance(10_000);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await running;

    expect(memory.lines('embedding.retry').map((l) => [l.attempt, l.reason])).toEqual([
      [1, 'http_503'],
      [2, 'http_503'],
    ]);
    expect(memory.raw()).not.toContain('천마신교');
    expect(await chunksOf(doc.id)).toHaveLength(4);
    expect(await jobRow(job.id)).toMatchObject({ status: 'succeeded' });
  });

  it('T-209 09 5.2 마지막 시도 전 실패는 예외를 다시 던져 BullMQ 재시도를 받고(상태 running), 마지막 시도 실패는 failed·문서 상태 불변', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const doc = await docRow(projectId, 'worldbuilding');
    const job = await embeddingJobFor(doc.approvedVersionId);
    const broken: EmbeddingProvider = {
      name: 'fake',
      model: E5_SMALL,
      dimensions: 384,
      embed: (texts) => Promise.resolve(texts.map(() => [1, 2, 3])),
    };

    await expect(runIndex(job.id, broken)).rejects.toThrow('임베딩 차원이 384이 아님');
    expect(await jobRow(job.id)).toMatchObject({ status: 'running', attemptsMade: 1 });
    await expect(runIndex(job.id, broken, undefined, 1)).rejects.toThrow();
    await runIndex(job.id, broken, undefined, 2);

    expect(await jobRow(job.id)).toMatchObject({
      status: 'failed',
      attemptsMade: 3,
      error: { code: 'INTERNAL' },
    });
    expect(await chunksOf(doc.id)).toEqual([]);
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('approved');
  });
});

describe('기본 임베딩 구현의 외부 전송 0(NFR-802)', () => {
  it('T-209 NFR-802 EMBEDDING_PROVIDER=local 생성은 외부 연결을 전혀 열지 않는다(deny-all 가드)', async () => {
    installNetworkGuard('deny-all');
    const provider = await createEmbeddingProvider({
      env: {
        EMBEDDING_PROVIDER: 'local',
        EMBEDDING_MODEL: E5_SMALL,
        VOYAGE_API_KEY: undefined,
        MODEL_CACHE_DIR: './.model-cache',
      },
    });
    installNetworkGuard('localhost-only');
    expect(provider).toMatchObject({ name: 'local', model: E5_SMALL, dimensions: 384 });
  });

  it('T-209 NFR-802 local 구현으로 J11 전체를 돌려도 localhost(DB·Redis) 밖으로 나가는 연결이 0건', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const doc = await docRow(projectId, 'worldbuilding');
    const job = await embeddingJobFor(doc.approvedVersionId);
    // 모델 추론은 프로세스 안에서 돈다. 모델 파일 대신 같은 모양을 내는 가짜 추출기를 넣는다.
    const runtime: LocalE5Runtime = {
      loadExtractor: () =>
        Promise.resolve((texts) =>
          Promise.resolve({ tolist: () => texts.map(() => new Array<number>(384).fill(0.05)) }),
        ),
      loadDimensions: () => Promise.resolve(384),
    };
    const provider = await createEmbeddingProvider({
      env: {
        EMBEDDING_PROVIDER: 'local',
        EMBEDDING_MODEL: E5_SMALL,
        VOYAGE_API_KEY: undefined,
        MODEL_CACHE_DIR: './.model-cache',
      },
      localRuntime: runtime,
    });
    const targets: string[] = [];
    const descriptor = Object.getOwnPropertyDescriptor(net.Socket.prototype, 'connect');
    const guarded = descriptor?.value as typeof net.Socket.prototype.connect;
    Object.defineProperty(net.Socket.prototype, 'connect', {
      ...descriptor,
      value: function record(this: net.Socket, ...args: unknown[]) {
        const target = normalizeTarget(args);
        if (target.kind === 'tcp') targets.push(target.host);
        return Reflect.apply(guarded, this, args) as net.Socket;
      },
    });
    try {
      await runIndex(job.id, provider);
    } finally {
      if (descriptor) Object.defineProperty(net.Socket.prototype, 'connect', descriptor);
    }

    expect(targets.filter((host) => !['localhost', '127.0.0.1', '::1'].includes(host))).toEqual([]);
    expect(await chunksOf(doc.id)).toHaveLength(4);
  });
});

describe('워커 시작 시 임베딩 차원 검사(09 12.3)', () => {
  it('T-209 09 12.3 EMBEDDING_MODEL 차원(768)이 pgvector 384와 다르면 worker.error를 남기고 exit 1', async () => {
    spawned = await spawnWorker({
      env: { EMBEDDING_PROVIDER: 'fake', EMBEDDING_MODEL: 'Xenova/multilingual-e5-base' },
    });
    expect(await spawned.exited).toEqual({ code: 1, signal: null });
    const error = spawned.logs.find((line) => line.event === 'worker.error');
    expect(JSON.stringify(error)).toContain('차원 768');
    expect(spawned.logs.some((line) => line.event === 'worker.started')).toBe(false);
  });
});
