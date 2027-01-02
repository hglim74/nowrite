// 문서 통합 테스트 선행 상태 빌더(14 2.5). 생성 API(D-03, T-206 B) 전이라 AI 버전 행은 DB 제약을 지키는 직접 쓰기로
// 만든다(D-716과 같은 예외). J1 행은 `enqueueDocumentGeneration`이 TD-01 payload 규칙대로 직접 만든다. `seedApprovedDocs`는 제출 → J5(운영 항목 + fake 어댑터, T-307) → 승인을 서비스 경로로 밟는다(T-208 B).
// `forceApproved`·`forceStale`은 승인 경로가 필요 없는 선행 상태용 직접 쓰기 빌더다.
import { createHash } from 'node:crypto';

import type { Job } from 'bullmq';
import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import { getDb } from '@/db/client';
import { documents, documentVersions, projects } from '@/db/schema';
import { type CopyrightItemCode, DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import { type CopyrightCheckItem, createCopyrightItemRegistry } from '@/server/domain/copyright';
import {
  type ApprovedDocument,
  currentBasis,
  type DocumentApprovalService,
  type DocumentCheckService,
  type DocumentStatusMap,
} from '@/server/domain/document';
import { createCopyrightCheckHandler } from '@/server/jobs/handlers/copyright-check';
import { createDocumentGenerationHandler } from '@/server/jobs/handlers/document-generation';
import type { QueuePort } from '@/server/jobs/queue';
import type { PublishJobEvent } from '@/server/jobs/service';
import { FakeLlmClient } from '@/server/llm/fake-client';
import { createJobRow, finishJobRow, markJobRunning } from '@/server/jobs/queue';
import type { JobData } from '@/server/jobs/registry';

import type { FakeClock } from './fake-clock';
import {
  createRealCopyrightAdapters,
  driveClock,
  type RealCopyrightAdapters,
  realCopyrightRegistry,
} from './copyright-llm';
import {
  fakeCopyrightEngine,
  fakeCopyrightItems,
  type FakeCopyrightItemOptions,
} from './fake-copyright';
import { testLlmEnv } from './fake-llm';
import { createMemoryLogger } from './memory-logger';

const db = () => getDb();

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export async function docRow(projectId: string, type: DocumentType) {
  const [row] = await db()
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.type, type)));
  if (row === undefined) throw new Error(`no ${type} row`);
  return row;
}

// 문서에 버전을 직접 넣고 현재 버전으로 만든다. AI source면 끝난 생성 작업 행을 함께 만든다.
export async function addVersion(
  ownerId: string,
  projectId: string,
  type: DocumentType,
  content: string,
  {
    source = 'ai_generate',
    now = new Date(),
  }: { source?: 'ai_generate' | 'human_edit'; now?: Date } = {},
) {
  const doc = await docRow(projectId, type);
  const [last] = await db()
    .select({ versionNo: documentVersions.versionNo })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, doc.id))
    .orderBy(desc(documentVersions.versionNo))
    .limit(1);
  const versionNo = (last?.versionNo ?? 0) + 1;
  let jobId: string | null = null;
  if (source === 'ai_generate') {
    jobId = uuidv7();
    const id = jobId;
    await db().transaction((tx) =>
      createJobRow(tx, {
        id,
        ownerId,
        projectId,
        now,
        type: 'document_generation',
        target: { type: 'document', id: doc.id },
        payload: {
          type: 'document_generation',
          documentId: doc.id,
          docType: type,
          mode: 'generate',
          instruction: null,
          basis: {},
          baseVersionId: null,
          avoidReportId: null,
          planRevision: null,
        },
      }),
    );
    await markJobRunning(db(), id, now);
    await finishJobRow(db(), id, { status: 'succeeded', now });
  }
  const id = uuidv7();
  await db()
    .insert(documentVersions)
    .values({
      id,
      ownerId,
      projectId,
      documentId: doc.id,
      documentType: type,
      versionNo,
      content,
      contentHash: sha256(content),
      charCount: Array.from(content).length,
      createdBy: source === 'ai_generate' ? 'ai' : 'human',
      source,
      jobId,
      model: source === 'ai_generate' ? 'claude-fake' : null,
    });
  await db()
    .update(documents)
    .set({ currentVersionId: id, status: 'draft' })
    .where(eq(documents.id, doc.id));
  return id;
}

// 현재 버전을 승인본으로 만든다(TD-11 결과).
export async function forceApproved(projectId: string, type: DocumentType) {
  const doc = await docRow(projectId, type);
  const [current] = await db()
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.id, doc.currentVersionId ?? ''));
  if (current === undefined) throw new Error('no current version');
  await db()
    .update(documents)
    .set({
      status: 'approved',
      approvedVersionId: current.id,
      approvedContentHash: current.contentHash,
      basis: { project_settings_rev: 1 },
    })
    .where(eq(documents.id, doc.id));
  return current;
}

// 승인 문서를 stale(upstream_changed)로 만든다(TD-13 결과).
export async function forceStale(projectId: string, type: DocumentType, source: DocumentType) {
  const doc = await docRow(projectId, type);
  await db()
    .update(documents)
    .set({ status: 'stale', staleReason: 'upstream_changed', staleSourceDocumentType: source })
    .where(eq(documents.id, doc.id));
}

export type FakeCheckOverrides = Partial<Record<CopyrightItemCode, FakeCopyrightItemOptions>>;

// J5를 핸들러로 직접 실행한다(BullMQ 없이 jobs.id만 넘김). 항목은 fake 6종이다.
export async function runDocumentCheck(
  jobId: string,
  clock: FakeClock,
  overrides: FakeCheckOverrides = {},
) {
  const engine = fakeCopyrightEngine();
  const handler = createCopyrightCheckHandler({
    db: db(),
    clock,
    publish: () => Promise.resolve(),
    registry: createCopyrightItemRegistry(fakeCopyrightItems(overrides)),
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
}

export interface RealDocumentCheckOptions {
  publish?: PublishJobEvent;
  // 운영 항목 대신 쓸 항목(외부 호출이 없는 항목의 실패 재현용)
  replace?: readonly CopyrightCheckItem[];
  cancelPollMs?: number;
  // false면 FakeClock을 흘려보내지 않는다(응답을 멈춰 둔 채 취소·마감을 기다릴 때)
  driveClock?: boolean;
}

// J5를 운영 항목 6종 + fake 어댑터로 실행한다(T-307). 재시도 대기는 FakeClock으로 흘려보낸다.
export async function runRealDocumentCheck(
  jobId: string,
  clock: FakeClock,
  adapters: RealCopyrightAdapters = createRealCopyrightAdapters(clock),
  {
    publish = () => Promise.resolve(),
    replace = [],
    cancelPollMs,
    driveClock: drive = true,
  }: RealDocumentCheckOptions = {},
) {
  const engine = fakeCopyrightEngine();
  const handler = createCopyrightCheckHandler({
    db: db(),
    clock,
    publish,
    registry: realCopyrightRegistry(clock, adapters, replace),
    engineBase: {
      appVersion: engine.appVersion,
      webSearch: engine.webSearch,
      embedding: engine.embedding,
      lexiconVersion: engine.lexiconVersion,
      normalizerVersion: engine.normalizerVersion,
    },
    ...(cancelPollMs === undefined ? {} : { cancelPollMs }),
  });
  const job = {
    name: 'copyright_check',
    data: { jobId },
    attemptsMade: 0,
  } as unknown as Job<JobData>;
  const run = handler({ job, logger: createMemoryLogger().logger });
  await (drive ? driveClock(clock, run) : run);
}

// seedApprovedDocs 기본 본문. ②는 고유명사 표, ③은 주연·조연 H3가 있어 설정 사전 항목이 생긴다(FR-160).
export const SEED_DOC_CONTENT: Record<DocumentType, string> = {
  project_brief: '# 작품 기획서\n\n## 로그라인\n몰락한 검객이 다시 강호에 선다.',
  worldbuilding: [
    '# 세계관 설정',
    '',
    '## 고유명사 사전',
    '| 용어 | 분류 | 설명 | 별칭 |',
    '|---|---|---|---|',
    '| 천마신교 | 조직 | 서역의 거대 교단 | 마교 |',
    '| 무림맹 | 조직 | 정파 연합 | |',
    '| 낙양 | 지명 | 중원의 고도 | |',
  ].join('\n'),
  characters: [
    '# 인물 설정',
    '',
    '## 주연',
    '### 이서준',
    '- **역할**: 주인공',
    '- **성격**: 과묵하고 집요함',
    '',
    '## 조연',
    '### 한설',
    '- **역할**: 동료',
    '- **성격**: 쾌활함',
  ].join('\n'),
  arc_structure: '# 아크 구조\n\n## 1부\n복수의 시작',
  episode_outline: '# 회차 개요\n\n## 1화\n낙양에 도착한다.',
  style_guide: '# 문체 가이드\n\n## 시점\n3인칭 제한 시점',
};

export interface SeedApprovedDocsOptions {
  ownerId: string;
  clock: FakeClock;
  checkService: DocumentCheckService;
  approvalService: DocumentApprovalService;
  upTo?: DocumentType;
  verdict?: 'pass' | 'warn';
  contents?: Partial<Record<DocumentType, string>>;
  // 운영 항목이 쓰는 fake 어댑터. 없으면 새로 만든다
  adapters?: RealCopyrightAdapters;
}

// warn 판정용 P-CR-QT 응답: 본문 첫 줄을 가상 상표 이름으로 쓴 것으로 본다(R-TP-7 → trademark_person warn).
const inWorldTrademark = (content: string) => {
  const quote = (content.split('\n')[0] ?? '').replace(/^#+\s*/, '').trim();
  return {
    quotations: [],
    entities: [
      {
        entityType: 'trademark',
        name: quote,
        quote,
        usage: 'in_world_name',
        livingStatus: null,
        deathYear: null,
        reason: '실존 상표와 비슷한 가상 이름',
      },
    ],
    notes: [],
  };
};

// 14 2.5: ①부터 upTo까지 버전 추가 → D-08 제출 → J5(운영 항목 6종 + fake 어댑터, T-307) → D-10 승인.
// 마지막 문서의 승인 응답을 돌려준다.
export async function seedApprovedDocs(
  projectId: string,
  {
    ownerId,
    clock,
    checkService,
    approvalService,
    upTo = 'style_guide',
    verdict = 'pass',
    contents = {},
    adapters = createRealCopyrightAdapters(clock),
  }: SeedApprovedDocsOptions,
): Promise<ApprovedDocument> {
  const types = DOCUMENT_TYPES.slice(0, DOCUMENT_TYPES.indexOf(upTo) + 1);
  let last: ApprovedDocument | undefined;
  for (const type of types) {
    const content = contents[type] ?? SEED_DOC_CONTENT[type];
    await addVersion(ownerId, projectId, type, content, { now: new Date(clock.now()) });
    await clock.advance(1_000);
    const { jobId } = await checkService.submit(ownerId, projectId, type);
    await clock.advance(1_000);
    if (verdict === 'warn')
      adapters.llm.respond('QuotationTrademarkOutput', inWorldTrademark(content));
    await runRealDocumentCheck(jobId, clock, adapters);
    await clock.advance(1_000);
    last = await approvalService.approve(ownerId, projectId, type, {
      ...(verdict === 'warn' ? { reason: '일반 명사 조합이라 고유성이 낮음을 확인함' } : {}),
    });
  }
  if (last === undefined) throw new Error('seedApprovedDocs: 승인할 문서가 없음');
  return last;
}

export interface EnqueueGenerationOptions {
  mode?: 'generate' | 'revise';
  instruction?: string | null;
  now?: Date;
}

// TD-01 결과를 직접 만든다: 근거 맵(직접 의존 승인본, ①은 settings_rev)과 revise 기준 버전을 payload에 고정한 queued J1 행.
export async function enqueueDocumentGeneration(
  ownerId: string,
  projectId: string,
  type: DocumentType,
  { mode = 'generate', instruction = null, now = new Date() }: EnqueueGenerationOptions = {},
) {
  const rows = await db().select().from(documents).where(eq(documents.projectId, projectId));
  const [project] = await db()
    .select({ settingsRev: projects.settingsRev })
    .from(projects)
    .where(eq(projects.id, projectId));
  const doc = rows.find((row) => row.type === type);
  if (doc === undefined || project === undefined) throw new Error(`no ${type} row`);
  const statusMap = Object.fromEntries(
    rows.map((row) => [row.type, { status: row.status, approvedVersionId: row.approvedVersionId }]),
  ) as DocumentStatusMap;
  const id = uuidv7();
  await db().transaction((tx) =>
    createJobRow(tx, {
      id,
      ownerId,
      projectId,
      now,
      type: 'document_generation',
      target: { type: 'document', id: doc.id },
      payload: {
        type: 'document_generation',
        documentId: doc.id,
        docType: type,
        mode,
        instruction,
        basis: currentBasis(type, statusMap, project.settingsRev),
        baseVersionId: mode === 'revise' ? doc.currentVersionId : null,
        avoidReportId: null,
        planRevision: null,
      },
    }),
  );
  return id;
}

// 실제 LLM을 부르지 않는 J1용 fake(14 1.1-1). 생성 호출은 script()로 넣은 응답만 쓰고, 첫 단계 입력 필터 L2(P-IF)는
// 스크립트가 없으면 발견 0건 고정 응답(tests/fixtures/llm/generation/default/input_filter)을 쓴다.
export const createDocumentLlm = (clock: FakeClock) =>
  new FakeLlmClient({ clock, env: testLlmEnv(), fixturesRoot: 'tests/fixtures/llm/generation' });

// 생성 호출만(입력 필터 L2 호출 제외)
export const generationCalls = (llm: FakeLlmClient) =>
  llm.calls.filter((call) => call.task !== 'input_filter');

export interface RunGenerationOptions {
  queue?: QueuePort;
  publish?: PublishJobEvent;
  maxInputTokens?: number;
  cancelPollMs?: number;
}

// J1을 핸들러로 직접 실행한다(BullMQ 없이 jobs.id만 넘김).
export function runDocumentGeneration(
  jobId: string,
  clock: FakeClock,
  llm: FakeLlmClient,
  { queue, publish, maxInputTokens = 400_000, cancelPollMs }: RunGenerationOptions = {},
) {
  const handler = createDocumentGenerationHandler({
    db: db(),
    clock,
    publish: publish ?? (() => Promise.resolve()),
    llm,
    routingEnv: testLlmEnv(),
    maxInputTokens,
    checkSettings: { properNounMaxSearch: 30, searchCacheDays: 30 },
    random: () => 0.5,
    ...(queue === undefined ? {} : { queue }),
    ...(cancelPollMs === undefined ? {} : { cancelPollMs }),
  });
  const job = {
    name: 'document_generation',
    data: { jobId },
    attemptsMade: 0,
  } as unknown as Job<JobData>;
  return handler({ job, logger: createMemoryLogger().logger });
}
