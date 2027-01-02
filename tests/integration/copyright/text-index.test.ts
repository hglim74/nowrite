// J10 `text_index`(09 1.11, 07 5.21·5.22, 06 FR-440, D-84·D-99, T-305).
// 문서는 seedApprovedDocs(제출 → J5 운영 항목 + fake 어댑터 → 승인)로 만들고, 승인이 등록한 J10 행을 핸들러로 직접 실행한다.
import type { Job } from 'bullmq';
import { and, asc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { jobs, textIndexSources, textShingles, users } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { buildTextShingles, NORMALIZER_VERSION } from '@/server/domain/copyright';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  type DocumentApprovalService,
  type DocumentCheckService,
  loadDocumentSummary,
} from '@/server/domain/document';
import { createTextIndexHandler } from '@/server/jobs/handlers/text-index';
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
import { createMemoryLogger } from '../../helpers/memory-logger';

let clock: FakeClock;
let owner: SeededOwner;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;

const db = () => getDb();

const WORLDBUILDING = [
  '# 세계관 설정',
  '',
  '## 역사',
  '백 년 전 정파와 마교가 크게 싸웠고, 그 뒤로 강호는 긴 휴전에 들어갔다.',
  '',
  '| 용어 | 설명 |',
  '|---|---|',
  '| 천마신교 | 서역의 거대 교단 |',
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

const textJobFor = async (versionId: string | null) => {
  const [row] = await db()
    .select()
    .from(jobs)
    .where(and(eq(jobs.type, 'text_index'), eq(jobs.targetId, versionId ?? '')));
  if (row === undefined) throw new Error('text_index 작업 행 없음');
  return row;
};

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  return row;
};

const sourcesOf = (documentId: string) =>
  db().select().from(textIndexSources).where(eq(textIndexSources.documentId, documentId));

const shinglesOf = (versionId: string | null) =>
  db()
    .select()
    .from(textShingles)
    .where(eq(textShingles.sourceVersionId, versionId ?? ''))
    .orderBy(asc(textShingles.normalizedOffset));

const runIndex = (jobId: string) => {
  const handler = createTextIndexHandler({ db: db(), clock, publish: () => Promise.resolve() });
  const job = { name: 'text_index', data: { jobId }, attemptsMade: 0 } as unknown as Job<JobData>;
  return handler({ job, logger: createMemoryLogger().logger });
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  owner = await seedOwner();
});

afterAll(() => {
  owner.auth.dispose();
});

// 테스트마다 새 소유자를 둬 코퍼스(같은 소유자의 text_shingles)가 섞이지 않게 한다. 앞 테스트가 색인한 같은 본문이
// 다음 테스트의 J5(운영 text_similarity)에서 일치로 잡히기 때문이다.
beforeEach(async () => {
  ownerId = uuidv7();
  await db()
    .insert(users)
    .values({ id: ownerId, loginId: `ti-${ownerId}`, passwordHash: 'x' });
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

describe('J10 text_index(09 1.11)', () => {
  it('T-305 FR-440 문서 승인 → J10 → text_index_sources 1행·정규화 20자 shingle(xxHash64 signed) 저장, succeeded(indexedRows)', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const doc = await docRow(projectId, 'worldbuilding');
    const job = await textJobFor(doc.approvedVersionId);

    await runIndex(job.id);

    const expected = buildTextShingles(WORLDBUILDING, 'document');
    expect(expected.length).toBeGreaterThan(0);
    const rows = await shinglesOf(doc.approvedVersionId);
    expect(rows.map((r) => [r.normalizedOffset, r.hash])).toEqual(
      expected.map((s) => [s.offset, s.hash]),
    );
    expect(rows[0]).toMatchObject({ ownerId, projectId, sourceType: 'document' });
    expect(await sourcesOf(doc.id)).toEqual([
      expect.objectContaining({
        sourceVersionId: doc.approvedVersionId,
        projectId,
        sourceType: 'document',
        episodeId: null,
        shingleCount: expected.length,
        normalizerVersion: NORMALIZER_VERSION,
      }),
    ]);
    expect(await jobRow(job.id)).toMatchObject({
      status: 'succeeded',
      result: { indexedRows: expected.length, notes: [] },
    });
  });

  it('T-305 07 5.21 재승인 → 이전 버전 색인을 지우고 새 승인본으로 교체, 옛 버전 J10은 superseded로 저장 없이 succeeded', async () => {
    const projectId = await seed();
    await approveDocs(projectId, { worldbuilding: WORLDBUILDING });
    const first = await docRow(projectId, 'worldbuilding');
    const oldJob = await textJobFor(first.approvedVersionId);
    await runIndex(oldJob.id);

    const next = '# 세계관 설정\n\n## 지리\n낙양은 중원의 고도이며 황하 남쪽 평원에 자리 잡았다.';
    await addVersion(ownerId, projectId, 'worldbuilding', next, { now: new Date(clock.now()) });
    await clock.advance(1_000);
    const { jobId: checkJobId } = await checkService.submit(ownerId, projectId, 'worldbuilding');
    await clock.advance(1_000);
    await runDocumentCheck(checkJobId, clock);
    await clock.advance(1_000);
    await approvalService.approve(ownerId, projectId, 'worldbuilding', {});
    const second = await docRow(projectId, 'worldbuilding');
    await runIndex((await textJobFor(second.approvedVersionId)).id);

    expect((await sourcesOf(first.id)).map((r) => r.sourceVersionId)).toEqual([
      second.approvedVersionId,
    ]);
    expect(await shinglesOf(first.approvedVersionId)).toEqual([]);
    expect(await shinglesOf(second.approvedVersionId)).toHaveLength(
      buildTextShingles(next, 'document').length,
    );

    // 옛 버전 작업이 늦게 다시 돌아도 저장하지 않는다.
    await db()
      .update(jobs)
      .set({ status: 'queued', finishedAt: null })
      .where(eq(jobs.id, oldJob.id));
    await runIndex(oldJob.id);
    expect(await shinglesOf(first.approvedVersionId)).toEqual([]);
    expect(await jobRow(oldJob.id)).toMatchObject({
      status: 'succeeded',
      result: { skipped: 'superseded', notes: [] },
    });
  });
});
