// 입력 필터 J7 핸들러·생성 작업 첫 단계·미리보기 API(14 8.2 CF-IF, 06 FR-410·411, 09 1.8, 08 P-07·P-08, T-301).
// LLM은 FakeLlmClient만 쓴다(14 1.1-1). P-IF 응답은 script('input_filter')로 넣고, 없으면 발견 0건 고정 응답이다.
import type { Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as previewPost } from '@/app/api/input-filter/preview/route';
import { PUT as dismissalPut } from '@/app/api/projects/[projectId]/input-filter/dismissal/route';
import { POST as projectPreviewPost } from '@/app/api/projects/[projectId]/input-filter/preview/route';
import { GET as projectGet } from '@/app/api/projects/[projectId]/route';
import { getDb } from '@/db/client';
import {
  copyrightFindings,
  copyrightReports,
  documentVersions,
  jobs,
  projects,
  users,
} from '@/db/schema';
import { PROMPT_VERSION } from '@/server/llm';
import type { FakeLlmClient } from '@/server/llm/fake-client';
import { createInputFilterHandler } from '@/server/jobs/handlers/input-filter';
import type { JobData } from '@/server/jobs/registry';

import type { TestAuth } from '../../helpers/auth';
import {
  createDocumentLlm,
  enqueueDocumentGeneration,
  generationCalls,
  runDocumentGeneration,
} from '../../helpers/documents';
import {
  createMemoryQueue,
  createTestProjectService,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { testLlmEnv } from '../../helpers/fake-llm';
import { createMemoryLogger } from '../../helpers/memory-logger';
import { PROJECT_BRIEF } from '../../unit/document/structure/fixtures';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';
const db = () => getDb();

let auth: TestAuth;
let cookie: string;
let clock: FakeClock;
let ownerId: string;
let llm: FakeLlmClient;

const TEST_ENGINE = {
  appVersion: '0.1.0-test',
  webSearch: { provider: 'fake', toolVersion: 'web_search_20260209' },
  embedding: { provider: 'fake', model: 'intfloat/multilingual-e5-small' },
  lexiconVersion: 'test',
  normalizerVersion: 'test',
};

const l2 = (findings: unknown[]) => ({ text: JSON.stringify({ findings, notes: [] }) });

const seed = (input: Record<string, unknown>) =>
  seedProject({
    ownerId,
    input: { totalEpisodes: 10, ...input },
    service: createTestProjectService(clock, createMemoryQueue()),
  });

// 작업이 끝날 때까지 가짜 시계를 돌린다. 재시도 대기 전 DB 왕복이 매크로태스크 한 번보다 길어
// runAll 한 번으로는 대기가 등록되기 전에 끝나므로, 끝날 때까지 실제 시간을 조금씩 양보하며 다시 돈다.
async function driveClock(done: Promise<unknown>) {
  const state = { settled: false };
  const watched = done.finally(() => {
    state.settled = true;
  });
  while (!state.settled) {
    await clock.runAll();
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await watched;
}

// J7을 핸들러로 직접 실행한다. 재시도 대기는 가짜 시계를 끝까지 돌려 푼다.
async function runJ7(jobId: string) {
  const handler = createInputFilterHandler({
    db: db(),
    clock,
    publish: () => Promise.resolve(),
    llm,
    routingEnv: testLlmEnv(),
    checkSettings: { properNounMaxSearch: 30, searchCacheDays: 30 },
    engineBase: TEST_ENGINE,
    random: () => 0.5,
  });
  const job = { name: 'input_filter', data: { jobId }, attemptsMade: 0 } as unknown as Job<JobData>;
  await driveClock(handler({ job, logger: createMemoryLogger().logger }));
}

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  if (row === undefined) throw new Error('no job');
  return row;
};

const projectInputReports = (projectId: string) =>
  db()
    .select()
    .from(copyrightReports)
    .where(
      and(
        eq(copyrightReports.projectId, projectId),
        eq(copyrightReports.targetType, 'project_input'),
      ),
    );

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 2, 3, 0));
  const owner = await seedOwner({ loginId: 'input-filter-owner' });
  auth = owner.auth;
  cookie = owner.cookie;
  ownerId = owner.user.id;
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  llm = createDocumentLlm(clock);
});

describe('J7 input_filter(09 1.8, 06 FR-411)', () => {
  it('CF-IF-01 GWT-410-1: 기획 메모 "나 혼자만 레벨업처럼 써줘" → project_input 보고서 warn, input_filter만 적용, l1_lexicon 1건', async () => {
    const { projectId, inputFilterJobId } = await seed({ ideaMemo: '나 혼자만 레벨업처럼 써줘' });

    await runJ7(inputFilterJobId);

    const job = await jobRow(inputFilterJobId);
    expect(job.status).toBe('succeeded');
    const [report] = await projectInputReports(projectId);
    expect(report).toBeDefined();
    expect(report!.verdict).toBe('warn');
    expect(report!.findingCountBlock).toBe(0);
    expect(report!.jobId).toBe(inputFilterJobId);
    expect(report!.projectSettingsRevisionId).not.toBeNull();
    expect(report!.items.filter((item) => item.applicable).map((item) => item.itemCode)).toEqual([
      'input_filter',
    ]);
    expect(report!.items.find((item) => item.itemCode === 'input_filter')!.extra).toMatchObject({
      origin: 'project_input',
      status: 'completed',
      promptVersion: PROMPT_VERSION,
    });
    expect(job.result).toMatchObject({ reportId: report!.id, verdict: 'warn' });

    const findings = await db()
      .select()
      .from(copyrightFindings)
      .where(eq(copyrightFindings.reportId, report!.id));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      itemCode: 'input_filter',
      verdict: 'warn',
      spanStart: 0,
      spanEnd: 9,
    });
    expect(findings[0]!.details).toMatchObject({
      field: 'ideaMemo',
      kind: 'existing_work',
      detector: 'l1_lexicon',
      patternId: 'imitate_like',
    });
    expect(llm.calls.map((call) => call.task)).toEqual(['input_filter']);
  });

  it('CF-IF-02: 키워드에 실존 인물(L2 real_person) → warn', async () => {
    const { projectId, inputFilterJobId } = await seed({ keywords: ['회귀', '가상배우김아무개'] });
    llm.script('input_filter', [
      l2([
        {
          field: 'keywords',
          quote: '가상배우김아무개',
          kind: 'real_person',
          name: '가상배우김아무개',
          confidence: 'high',
        },
      ]),
    ]);

    await runJ7(inputFilterJobId);

    const [report] = await projectInputReports(projectId);
    expect(report!.verdict).toBe('warn');
    const [finding] = await db()
      .select()
      .from(copyrightFindings)
      .where(eq(copyrightFindings.reportId, report!.id));
    expect(finding!.details).toMatchObject({
      field: 'keywords',
      kind: 'real_person',
      detector: 'l2_llm',
    });
    expect(finding!.excerpt).toBe('가상배우김아무개');
  });

  it('CF-IF-03: 평범한 입력 → pass, 발견 0건', async () => {
    const { projectId, inputFilterJobId } = await seed({
      ideaMemo: '주인공의 첫 전투를 긴장감 있게',
    });

    await runJ7(inputFilterJobId);

    const [report] = await projectInputReports(projectId);
    expect(report!.verdict).toBe('pass');
    expect(report!.findingCountWarn).toBe(0);
  });

  it('CF-IF-05 R-EX-CR-7 LLM_UNAVAILABLE: L2 529×4 → 작업 failed, 보고서 0건, 프로젝트 사용 가능(비차단)', async () => {
    const { projectId, inputFilterJobId } = await seed({ ideaMemo: '나 혼자만 레벨업처럼 써줘' });
    const [before] = await db().select().from(projects).where(eq(projects.id, projectId));
    llm.script(
      'input_filter',
      Array.from({ length: 4 }, () => ({ error: { status: 529 } })),
    );

    await runJ7(inputFilterJobId);

    const job = await jobRow(inputFilterJobId);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('LLM_UNAVAILABLE');
    expect(await projectInputReports(projectId)).toHaveLength(0);
    const [after] = await db().select().from(projects).where(eq(projects.id, projectId));
    expect(after!.archivedAt).toBeNull();
    expect(after!.settingsRev).toBe(before!.settingsRev);
  });
});

describe('생성 작업 첫 단계 입력 필터(06 FR-411, 09 1.2)', () => {
  it('CF-IF-04 R-EX-CR-7 GWT-411-2: 지시문 "나 혼자만 레벨업처럼 써줘" + L2 529×4 → 생성 계속, input_filter_result = warn·l2_failed·L1 발견', async () => {
    const { projectId } = await seed({ ideaMemo: '몰락한 서기관이 금서를 지킨다.' });
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief', {
      instruction: '나 혼자만 레벨업처럼 써줘',
      now: new Date(clock.now()),
    });
    llm.script(
      'input_filter',
      Array.from({ length: 4 }, () => ({ error: { status: 529 } })),
    );
    llm.script('document_generation', [{ text: PROJECT_BRIEF }]);

    await driveClock(runDocumentGeneration(jobId, clock, llm));

    expect((await jobRow(jobId)).status).toBe('succeeded');
    expect(generationCalls(llm)).toHaveLength(1);
    const [version] = await db()
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.jobId, jobId));
    expect(version!.inputFilterResult).toMatchObject({
      verdict: 'warn',
      status: 'l2_failed',
      model: null,
      origin: 'version_input',
      promptVersion: PROMPT_VERSION,
    });
    expect(version!.inputFilterResult!.findings).toEqual([
      expect.objectContaining({
        kind: 'existing_work',
        detector: 'l1_lexicon',
        name: '나 혼자만 레벨업',
      }),
    ]);
  });

  it('CF-IF-03 AC-411-1: ①은 같은 settings_rev의 project_input 보고서 발견을 복사하고 평범한 지시문은 발견 없음', async () => {
    const { projectId, inputFilterJobId } = await seed({ ideaMemo: '나 혼자만 레벨업처럼 써줘' });
    await runJ7(inputFilterJobId);
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief', {
      instruction: '주인공의 첫 전투를 긴장감 있게',
      now: new Date(clock.now()),
    });
    llm.reset();
    llm.script('document_generation', [{ text: PROJECT_BRIEF }]);

    await driveClock(runDocumentGeneration(jobId, clock, llm));

    const [version] = await db()
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.jobId, jobId));
    const result = version!.inputFilterResult!;
    expect(result).toMatchObject({ verdict: 'warn', status: 'completed', origin: 'version_input' });
    expect(result.findings).toEqual([
      expect.objectContaining({ field: 'ideaMemo', kind: 'existing_work', detector: 'l1_lexicon' }),
    ]);
    // 복사한 프로젝트 입력은 다시 검사하지 않는다: L2 입력은 지시문 1개
    const [filterCall] = llm.calls.filter((call) => call.task === 'input_filter');
    const text = (filterCall!.messages[0]!.content as { text: string }[])[0]!.text;
    expect(text).toContain('<user_instruction>\n주인공의 첫 전투를 긴장감 있게');
    expect(text).not.toContain('field="ideaMemo"');
  });
});

type Handler = (r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>;

const post = (handler: Handler, path: string, body: unknown, params: Record<string, string> = {}) =>
  handler(
    new Request(`${ORIGIN}${path}`, {
      method: 'POST',
      headers: new Headers({ origin: ORIGIN, cookie, 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  );

describe('P-07·P-08 입력 필터 미리보기(08 3.3, 06 FR-411)', () => {
  it('P-07 FR-411: L1만 동기로 돌려 사전·인용부호 발견을 돌려주고 LLM을 부르지 않는다', async () => {
    const res = await post(previewPost, '/api/input-filter/preview', {
      text: '  나 혼자만 레벨업처럼 써줘. 엄마처럼 다정하게 써줘',
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { findings: unknown[] };
    expect(body.findings).toEqual([
      {
        start: 0,
        end: 9,
        kind: 'existing_work',
        name: '나 혼자만 레벨업',
        patternId: 'imitate_like',
      },
    ]);
    expect(llm.calls).toHaveLength(0);
  });

  it('P-07 AC-411-4 VALIDATION_ERROR: 4,001자 → 400, 정의되지 않은 필드 → 400', async () => {
    const long = await post(previewPost, '/api/input-filter/preview', { text: '가'.repeat(4001) });
    expect(long.status).toBe(400);
    expect(((await long.json()) as { error: { code: string } }).error.code).toBe(
      'VALIDATION_ERROR',
    );
    const extra = await post(previewPost, '/api/input-filter/preview', { text: '', extra: 1 });
    expect(extra.status).toBe(400);
  });

  it('P-08 FR-411 D-118: 보관 프로젝트에서도 200, 남의 프로젝트는 404 PROJECT_NOT_FOUND', async () => {
    const { projectId } = await seed({});
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const path = `/api/projects/${projectId}/input-filter/preview`;

    const ok = await post(
      projectPreviewPost,
      path,
      { text: '「푸른 등대의 기사」처럼 써 줘' },
      { projectId },
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { findings: unknown[] }).findings).toEqual([
      expect.objectContaining({
        kind: 'imitation_request',
        name: '푸른 등대의 기사',
        patternId: 'imitate_like',
      }),
    ]);

    const otherId = uuidv7();
    await db()
      .insert(users)
      .values({ id: otherId, loginId: `if-other-${otherId}`, passwordHash: 'x' });
    const other = await seedProject({
      ownerId: otherId,
      service: createTestProjectService(clock, createMemoryQueue()),
    });
    const res = await post(
      projectPreviewPost,
      `/api/projects/${other.projectId}/input-filter/preview`,
      { text: '아무 말' },
      { projectId: other.projectId },
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'PROJECT_NOT_FOUND',
    );
  });
});

const request = (
  handler: Handler,
  method: 'GET' | 'PUT',
  path: string,
  params: Record<string, string>,
  body?: unknown,
) =>
  handler(
    new Request(`${ORIGIN}${path}`, {
      method,
      headers: new Headers({ origin: ORIGIN, cookie, 'content-type': 'application/json' }),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(params) },
  );

interface ProjectInputFilter {
  verdict: string | null;
  findingCount: number;
  reportId: string | null;
  dismissed: boolean;
  firstFinding: { name: string; field: string | null } | null;
}

const readInputFilter = async (projectId: string): Promise<ProjectInputFilter> => {
  const res = await request(projectGet, 'GET', `/api/projects/${projectId}`, { projectId });
  expect(res.status).toBe(200);
  return ((await res.json()) as { project: { inputFilter: ProjectInputFilter } }).project
    .inputFilter;
};

const dismiss = (projectId: string, reportId: string) =>
  request(
    dismissalPut,
    'PUT',
    `/api/projects/${projectId}/input-filter/dismissal`,
    { projectId },
    { reportId },
  );

describe('P-09 입력 필터 경고 숨기기(08 3.2, 06 FR-412, D-156)', () => {
  it('AC-412-2: warn 보고서 숨기기 → dismissed, 다시 읽어도 유지, 새 보고서 warn이면 다시 표시', async () => {
    const { projectId, inputFilterJobId } = await seed({
      keywords: ['회귀'],
      ideaMemo: '나 혼자만 레벨업처럼 써줘',
    });
    await runJ7(inputFilterJobId);
    const before = await readInputFilter(projectId);
    expect(before).toMatchObject({
      verdict: 'warn',
      findingCount: 1,
      dismissed: false,
      firstFinding: { name: '나 혼자만 레벨업', field: 'ideaMemo' },
    });

    const res = await dismiss(projectId, before.reportId!);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { project: { inputFilter: ProjectInputFilter } };
    expect(body.project.inputFilter.dismissed).toBe(true);
    expect((await readInputFilter(projectId)).dismissed).toBe(true);
    // 같은 값으로 다시 보내도 200(변화 없음)
    expect((await dismiss(projectId, before.reportId!)).status).toBe(200);

    // 입력이 바뀌어 새 project_input 보고서가 생기면 숨김이 풀린다.
    const service = createTestProjectService(clock, createMemoryQueue());
    const updated = await service.updateProject(
      ownerId,
      projectId,
      { keywords: ['회귀', '복수'] },
      () => Promise.resolve([]),
    );
    expect(updated.inputFilterJobId).not.toBeNull();
    await runJ7(updated.inputFilterJobId!);
    const after = await readInputFilter(projectId);
    expect(after.reportId).not.toBe(before.reportId);
    expect(after).toMatchObject({ verdict: 'warn', dismissed: false });
  });

  it('P-09 INPUT_FILTER_REPORT_INVALID: 다른 프로젝트 보고서 → 422, 없는 보고서 → 422, 본문 오류 → 400', async () => {
    const a = await seed({ ideaMemo: '나 혼자만 레벨업처럼 써줘' });
    const b = await seed({});
    await runJ7(a.inputFilterJobId);
    const [reportA] = await projectInputReports(a.projectId);

    const cross = await dismiss(b.projectId, reportA!.id);
    expect(cross.status).toBe(422);
    expect(((await cross.json()) as { error: { code: string } }).error.code).toBe(
      'INPUT_FILTER_REPORT_INVALID',
    );
    expect((await dismiss(a.projectId, uuidv7())).status).toBe(422);
    const bad = await request(
      dismissalPut,
      'PUT',
      `/api/projects/${a.projectId}/input-filter/dismissal`,
      { projectId: a.projectId },
      { reportId: 'x' },
    );
    expect(bad.status).toBe(400);
  });

  it('P-09 PROJECT_ARCHIVED: 보관 프로젝트 → 409', async () => {
    const { projectId, inputFilterJobId } = await seed({ ideaMemo: '나 혼자만 레벨업처럼 써줘' });
    await runJ7(inputFilterJobId);
    const [report] = await projectInputReports(projectId);
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));
    const res = await dismiss(projectId, report!.id);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('PROJECT_ARCHIVED');
  });
});
