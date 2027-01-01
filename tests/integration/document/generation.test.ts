// J1 문서 생성 작업(03 FR-121~123, 02 TD-02~04, 09 1.2·5.5~5.8·6장·7.2, T-206 A).
// LLM은 script()만 쓰는 FakeLlmClient, 시각은 FakeClock, 큐는 메모리 QueuePort다(14 1.1-1·3.1).
// 생성 API(D-03)는 T-206 B라 J1 행은 TD-01 payload 규칙대로 직접 만들고 핸들러를 바로 실행한다.
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { getDb } from '@/db/client';
import { documents, documentVersions, jobs, projects } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { getGenreTemplate, PROMPT_VERSION } from '@/server/llm';
import type { FakeLlmClient } from '@/server/llm/fake-client';

import {
  addVersion,
  createDocumentLlm,
  docRow,
  enqueueDocumentGeneration,
  forceApproved,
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
import {
  ARC_STRUCTURE,
  CHARACTERS,
  PROJECT_BRIEF,
  WORLDBUILDING,
} from '../../unit/document/structure/fixtures';

const db = () => getDb();

let auth: TestAuth;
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
  ownerId = owner.user.id;
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  llm = createDocumentLlm(clock);
  events = [];
});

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
    const [call] = llm.calls;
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
    const [call] = llm.calls;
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
    const text = userText(llm.calls[0]!);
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
    expect(llm.calls).toHaveLength(3);
    expect(userText(llm.calls[1]!)).toContain('직전 응답이 다음 규칙을 어겼습니다.');
    expect(userText(llm.calls[1]!)).toContain('필수 섹션 "## 제목 후보"이 없습니다.');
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
    await expect.poll(() => llm.calls.length).toBe(1);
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
    expect(llm.calls).toHaveLength(0);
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
    expect(llm.calls).toHaveLength(1);
    expect((await docRow(projectId, 'project_brief')).currentVersionId).toBeNull();
  });

  it('LLM_UNAVAILABLE: 비재시도 HTTP 400 → 즉시 failed, 새 버전 없음', async () => {
    const projectId = await seed();
    const jobId = await enqueueDocumentGeneration(ownerId, projectId, 'project_brief');
    llm.script('document_generation', [{ error: { status: 400 } }]);

    await run(jobId);

    const job = await jobRow(jobId);
    expect(job.error!.code).toBe('LLM_UNAVAILABLE');
    expect(llm.calls).toHaveLength(1);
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
