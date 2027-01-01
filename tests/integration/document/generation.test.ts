// J1 문서 생성 작업과 D-03 생성 API(03 FR-121~123, 02 TD-01~04, 08 3.3, 09 1.2·5.5~5.8·6장·7.2·7.2.3, T-206).
// LLM은 script()만 쓰는 FakeLlmClient, 시각은 FakeClock, 큐는 메모리 QueuePort다(14 1.1-1·3.1).
// 핸들러 중심 테스트는 J1 행을 TD-01 payload 규칙대로 직접 만들고(enqueueDocumentGeneration) 핸들러를 바로 실행한다.
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as generatePost } from '@/app/api/projects/[projectId]/documents/[docType]/generate/route';
import { getDb } from '@/db/client';
import { documents, documentVersions, jobs, projects } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  createDocumentGenerationService,
  type DocumentGenerationService,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';
import { getGenreTemplate, PROMPT_VERSION } from '@/server/llm';
import type { FakeLlmClient } from '@/server/llm/fake-client';

import {
  addVersion,
  createDocumentLlm,
  docRow,
  enqueueDocumentGeneration,
  forceApproved,
  generationCalls,
  runDocumentGeneration,
} from '../../helpers/documents';
import type { TestAuth } from '../../helpers/auth';
import {
  createMemoryQueue,
  createTestProjectService,
  seedOwner,
  seedProject,
} from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';
import {
  ARC_STRUCTURE,
  CHARACTERS,
  episodeOutline,
  PROJECT_BRIEF,
  WORLDBUILDING,
} from '../../unit/document/structure/fixtures';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteDocumentGenerationService?: DocumentGenerationService;
};

const db = () => getDb();

let auth: TestAuth;
let cookie: string;
let clock: FakeClock;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let llm: FakeLlmClient;
let events: { type: string; data: Record<string, unknown> }[];

const publish = (_projectId: string, type: string, data: unknown) => {
  events.push({ type, data: data as Record<string, unknown> });
  return Promise.resolve();
};

const run = (jobId: string, options: { maxInputTokens?: number; cancelPollMs?: number } = {}) =>
  runDocumentGeneration(jobId, clock, llm, { queue, publish, ...options });

const seed = (totalEpisodes = 10) =>
  seedProject({
    ownerId,
    input: { totalEpisodes, ideaMemo: '몰락한 서기관이 금서를 지킨다.' },
    service: createTestProjectService(clock, queue),
  }).then((seeded) => seeded.projectId);

const jobRow = async (jobId: string) => {
  const [row] = await db().select().from(jobs).where(eq(jobs.id, jobId));
  if (row === undefined) throw new Error('no job');
  return row;
};

const versionsOf = (documentId: string) =>
  db().select().from(documentVersions).where(eq(documentVersions.documentId, documentId));

const checkJobsOf = (projectId: string) =>
  db()
    .select()
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.type, 'copyright_check')));

// ①~upTo를 승인 상태로 만든다(직접 쓰기 빌더).
const approveUpTo = async (projectId: string, contents: Partial<Record<DocumentType, string>>) => {
  for (const [type, content] of Object.entries(contents) as [DocumentType, string][]) {
    await addVersion(ownerId, projectId, type, content, { now: new Date(clock.now()) });
    await forceApproved(projectId, type);
  }
};

const userText = (call: FakeLlmClient['calls'][number]) =>
  (call.messages[0]!.content as { text: string }[]).map((block) => block.text).join('\n\n');

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  const owner = await seedOwner({ loginId: 'gen-owner' });
  auth = owner.auth;
  cookie = owner.cookie;
  ownerId = owner.user.id;
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  llm = createDocumentLlm(clock);
  events = [];
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteDocumentGenerationService = createDocumentGenerationService({
    db: db(),
    queue,
    clock,
    logger: createMemoryLogger().logger,
  });
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteDocumentGenerationService;
});

const generate = (projectId: string, docType: DocumentType, body: unknown) =>
  generatePost(
    new Request(`${ORIGIN}/api/projects/${projectId}/documents/${docType}/generate`, {
      method: 'POST',
      headers: new Headers({ origin: ORIGIN, cookie, 'content-type': 'application/json' }),
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ projectId, docType }) },
  );

const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; details?: unknown } }).error;

describe('J1 document_generation 성공(FR-121, TD-02·TD-03)', () => {
  it('GWT-121-1 AC-121-1 TD-02: ① draft(버전 없음) 생성 → copyright_check, v1(ai·ai_generate), J5 1건 등록·dispatch', async () => {
    const projectId = await seed();
    const doc = await docRow(projectId, 'project_brief');
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief', {
      now: new Date(clock.now()),
    });
    llm.script('document_generation', [
      { text: `${PROJECT_BRIEF}\n<<<NOTES>>>\n- 제목은 임시입니다.` },
    ]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('succeeded');
    const [version] = await versionsOf(doc.id);
    expect(version).toMatchObject({
      versionNo: 1,
      createdBy: 'ai',
      source: 'ai_generate',
      jobId,
      model: 'claude-opus-5-5',
      basisSnapshot: { project_settings_rev: 1 },
      instruction: null,
    });
    expect(job.result).toEqual({
      versionId: version!.id,
      genreTemplateVersion: getGenreTemplate('fantasy').version,
      promptVersion: PROMPT_VERSION,
      notes: ['제목은 임시입니다.'],
    });
    expect(job.usage?.byModel['claude-opus-5-5']?.calls).toBe(1);

    const after = await docRow(projectId, 'project_brief');
    expect(after).toMatchObject({
      status: 'copyright_check',
      checkEntry: 'draft',
      currentVersionId: version!.id,
      basis: { project_settings_rev: 1 },
    });
    const checks = await checkJobsOf(projectId);
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ status: 'queued', targetId: doc.id });
    expect(checks[0]!.payload).toMatchObject({
      target: { targetType: 'document', targetId: doc.id, versionId: version!.id },
    });
    expect(queue.added.map((entry) => entry.jobId)).toContain(checks[0]!.id);

    // 블록 A만(①은 블록 B 없음), 작업 지시 → 프로젝트 설정(기획 메모 포함) 순서
    const [call] = generationCalls(llm);
    expect(call!.system).toHaveLength(1);
    expect(call!.cacheBlocks).toEqual(['1h']);
    expect(call!.maxTokens).toBe(64_000);
    expect(userText(call!)).toContain(
      '[작업] 작품 기획서(project_brief) 문서를 Markdown으로 작성한다.',
    );
    expect(userText(call!)).toContain('[기획 메모]\n몰락한 서기관이 금서를 지킨다.');
  });

  it('FR-123 09 6.1: 진행 이벤트는 단계 순서대로, 결과 커밋 뒤 entity.updated(TD-02) → job.succeeded', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.script('document_generation', [{ text: PROJECT_BRIEF }]);

    await run(jobId);

    const stages = events
      .filter((event) => event.type === 'job.progress')
      .map((event) => event.data.stage);
    expect([...new Set(stages)]).toEqual([
      'preparing',
      'input_filter',
      'generating',
      'validating',
      'saving',
    ]);
    const tail = events.filter((e) => e.type === 'entity.updated' || e.type === 'job.succeeded');
    expect(tail.map((e) => e.type)).toEqual(['entity.updated', 'job.succeeded']);
    expect(tail[0]!.data).toMatchObject({
      status: 'copyright_check',
      prevStatus: 'draft',
      transition: 'TD-02',
      cause: { kind: 'job', jobId },
    });
    expect((tail[1]!.data.result as Record<string, unknown>).versionId).toBeDefined();
  });

  it('GWT-121-2 AC-121-2 EC-DOC-08 TD-03: ④ 생성 중 ③이 새 내용으로 재승인 → draft, basis_outdated, 검사 작업 없음', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, {
      project_brief: PROJECT_BRIEF,
      worldbuilding: WORLDBUILDING,
      characters: CHARACTERS,
    });
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'arc_structure');
    // 작업 등록 뒤(근거 고정 뒤) ③ 재승인
    await addVersion(ownerId, projectId, 'characters', `${CHARACTERS}\n`, {
      source: 'human_edit',
    });
    await forceApproved(projectId, 'characters');
    llm.script('document_generation', [{ text: ARC_STRUCTURE }]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('succeeded');
    expect(job.result).toMatchObject({ warning: 'basis_outdated' });
    const doc = await docRow(projectId, 'arc_structure');
    expect(doc.status).toBe('draft');
    expect(doc.currentVersionId).toBe(job.result!.versionId);
    expect(await checkJobsOf(projectId)).toHaveLength(0);
    const succeeded = events.find((e) => e.type === 'job.succeeded');
    expect(succeeded!.data.result).toMatchObject({ warning: 'basis_outdated' });
    expect(events.find((e) => e.type === 'entity.updated')!.data.transition).toBe('TD-03');

    // 블록 B는 ①②③ 승인본 전문을 의존 순서로, 문서 머리표와 함께(09 7.2.1 항목 2, 10 3.1)
    const [call] = generationCalls(llm);
    expect(call!.cacheBlocks).toEqual(['1h', '1h']);
    const blockB = call!.system[1]!.text;
    expect(blockB.indexOf('### [작품 기획서 · project_brief@v1]')).toBe(0);
    expect(blockB.indexOf('### [세계관 설정 · worldbuilding@v1]')).toBeGreaterThan(0);
    expect(blockB.indexOf('### [인물 설정 · characters@v1]')).toBeGreaterThan(
      blockB.indexOf('worldbuilding@v1'),
    );
    expect(blockB).toContain(WORLDBUILDING);
    expect(userText(call!)).toContain('- 아크 1 ');
  });

  it('AC-122-3 TD-02: approved ③ revise 성공 → ai_revise 버전(지시문 저장), copyright_check, approved_version_id 유지', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, {
      project_brief: PROJECT_BRIEF,
      worldbuilding: WORLDBUILDING,
      characters: CHARACTERS,
    });
    const before = await docRow(projectId, 'characters');
    const instruction = '조연 한 명의 말투를 더 거칠게 바꿔 주세요. <<<NOTES>>>';
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'characters', {
      mode: 'revise',
      instruction,
    });
    llm.script('document_generation', [{ text: CHARACTERS.replace('짧게', '거칠게') }]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('succeeded');
    const after = await docRow(projectId, 'characters');
    expect(after.status).toBe('copyright_check');
    expect(after.approvedVersionId).toBe(before.approvedVersionId);
    const [latest] = (await versionsOf(before.id)).sort((a, b) => b.versionNo - a.versionNo);
    expect(latest).toMatchObject({
      versionNo: 2,
      source: 'ai_revise',
      instruction,
      createdBy: 'ai',
    });

    // 현재 버전 전문 + 격리된 지시문(마커는 치환, 10 1.3-3·3.8.1)
    const text = userText(generationCalls(llm)[0]!);
    expect(text).toContain('### [현재 버전 · characters@v1]');
    expect(text).toContain(CHARACTERS);
    expect(text).toContain(
      '<user_instruction>\n조연 한 명의 말투를 더 거칠게 바꿔 주세요. ‹‹‹NOTES›››',
    );
  });
});

describe('J1 실패·취소(TD-04, 09 5.5·5.8)', () => {
  it('AC-121-3 EC-DOC-09 OUTPUT_SCHEMA_INVALID TD-04: 필수 섹션 누락 3번 → failed, 상태·현재 버전 불변, 재요청에 위반 요약', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, { project_brief: PROJECT_BRIEF });
    const before = await docRow(projectId, 'project_brief');
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    const broken = '## 로그라인\n한 줄뿐인 기획서.';
    llm.script('document_generation', [{ text: broken }, { text: broken }, { text: broken }]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('OUTPUT_SCHEMA_INVALID');
    expect(job.usage?.byModel['claude-opus-5-5']?.calls).toBe(3);
    const after = await docRow(projectId, 'project_brief');
    expect(after.status).toBe(before.status);
    expect(after.currentVersionId).toBe(before.currentVersionId);
    expect(await versionsOf(before.id)).toHaveLength(1);
    expect(generationCalls(llm)).toHaveLength(3);
    expect(userText(generationCalls(llm)[1]!)).toContain('직전 응답이 다음 규칙을 어겼습니다.');
    expect(userText(generationCalls(llm)[1]!)).toContain('필수 섹션 "## 제목 후보"이 없습니다.');
    const failed = events.find((e) => e.type === 'job.failed');
    expect(failed!.data).toMatchObject({
      status: 'failed',
      recovered: { entityType: 'document', status: 'approved' },
    });
  });

  it('GWT-123-1 AC-123-1 JOB_CANCELED TD-04: 생성 running 중 취소 → canceled, 문서 상태·버전 불변, job.failed(canceled)', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    // 응답 전에 멈춰 있는 호출(FakeClock은 advance 전까지 대기)
    llm.script('document_generation', [{ delayMs: 600_000, text: PROJECT_BRIEF }]);

    const done = run(jobId, { cancelPollMs: 10 });
    await expect.poll(() => generationCalls(llm).length).toBe(1);
    expect((await jobRow(jobId)).status).toBe('running');
    await db()
      .update(jobs)
      .set({ cancelRequestedAt: new Date(clock.now()) })
      .where(eq(jobs.id, jobId));
    await done;

    const job = await jobRow(jobId);
    expect(job.status).toBe('canceled');
    expect(job.error!.code).toBe('JOB_CANCELED');
    const doc = await docRow(projectId, 'project_brief');
    expect(doc).toMatchObject({ status: 'draft', currentVersionId: null });
    expect(await versionsOf(doc.id)).toHaveLength(0);
    expect(await checkJobsOf(projectId)).toHaveLength(0);
    const failed = events.find((e) => e.type === 'job.failed');
    expect(failed!.data).toMatchObject({
      status: 'canceled',
      recovered: { entityType: 'document', status: 'draft' },
    });
    expect(events.some((e) => e.type === 'entity.updated')).toBe(false);
  });

  it('EC-DOC-12 CONTEXT_TOO_LARGE: 입력 토큰 > 상한 → 생성 호출 0번, failed, 상태 불변', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.tokenCountOverride(400_001);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('CONTEXT_TOO_LARGE');
    expect(job.usage).toBeNull();
    expect(generationCalls(llm)).toHaveLength(0);
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');
  });

  it('EC-DOC-11 LLM_REFUSED: 대체 모델까지 거절 → 재시도 없이 failed, 상태 불변', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.script('document_generation', [{ stopReason: 'refusal', refusalCategory: 'cyber' }]);
    llm.script('document_generation#fallback', [
      { stopReason: 'refusal', refusalCategory: 'cyber' },
    ]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('LLM_REFUSED');
    expect(generationCalls(llm)).toHaveLength(1);
    expect((await docRow(projectId, 'project_brief')).currentVersionId).toBeNull();
  });

  it('LLM_UNAVAILABLE: 비재시도 HTTP 400 → 즉시 failed, 새 버전 없음', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.script('document_generation', [{ error: { status: 400 } }]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.error!.code).toBe('LLM_UNAVAILABLE');
    expect(generationCalls(llm)).toHaveLength(1);
  });

  it('09 5.6 TARGET_STATE_CHANGED: 저장 시점에 프로젝트가 보관됐으면 결과를 버리고 canceled', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.script('document_generation', [{ text: PROJECT_BRIEF }]);
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('canceled');
    expect(job.error!.code).toBe('TARGET_STATE_CHANGED');
    const doc = await db().select().from(documents).where(eq(documents.projectId, projectId));
    expect(doc.every((row) => row.currentVersionId === null)).toBe(true);
  });
});

describe('D-03 POST …/generate(FR-121·FR-122, TD-01)', () => {
  it('GWT-121-1 AC-121-1 TD-01: ① draft generate → 202 { jobId, documentId }, queued J1(근거 settings_rev 고정)·dispatch, 문서 상태 불변', async () => {
    const projectId = await seed();
    const doc = await docRow(projectId, 'project_brief');

    const res = await generate(projectId, 'project_brief', {
      mode: 'generate',
      instruction: '  제목 후보를 짧게  ',
    });

    expect(res.status).toBe(202);
    const body = (await res.json()) as { jobId: string; documentId: string };
    expect(body.documentId).toBe(doc.id);
    const job = await jobRow(body.jobId);
    expect(job).toMatchObject({ type: 'document_generation', status: 'queued', targetId: doc.id });
    expect(job.payload).toEqual({
      type: 'document_generation',
      documentId: doc.id,
      docType: 'project_brief',
      mode: 'generate',
      instruction: '제목 후보를 짧게',
      basis: { project_settings_rev: 1 },
      baseVersionId: null,
      avoidReportId: null,
      planRevision: null,
    });
    expect(queue.added.map((entry) => entry.jobId)).toContain(body.jobId);
    expect((await docRow(projectId, 'project_brief')).status).toBe('draft');

    // 등록한 작업이 그대로 핸들러에서 돈다
    llm.script('document_generation', [{ text: PROJECT_BRIEF }]);
    await run(body.jobId);
    expect((await jobRow(body.jobId)).status).toBe('succeeded');
    expect(userText(generationCalls(llm)[0]!)).toContain(
      '<user_instruction>\n[추가 지시]\n제목 후보를 짧게',
    );
  });

  it('AC-122-3 TD-01: approved ③ revise → payload에 현재 버전(baseVersionId)·지시문·직접 의존 승인본 근거 고정', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, {
      project_brief: PROJECT_BRIEF,
      worldbuilding: WORLDBUILDING,
      characters: CHARACTERS,
    });
    const doc = await docRow(projectId, 'characters');
    const brief = await docRow(projectId, 'project_brief');
    const world = await docRow(projectId, 'worldbuilding');

    const res = await generate(projectId, 'characters', {
      mode: 'revise',
      instruction: '조연 말투를 거칠게',
    });

    expect(res.status).toBe(202);
    const { jobId } = (await res.json()) as { jobId: string };
    expect((await jobRow(jobId)).payload).toMatchObject({
      mode: 'revise',
      instruction: '조연 말투를 거칠게',
      baseVersionId: doc.currentVersionId,
      basis: {
        project_brief: brief.approvedVersionId,
        worldbuilding: world.approvedVersionId,
      },
    });
    expect((await docRow(projectId, 'characters')).status).toBe('approved');
  });

  it('AC-121-4 JOB_ALREADY_RUNNING: 같은 문서에 queued 작업이 있으면 409, 작업 추가 없음', async () => {
    const projectId = await seed();
    const first = await generate(projectId, 'project_brief', { mode: 'generate' });
    expect(first.status).toBe(202);

    const res = await generate(projectId, 'project_brief', { mode: 'generate' });

    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('JOB_ALREADY_RUNNING');
    const rows = await db()
      .select()
      .from(jobs)
      .where(and(eq(jobs.projectId, projectId), eq(jobs.type, 'document_generation')));
    expect(rows).toHaveLength(1);
  });

  it('AC-120-1 DOCUMENT_DEPENDENCY_NOT_APPROVED: ① approved·② 미승인 → ③ 생성 422, details.documents', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, { project_brief: PROJECT_BRIEF });

    const res = await generate(projectId, 'characters', { mode: 'generate' });

    expect(res.status).toBe(422);
    expect(await errorOf(res)).toMatchObject({
      code: 'DOCUMENT_DEPENDENCY_NOT_APPROVED',
      details: { documents: ['worldbuilding'] },
    });
  });

  it('GWT-122-1 AC-122-1 CONTENT_EMPTY: 버전 없는 ② revise → 422', async () => {
    const projectId = await seed();
    await approveUpTo(projectId, { project_brief: PROJECT_BRIEF });

    const res = await generate(projectId, 'worldbuilding', { mode: 'revise', instruction: '고쳐' });

    expect(res.status).toBe(422);
    expect((await errorOf(res)).code).toBe('CONTENT_EMPTY');
  });

  it('AC-122-2 AC-121-5 VALIDATION_ERROR: 공백 지시문 revise·4,001자 지시문 → 400', async () => {
    const projectId = await seed();

    const blank = await generate(projectId, 'project_brief', {
      mode: 'revise',
      instruction: '   ',
    });
    const long = await generate(projectId, 'project_brief', {
      mode: 'generate',
      instruction: '가'.repeat(4_001),
    });

    expect(blank.status).toBe(400);
    expect((await errorOf(blank)).code).toBe('VALIDATION_ERROR');
    expect(long.status).toBe(400);
    expect((await errorOf(long)).code).toBe('VALIDATION_ERROR');
  });

  it('PROJECT_ARCHIVED: 보관된 프로젝트 → 409', async () => {
    const projectId = await seed();
    await db()
      .update(projects)
      .set({ archivedAt: new Date(clock.now()) })
      .where(eq(projects.id, projectId));

    const res = await generate(projectId, 'project_brief', { mode: 'generate' });

    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe('PROJECT_ARCHIVED');
  });
});

// ④ 승인본: 아크 1~40, 41~120 → 분할 1~40, 41~80, 81~120(41~120 아크는 40화씩 다시 나눈다)
const ARC_120 = ARC_STRUCTURE.replace('| 1 | 금서 | 1-5 |', '| 1 | 금서 | 1-40 |').replace(
  '| 2 | 백야 | 6-10 |',
  '| 2 | 백야 | 41-120 |',
);
const numbers = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
// 분할 응답: H2 없이 `### n화:` 항목만(D-139)
const outlineItems = (from: number, to: number) =>
  episodeOutline(numbers(from, to)).replace('## 회차별 아웃라인\n\n', '');

const seedOutline = async () => {
  const projectId = await seed(120);
  await approveUpTo(projectId, { arc_structure: ARC_120 });
  return projectId;
};

describe('J1 ⑤ 분할 생성(09 7.2.3, D-127·D-139)', () => {
  it('GWT-121-1 FR-115 09 7.2.3 TD-02: ⑤ 120화 → 분할 3회 순차 호출, 버전 1개로 병합, 연결용 앞 항목·범위 떡밥 행', async () => {
    const projectId = await seedOutline();
    const doc = await docRow(projectId, 'episode_outline');
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'episode_outline');
    llm.script('document_generation', [
      { text: `${outlineItems(1, 40)}\n<<<NOTES>>>\n- 1부 메모` },
      { text: outlineItems(41, 80) },
      { text: outlineItems(81, 120) },
    ]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('succeeded');
    expect(generationCalls(llm)).toHaveLength(3);
    const versions = await versionsOf(doc.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.content).toBe(episodeOutline(numbers(1, 120)).replace(/\n+$/, ''));
    expect(job.result).toMatchObject({ versionId: versions[0]!.id, notes: ['1부 메모'] });
    expect(job.usage?.byModel['claude-opus-5-5']?.calls).toBe(3);
    expect((await docRow(projectId, 'episode_outline')).status).toBe('copyright_check');

    const [first, second, third] = generationCalls(llm).map((call) => userText(call));
    expect(generationCalls(llm).every((call) => call.maxTokens === 32_000)).toBe(true);
    // 블록 A·B(④ 전문)는 모든 분할에서 같다(캐시 적중)
    expect(generationCalls(llm)[1]!.system).toEqual(generationCalls(llm)[0]!.system);
    expect(generationCalls(llm)[0]!.system[1]!.text).toContain(ARC_120);
    expect(first).toContain('[작업] 1화부터 40화까지의 회차별 아웃라인 항목만 작성한다.');
    expect(first).toContain('| F-001 | 잉크 얼룩 | 1 | 6 |');
    expect(first).not.toContain('[바로 앞 회차 항목');
    expect(second).toContain('[작업] 41화부터 80화까지');
    expect(second).toContain('[바로 앞 회차 항목');
    expect(second).toContain('### 40화: 40화 제목');
    expect(second).not.toContain('### 37화: 37화 제목');
    expect(third).toContain('[작업] 81화부터 120화까지');
    expect(third).toContain('### 80화: 80화 제목');
  });

  it('FR-115 09 7.2.3-4 OUTPUT_SCHEMA_INVALID: 범위 밖·누락 번호면 그 분할만 재요청하고 앞 분할은 다시 부르지 않는다', async () => {
    const projectId = await seedOutline();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'episode_outline');
    llm.script('document_generation', [
      { text: outlineItems(1, 40) },
      { text: outlineItems(41, 79) },
      { text: outlineItems(41, 80) },
      { text: outlineItems(81, 120) },
    ]);

    await run(jobId);

    expect((await jobRow(jobId)).status).toBe('succeeded');
    expect(generationCalls(llm)).toHaveLength(4);
    const retry = userText(generationCalls(llm)[2]!);
    expect(retry).toContain('직전 응답이 다음 규칙을 어겼습니다.');
    expect(retry).toContain('80화 누락');
    expect(retry).toContain('[작업] 41화부터 80화까지');
  });

  it('FR-115 09 7.2.3-5 TD-04 OUTPUT_SCHEMA_INVALID: 분할 하나가 최종 실패하면 작업 전체 실패, 부분 결과 폐기', async () => {
    const projectId = await seedOutline();
    const doc = await docRow(projectId, 'episode_outline');
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'episode_outline');
    const broken = `## 회차별 아웃라인\n\n${outlineItems(41, 80)}`;
    llm.script('document_generation', [
      { text: outlineItems(1, 40) },
      { text: broken },
      { text: broken },
      { text: broken },
    ]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.status).toBe('failed');
    expect(job.error!.code).toBe('OUTPUT_SCHEMA_INVALID');
    expect(generationCalls(llm)).toHaveLength(4);
    expect(await versionsOf(doc.id)).toHaveLength(0);
    expect(await docRow(projectId, 'episode_outline')).toMatchObject({
      status: 'draft',
      currentVersionId: null,
    });
  });

  it('GWT-123-1 AC-123-1 JOB_CANCELED: ⑤ 두 번째 분할 중 취소 → canceled, 첫 분할 결과 폐기, 문서 불변', async () => {
    const projectId = await seedOutline();
    const doc = await docRow(projectId, 'episode_outline');
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'episode_outline');
    llm.script('document_generation', [
      { text: outlineItems(1, 40) },
      { delayMs: 600_000, text: outlineItems(41, 80) },
    ]);

    const done = run(jobId, { cancelPollMs: 10 });
    await expect.poll(() => generationCalls(llm).length).toBe(2);
    await db()
      .update(jobs)
      .set({ cancelRequestedAt: new Date(clock.now()) })
      .where(eq(jobs.id, jobId));
    await done;

    expect((await jobRow(jobId)).status).toBe('canceled');
    expect(await versionsOf(doc.id)).toHaveLength(0);
    expect((await docRow(projectId, 'episode_outline')).status).toBe('draft');
  });

  it('AC-122-3 D-728 TD-02: ⑤ revise는 분할마다 현재 버전 중 그 범위 항목만 싣고 ai_revise 버전 1개로 저장', async () => {
    const projectId = await seedOutline();
    const doc = await docRow(projectId, 'episode_outline');
    await addVersion(ownerId, projectId, 'episode_outline', episodeOutline(numbers(1, 120)), {
      now: new Date(clock.now()),
    });
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'episode_outline', {
      mode: 'revise',
      instruction: '절단 신공을 더 세게',
    });
    llm.script('document_generation', [
      { text: outlineItems(1, 40) },
      { text: outlineItems(41, 80) },
      { text: outlineItems(81, 120) },
    ]);

    await run(jobId);

    expect((await jobRow(jobId)).status).toBe('succeeded');
    const second = userText(generationCalls(llm)[1]!);
    expect(second).toContain('### [현재 버전 · episode_outline@v1]');
    expect(second).toContain('### 41화: 41화 제목');
    expect(second).not.toContain('### 1화: 1화 제목\n');
    expect(second).toContain('<user_instruction>\n절단 신공을 더 세게');
    const versions = (await versionsOf(doc.id)).sort((a, b) => b.versionNo - a.versionNo);
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({
      versionNo: 2,
      source: 'ai_revise',
      instruction: '절단 신공을 더 세게',
    });
  });
});
