// 외부 의존 실패 시 저작권 판정(13 R-EX-CR-1·2·4·9, 14 10.4, 06 FR-402, D-86, T-307).
// 적용 항목 6종 × 실패 원인 8종 매트릭스에서 항목별 대표 3원인(18) + 원인별 대표 1항목(7)을 운영 항목 + fake 어댑터로 돌린다.
// 워커 종료는 tests/integration/chaos/worker-kill.test.ts가 본다. 어느 경우든 보고서·finding 증가 0, 문서는 check_entry,
// 파생 판정 not_checked, 승인은 draft라 409로 거절된다(02 1.3, D-744).
// 외부 호출이 없는 input_filter·text_similarity와, P-CR-QT 공동 호출이라 운영 항목으로는 따로 실패시킬 수 없는
// trademark_person은 그 항목만 테스트 항목으로 바꾼다.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { copyrightFindings, copyrightReports, jobs, projects } from '@/db/schema';
import type { CopyrightItemCode } from '@/db/schema/enums';
import type { JobError } from '@/db/schema/json-types';
import type { CopyrightCheckItem } from '@/server/domain/copyright';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  type DocumentApprovalService,
  type DocumentCheckService,
  getDocumentBoard,
  loadDocumentSummary,
} from '@/server/domain/document';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import type { FakeStep } from '@/server/llm/fake-client';

import {
  type CopyrightSchemaName,
  createRealCopyrightAdapters,
  type RealCopyrightAdapters,
} from '../../helpers/copyright-llm';
import {
  addVersion,
  docRow,
  forceApproved,
  forceStale,
  runRealDocumentCheck,
} from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

const db = () => getDb();

let clock: FakeClock;
let ownerId: string;
let dispose: () => void;
let queue: ReturnType<typeof createMemoryQueue>;
let adapters: RealCopyrightAdapters;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;
let seq = 0;

// 응답을 멈춰 둔 호출(FakeClock을 흘려보내지 않으면 취소·마감 전까지 끝나지 않는다)
const HANG_MS = 3_600_000;
// 작업 마감(09 5.3)까지 남겨 둘 실제 시간. 준비 단계가 끝나고 멈춘 호출에 들어갈 만큼 둔다.
const DEADLINE_LEFT_MS = 1_500;

// 작업 신호가 끊길 때까지 끝나지 않는 항목(작업 마감·취소를 그 항목 실행 중에 맞게 한다)
class HangingItem implements CopyrightCheckItem {
  started = false;
  constructor(readonly itemCode: CopyrightItemCode) {}
  readonly run: CopyrightCheckItem['run'] = (_target, { signal }) => {
    if (signal === undefined) throw new Error('HangingItem은 작업 신호가 필요하다');
    this.started = true;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => {
        reject(signal.reason instanceof Error ? signal.reason : new Error(String(signal.reason)));
      });
    });
  };
}

// 정해 둔 오류로 실패하는 항목
const failingItem = (itemCode: CopyrightItemCode, error: Error): CopyrightCheckItem => ({
  itemCode,
  run: () => Promise.reject(error),
});

// ① 고유명사 시드(제목)가 생기도록 테스트마다 다른 제목을 쓴다(검색 캐시가 섞이지 않게).
async function submitted() {
  seq += 1;
  const { projectId } = await seedProject({
    ownerId,
    input: { title: `검사실패작${String(seq)}호` },
    service: createTestProjectService(clock, queue),
  });
  await addVersion(
    ownerId,
    projectId,
    'project_brief',
    `# 작품 기획서\n\n## 로그라인\n유배된 약사 ${String(seq)}번이 역병 도는 항구를 살린다.`,
    { now: new Date(clock.now()) },
  );
  await clock.advance(1_000);
  const { jobId } = await checkService.submit(ownerId, projectId, 'project_brief');
  await clock.advance(1_000);
  return { projectId, jobId };
}

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  if (row === undefined) throw new Error('job row missing');
  return row;
};

const counts = async () => ({
  reports: await db().$count(copyrightReports),
  findings: await db().$count(copyrightFindings),
});

// R-EX-CR-1·2·4: 보고서·finding 증가 0, 상태 = check_entry, 파생 판정 not_checked, 승인 거절(승인 기록 없음)
async function expectNoReport(
  projectId: string,
  jobId: string,
  before: { reports: number; findings: number },
) {
  expect(await counts()).toEqual(before);
  const doc = await docRow(projectId, 'project_brief');
  expect(doc.status).toBe(doc.checkEntry);
  expect(doc.status).not.toBe('in_review');
  const [project] = await db().select().from(projects).where(eq(projects.id, projectId));
  const board = await getDocumentBoard(ownerId, project!);
  expect(board.documents.find((d) => d.type === 'project_brief')?.verdict).toBe('not_checked');
  await expect(
    approvalService.approve(ownerId, projectId, 'project_brief', {}),
  ).rejects.toMatchObject({ code: 'DOCUMENT_INVALID_TRANSITION' });
  return jobRow(jobId);
}

type Cause = JobError['cause'];

// 외부 호출 실패(FakeClock으로 재시도 대기를 흘려보낸다) → CHECK_INCOMPLETE(item, cause)
async function expectIncomplete(
  setup: (a: RealCopyrightAdapters) => void,
  item: CopyrightItemCode,
  cause: Cause,
  replace: CopyrightCheckItem[] = [],
) {
  const { projectId, jobId } = await submitted();
  const before = await counts();
  setup(adapters);
  await runRealDocumentCheck(jobId, clock, adapters, { replace });
  const job = await expectNoReport(projectId, jobId, before);
  expect(job.status).toBe('failed');
  expect(job.error).toMatchObject({ code: 'CHECK_INCOMPLETE', item, cause });
  expect(job.error!.message).toContain('검사를 끝내지 못했습니다');
}

// 작업 취소(09 5.5): 멈춘 호출 중 취소 요청 → canceled + JOB_CANCELED
async function expectCanceled(
  hang: (a: RealCopyrightAdapters) => () => boolean,
  replace: CopyrightCheckItem[] = [],
) {
  const { projectId, jobId } = await submitted();
  const before = await counts();
  const started = hang(adapters);
  const run = runRealDocumentCheck(jobId, clock, adapters, {
    replace,
    cancelPollMs: 10,
    driveClock: false,
  });
  await expect.poll(started).toBe(true);
  await db()
    .update(jobs)
    .set({ cancelRequestedAt: new Date(clock.now()) })
    .where(eq(jobs.id, jobId));
  await run;
  const job = await expectNoReport(projectId, jobId, before);
  expect(job.status).toBe('canceled');
  expect(job.error?.code).toBe('JOB_CANCELED');
}

// 작업 마감(09 5.3): started_at 기준 마감이 멈춘 호출 중에 지남 → failed + JOB_TIMEOUT
async function expectDeadline(
  hang: (a: RealCopyrightAdapters) => () => boolean,
  replace: CopyrightCheckItem[] = [],
) {
  const { projectId, jobId } = await submitted();
  const before = await counts();
  // 마감 600초 중 DEADLINE_LEFT_MS만 남기고 이미 시작한 행(stall 재실행도 처음 시작 시각을 쓴다, 09 5.4-2)
  await db()
    .update(jobs)
    .set({ startedAt: new Date(clock.now() - 600_000 + DEADLINE_LEFT_MS) })
    .where(eq(jobs.id, jobId));
  const started = hang(adapters);
  await runRealDocumentCheck(jobId, clock, adapters, { replace, driveClock: false });
  expect(started()).toBe(true);
  const job = await expectNoReport(projectId, jobId, before);
  expect(job.status).toBe('failed');
  expect(job.error?.code).toBe('JOB_TIMEOUT');
}

// 그 스키마 호출을 멈춰 두고, 호출이 시작됐는지 알려 준다
const hangLlm = (schema: CopyrightSchemaName) => (a: RealCopyrightAdapters) => {
  a.llm.fail(schema, [{ delayMs: HANG_MS, text: '{}' }]);
  return () => a.llm.calls.some((call) => call.outputSchemaName === schema);
};

const hangSearch = (a: RealCopyrightAdapters) => {
  a.search.script([{ delayMs: HANG_MS, hits: [] }]);
  return () => a.search.calls.length > 0;
};

const hangItem = (code: CopyrightItemCode) => {
  const item = new HangingItem(code);
  return { item, hang: () => () => item.started };
};

// 제목 검색 결과 1건 → 분류(P-CR-PN-C) 호출이 생긴다
const titleHit = (a: RealCopyrightAdapters) =>
  a.search.script([
    { hits: [{ title: '검사실패작', url: 'https://novel.example/x', snippet: '', pageAge: null }] },
  ]);

const times = (n: number, step: FakeStep): FakeStep[] => Array.from({ length: n }, () => step);
const llmExhausted = times(4, { error: { status: 529 } });
const llmRejected: FakeStep[] = [{ error: { status: 400 } }];
const llmStalled = times(4, { stallMs: 600_000 });
const llmRefused = times(2, { stopReason: 'refusal', refusalCategory: 'cyber' });
const llmInvalid = times(3, { text: '{"unexpected":true}' });

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  const owner = await seedOwner({ loginId: 'failure-owner' });
  ownerId = owner.user.id;
  dispose = () => {
    owner.auth.dispose();
  };
});

afterAll(() => {
  dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  adapters = createRealCopyrightAdapters(clock);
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

describe('R-EX-CR-1 항목별 대표 3원인(14 10.4)', () => {
  it('R-EX-CR-1 R-EX-CR-9 EC-CR-01 CHECK_INCOMPLETE: proper_noun 재시도 소진(검색 503×3) → cause search_failed, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.search.script([{ error: 503 }, { error: 503 }, { error: 503 }]),
      'proper_noun',
      'search_failed',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 EC-CR-02 CHECK_INCOMPLETE: proper_noun 호출 타임아웃(검색 60초 무응답×3) → cause timeout, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.search.script(times(3, { delayMs: 61_000 }) as never),
      'proper_noun',
      'timeout',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 CHECK_INCOMPLETE: proper_noun 분류 스키마 위반 3회 → cause llm_output_invalid, 보고서 0', async () => {
    await expectIncomplete(
      (a) => {
        titleHit(a);
        a.llm.fail('ProperNounClassifyOutput', llmInvalid);
      },
      'proper_noun',
      'llm_output_invalid',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 EC-CR-04 CHECK_INCOMPLETE: plot_similarity 재시도 소진(529×4) → cause llm_failed, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('PlotSimilarityOutput', llmExhausted),
      'plot_similarity',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: plot_similarity 비재시도 오류(400) → cause llm_failed, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('PlotSimilarityOutput', llmRejected),
      'plot_similarity',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 EC-CR-06 CHECK_INCOMPLETE: plot_similarity 거절(대체 모델까지) → 보고서 0, 미검사', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('PlotSimilarityOutput', llmRefused),
      'plot_similarity',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: quotation 호출 타임아웃(스트림 무응답) → cause timeout, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('QuotationTrademarkOutput', llmStalled),
      'quotation',
      'timeout',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 EC-CR-05 CHECK_INCOMPLETE: quotation 스키마 위반 3회 → cause llm_output_invalid, 보고서 0', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('QuotationTrademarkOutput', llmInvalid),
      'quotation',
      'llm_output_invalid',
    );
  });

  it('R-EX-CR-1 JOB_CANCELED TD-10: quotation 심사 중 취소 → canceled, 보고서 0', async () => {
    await expectCanceled(hangLlm('QuotationTrademarkOutput'));
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: trademark_person 재시도 소진 → cause llm_failed, 보고서 0', async () => {
    await expectIncomplete(() => undefined, 'trademark_person', 'llm_failed', [
      failingItem('trademark_person', new RetryableExternalError('llm_failed')),
    ]);
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: trademark_person 비재시도 오류 → cause llm_failed, 보고서 0', async () => {
    await expectIncomplete(() => undefined, 'trademark_person', 'llm_failed', [
      failingItem(
        'trademark_person',
        new NonRetryableExternalError('bad_request', { status: 400 }),
      ),
    ]);
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: trademark_person 호출 타임아웃 → cause timeout, 보고서 0', async () => {
    await expectIncomplete(() => undefined, 'trademark_person', 'timeout', [
      failingItem('trademark_person', new RetryableExternalError('timeout')),
    ]);
  });

  it('R-EX-CR-1 JOB_TIMEOUT TD-10: input_filter 실행 중 작업 마감 → failed, 보고서 0', async () => {
    const { item, hang } = hangItem('input_filter');
    await expectDeadline(hang, [item]);
  });

  it('R-EX-CR-1 JOB_CANCELED TD-10: input_filter 실행 중 취소 → canceled, 보고서 0', async () => {
    const { item, hang } = hangItem('input_filter');
    await expectCanceled(hang, [item]);
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: input_filter 비재시도 오류 → 보고서 0', async () => {
    await expectIncomplete(() => undefined, 'input_filter', 'llm_failed', [
      failingItem('input_filter', new NonRetryableExternalError('bad_request', { status: 400 })),
    ]);
  });

  it('R-EX-CR-1 JOB_TIMEOUT TD-10: text_similarity 실행 중 작업 마감 → failed, 보고서 0', async () => {
    const { item, hang } = hangItem('text_similarity');
    await expectDeadline(hang, [item]);
  });

  it('R-EX-CR-1 JOB_CANCELED TD-10: text_similarity 실행 중 취소 → canceled, 보고서 0', async () => {
    const { item, hang } = hangItem('text_similarity');
    await expectCanceled(hang, [item]);
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: text_similarity 비재시도 오류 → 보고서 0', async () => {
    await expectIncomplete(() => undefined, 'text_similarity', 'llm_failed', [
      failingItem('text_similarity', new NonRetryableExternalError('bad_request', { status: 400 })),
    ]);
  });
});

describe('R-EX-CR-1 원인별 대표 1항목(14 10.4, 워커 종료는 chaos/worker-kill)', () => {
  it('R-EX-CR-1 R-EX-CR-9 CHECK_INCOMPLETE: 재시도 소진 — quotation 529×4 → cause llm_failed', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('QuotationTrademarkOutput', llmExhausted),
      'quotation',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 CHECK_INCOMPLETE: 비재시도 — proper_noun 분류 400 → cause llm_failed', async () => {
    await expectIncomplete(
      (a) => {
        titleHit(a);
        a.llm.fail('ProperNounClassifyOutput', llmRejected);
      },
      'proper_noun',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 GWT-402-3 CHECK_INCOMPLETE: 호출 타임아웃 — plot_similarity 스트림 무응답 → cause timeout', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('PlotSimilarityOutput', llmStalled),
      'plot_similarity',
      'timeout',
    );
  });

  it('R-EX-CR-1 JOB_TIMEOUT: 작업 마감 — plot_similarity 심사 중 → failed, 보고서 0', async () => {
    await expectDeadline(hangLlm('PlotSimilarityOutput'));
  });

  it('R-EX-CR-1 EC-CR-06 CHECK_INCOMPLETE: 거절 — quotation 대체 모델까지 거절 → 보고서 0, 미검사', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('QuotationTrademarkOutput', llmRefused),
      'quotation',
      'llm_failed',
    );
  });

  it('R-EX-CR-1 R-EX-CR-9 CHECK_INCOMPLETE: 스키마 위반 3회 — plot_similarity → cause llm_output_invalid', async () => {
    await expectIncomplete(
      (a) => a.llm.fail('PlotSimilarityOutput', llmInvalid),
      'plot_similarity',
      'llm_output_invalid',
    );
  });

  it('R-EX-CR-1 JOB_CANCELED: 취소 — proper_noun 웹 검색 중 → canceled, 보고서 0', async () => {
    await expectCanceled(hangSearch);
  });
});

describe('R-EX-CR-9 jobs.error.cause 5종(09 5.8, 06 FR-402)', () => {
  it('R-EX-CR-9 CHECK_INCOMPLETE: 외부 호출이 스스로 끊김(reason canceled) → cause canceled, 문구에 항목명', async () => {
    const { projectId, jobId } = await submitted();
    const before = await counts();
    await runRealDocumentCheck(jobId, clock, adapters, {
      replace: [failingItem('trademark_person', new NonRetryableExternalError('canceled'))],
    });
    const job = await expectNoReport(projectId, jobId, before);
    expect(job.error).toEqual({
      code: 'CHECK_INCOMPLETE',
      item: 'trademark_person',
      cause: 'canceled',
      message: '검사를 끝내지 못했습니다(상표·실존 인물). 다시 검사하세요.',
    });
  });
});

describe('R-EX-CR-4 상태 복구(02 8장 TD-10)', () => {
  it('R-EX-CR-4 TD-07 TD-10 CHECK_INCOMPLETE: stale 재확인 검사 실패 → stale로 복귀(in_review 아님), 보고서 0', async () => {
    const { projectId, jobId: firstJobId } = await submitted();
    await runRealDocumentCheck(firstJobId, clock, adapters);
    await forceApproved(projectId, 'project_brief');
    await forceStale(projectId, 'project_brief', 'project_brief');
    await clock.advance(1_000);
    const { jobId } = await checkService.reconfirm(ownerId, projectId, 'project_brief');
    await clock.advance(1_000);
    const before = await counts();
    adapters.llm.fail('PlotSimilarityOutput', llmExhausted);
    await runRealDocumentCheck(jobId, clock, adapters);

    expect(await counts()).toEqual(before);
    const doc = await docRow(projectId, 'project_brief');
    expect(doc.checkEntry).toBe('stale');
    expect(doc.status).toBe('stale');
    expect((await jobRow(jobId)).error).toMatchObject({
      code: 'CHECK_INCOMPLETE',
      item: 'plot_similarity',
    });
  });

  it('R-EX-CR-4 TD-10 CHECK_INCOMPLETE: draft 제출 검사 실패 → draft로 복귀(in_review 아님)', async () => {
    const { projectId, jobId } = await submitted();
    adapters.llm.fail('QuotationTrademarkOutput', llmExhausted);
    await runRealDocumentCheck(jobId, clock, adapters);
    const doc = await docRow(projectId, 'project_brief');
    expect([doc.checkEntry, doc.status]).toEqual(['draft', 'draft']);
  });
});
