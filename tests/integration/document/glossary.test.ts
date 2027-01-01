// 설정 사전 교체(03 FR-160)·D-13 검색(03 FR-161)·TD-11 부수효과 J10·J11 등록·seedApprovedDocs(T-208 B).
// 문서는 seedApprovedDocs로 제출 → J5(fake 항목) → 승인 서비스 경로를 밟아 만든다(14 2.5).
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as loginPost } from '@/app/api/auth/login/route';
import { GET as dictionaryGet } from '@/app/api/projects/[projectId]/dictionary/route';
import { PUT as contentPut } from '@/app/api/projects/[projectId]/documents/[docType]/content/route';
import { getDb } from '@/db/client';
import { dictionaryEntries, jobs } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  createDocumentApprovalService,
  createDocumentCheckService,
  createDocumentVersionService,
  type DocumentApprovalService,
  type DocumentCheckService,
  type DocumentVersionService,
  loadDocumentSummary,
} from '@/server/domain/document';
import type { ProjectService } from '@/server/domain/project';

import {
  installTestAuth,
  loginRequest,
  routeCtx,
  sessionCookieFrom,
  TEST_OWNER_PASSWORD,
  type TestAuth,
} from '../../helpers/auth';
import {
  docRow,
  runDocumentCheck,
  SEED_DOC_CONTENT,
  seedApprovedDocs,
} from '../../helpers/documents';
import { createMemoryQueue, createTestProjectService, seedProject } from '../../helpers/factories';
import { FakeClock } from '../../helpers/fake-clock';
import { createMemoryLogger } from '../../helpers/memory-logger';

vi.mock('next/server', () => ({ connection: vi.fn(() => Promise.resolve()) }));

const ORIGIN = 'http://localhost:3000';

const globals = globalThis as typeof globalThis & {
  __nowriteProjectService?: ProjectService;
  __nowriteDocumentVersionService?: DocumentVersionService;
  __nowriteDocumentCheckService?: DocumentCheckService;
  __nowriteDocumentApprovalService?: DocumentApprovalService;
};

let auth: TestAuth;
let clock: FakeClock;
let cookie: string;
let ownerId: string;
let queue: ReturnType<typeof createMemoryQueue>;
let checkService: DocumentCheckService;
let approvalService: DocumentApprovalService;

const db = () => getDb();

type Json = Record<string, unknown>;

interface DictionaryBody {
  items: {
    id: string;
    name: string;
    aliases: string[];
    kind: string;
    role: string | null;
    matchRank: number | null;
    source: { docType: DocumentType; versionNo: number; section: string; stale: boolean };
  }[];
  nextCursor: string | null;
  truncated: boolean;
}

const search = (projectId: string, query = '') =>
  dictionaryGet(
    new Request(`${ORIGIN}/api/projects/${projectId}/dictionary${query}`, {
      method: 'GET',
      headers: new Headers({ origin: ORIGIN, cookie }),
    }),
    { params: Promise.resolve({ projectId }) },
  );

const searchOk = async (projectId: string, query = '') => {
  const res = await search(projectId, query);
  expect(res.status).toBe(200);
  return (await res.json()) as DictionaryBody;
};

const seed = () =>
  seedProject({ ownerId, service: createTestProjectService(clock, queue) }).then(
    (seeded) => seeded.projectId,
  );

const approveDocs = (
  projectId: string,
  upTo: DocumentType,
  contents: Partial<Record<DocumentType, string>> = {},
) => seedApprovedDocs(projectId, { ownerId, clock, checkService, approvalService, upTo, contents });

const entriesOf = (projectId: string, sourceType?: 'worldbuilding' | 'characters') =>
  db()
    .select()
    .from(dictionaryEntries)
    .where(
      sourceType === undefined
        ? eq(dictionaryEntries.projectId, projectId)
        : and(
            eq(dictionaryEntries.projectId, projectId),
            eq(dictionaryEntries.sourceDocumentType, sourceType),
          ),
    );

const indexJobsOf = (projectId: string) =>
  db()
    .select()
    .from(jobs)
    .where(
      and(eq(jobs.projectId, projectId), inArray(jobs.type, ['text_index', 'embedding_index'])),
    );

const GLOSSARY_7 = [
  '# 세계관 설정',
  '',
  '## 고유명사 사전',
  '| 용어 | 분류 | 설명 | 별칭 |',
  '|---|---|---|---|',
  '| 낙양 | 지명 | 중원의 고도 | |',
  '| 개봉 | 지명 | 황도 | 변경 |',
  '| 천산 | 지명 | 서역의 산맥 | |',
  '| 천마신교 | 조직 | 서역의 거대 교단 | 마교 |',
  '| 무림맹 | 조직 | 정파 연합. 이서준을 쫓는다 | |',
  '| 천마신공 | 능력 | 교주 전승 무공 | |',
  '| 이형환위 | 능력 | 신법 | |',
].join('\n');

const characters = (mains: readonly string[]) =>
  [
    '# 인물 설정',
    '',
    '## 주연',
    ...mains.flatMap((name) => [
      `### ${name}`,
      '- **역할**: 주연',
      `- **성격**: ${name}의 성격`,
      '',
    ]),
    '## 조연',
    '### 한설',
    '- **역할**: 동료',
    '- **성격**: 쾌활함',
  ].join('\n');

const editContent = async (projectId: string, docType: DocumentType, content: string) => {
  const res = await contentPut(
    new Request(`${ORIGIN}/api/projects/${projectId}/documents/${docType}/content`, {
      method: 'PUT',
      headers: new Headers({ origin: ORIGIN, cookie, 'content-type': 'application/json' }),
      body: JSON.stringify({ content }),
    }),
    { params: Promise.resolve({ projectId, docType }) },
  );
  expect(res.status).toBe(200);
};

// ③을 새 본문으로 편집 → 제출 → 검사 → 승인한다(재승인).
const reapprove = async (projectId: string, docType: DocumentType, content: string) => {
  await editContent(projectId, docType, content);
  await clock.advance(1_000);
  const { jobId } = await checkService.submit(ownerId, projectId, docType);
  await clock.advance(1_000);
  await runDocumentCheck(jobId, clock);
  await clock.advance(1_000);
  return approvalService.approve(ownerId, projectId, docType, {});
};

beforeAll(async () => {
  clock = new FakeClock(Date.UTC(2027, 0, 1, 3, 0));
  auth = installTestAuth(clock);
  ({ id: ownerId } = await auth.service.createOwner('owner', TEST_OWNER_PASSWORD));
  cookie = sessionCookieFrom(
    await loginPost(loginRequest({ loginId: 'owner', password: TEST_OWNER_PASSWORD }), routeCtx()),
  );
});

afterAll(() => {
  auth.dispose();
});

beforeEach(() => {
  queue = createMemoryQueue();
  const publish = () => Promise.resolve();
  const logger = createMemoryLogger().logger;
  globals.__nowriteProjectService = createTestProjectService(clock, queue);
  globals.__nowriteDocumentVersionService = createDocumentVersionService({
    db: db(),
    clock,
    logger,
    publish,
    loadSummary: loadDocumentSummary,
  });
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
  globals.__nowriteDocumentCheckService = checkService;
  globals.__nowriteDocumentApprovalService = approvalService;
});

afterEach(() => {
  delete globals.__nowriteProjectService;
  delete globals.__nowriteDocumentVersionService;
  delete globals.__nowriteDocumentCheckService;
  delete globals.__nowriteDocumentApprovalService;
});

describe('seedApprovedDocs·TD-11 부수효과(T-208)', () => {
  it('FR-151 seedApprovedDocs로 ①~⑥ 승인 → writingGate.open = true', async () => {
    const projectId = await seed();
    const last = await approveDocs(projectId, 'style_guide');
    expect(last.document).toMatchObject({ type: 'style_guide', status: 'approved' });
    expect(last.impact.writingGate).toEqual({ open: true, blockingDocuments: [] });
  });

  it('TD-11 J10·J11: 첫 승인마다 승인 버전 대상 text_index·embedding_index를 등록하고 커밋 뒤 큐에 넣는다', async () => {
    const projectId = await seed();
    await approveDocs(projectId, 'worldbuilding');
    const rows = await indexJobsOf(projectId);
    expect(rows).toHaveLength(4);
    const worldbuilding = await docRow(projectId, 'worldbuilding');
    const forWorldbuilding = rows.filter((row) => row.targetId === worldbuilding.approvedVersionId);
    expect(forWorldbuilding.map((row) => row.type).sort()).toEqual([
      'embedding_index',
      'text_index',
    ]);
    for (const row of forWorldbuilding) {
      expect(row).toMatchObject({
        status: 'queued',
        queue: 'maintenance',
        targetType: 'document_version',
        payload: {
          type: row.type,
          sourceType: 'document',
          sourceId: worldbuilding.id,
          versionId: worldbuilding.approvedVersionId,
        },
      });
      expect(queue.added).toContainEqual({ queue: 'maintenance', jobId: row.id });
    }
  });

  it('TD-11 AC-140-2 승인 내용 해시가 같은 재승인은 J10·J11을 다시 등록하지 않는다', async () => {
    const projectId = await seed();
    await approveDocs(projectId, 'project_brief');
    expect(await indexJobsOf(projectId)).toHaveLength(2);
    // 다른 내용으로 편집했다가 승인본 내용으로 되돌려 같은 해시로 재승인한다.
    await editContent(projectId, 'project_brief', `${SEED_DOC_CONTENT.project_brief}\n수정`);
    const result = await reapprove(projectId, 'project_brief', SEED_DOC_CONTENT.project_brief);
    expect(result.impact.contentChanged).toBe(false);
    expect(await indexJobsOf(projectId)).toHaveLength(2);
  });
});

describe('FR-160 설정 사전 교체(TD-11 부수효과)', () => {
  it('GWT-160-1 AC-160-1 TD-11 ② 승인본 고유명사 표 7행 → 사전 항목 7개(지명 3·조직 2·능력 2), dictionaryUpdated = true', async () => {
    const projectId = await seed();
    const result = await approveDocs(projectId, 'worldbuilding', { worldbuilding: GLOSSARY_7 });
    expect(result.impact.dictionaryUpdated).toBe(true);
    const entries = await entriesOf(projectId);
    expect(entries).toHaveLength(7);
    const kinds = Object.groupBy(entries, (entry) => entry.kind);
    expect([kinds.place?.length, kinds.organization?.length, kinds.ability?.length]).toEqual([
      3, 2, 2,
    ]);
    const worldbuilding = await docRow(projectId, 'worldbuilding');
    expect(
      entries.every((entry) => entry.sourceVersionId === worldbuilding.approvedVersionId),
    ).toBe(true);
  });

  it('AC-160-2 ② 편집 후 draft → 사전 항목은 이전 승인본 기준 그대로', async () => {
    const projectId = await seed();
    await approveDocs(projectId, 'worldbuilding', { worldbuilding: GLOSSARY_7 });
    const before = await entriesOf(projectId);
    await editContent(projectId, 'worldbuilding', `${GLOSSARY_7}\n| 소림사 | 조직 | 불문 | |`);
    expect((await docRow(projectId, 'worldbuilding')).status).toBe('draft');
    const after = await entriesOf(projectId);
    expect(after.map((entry) => entry.id).sort()).toEqual(before.map((entry) => entry.id).sort());
  });

  it('AC-160-3 ③ 재승인(주연 2→3명) → ③ 출처 항목만 새 승인본 기준으로 교체, ② 출처 항목 불변', async () => {
    const projectId = await seed();
    await approveDocs(projectId, 'characters', {
      worldbuilding: GLOSSARY_7,
      characters: characters(['이서준', '백리현']),
    });
    const glossaryBefore = await entriesOf(projectId, 'worldbuilding');
    expect(await entriesOf(projectId, 'characters')).toHaveLength(3);

    const result = await reapprove(
      projectId,
      'characters',
      characters(['이서준', '백리현', '진소소']),
    );
    expect(result.impact.dictionaryUpdated).toBe(true);
    const people = await entriesOf(projectId, 'characters');
    const approved = await docRow(projectId, 'characters');
    expect(people.filter((entry) => entry.role === 'main').map((entry) => entry.name)).toEqual([
      '이서준',
      '백리현',
      '진소소',
    ]);
    expect(people.every((entry) => entry.sourceVersionId === approved.approvedVersionId)).toBe(
      true,
    );
    const glossaryAfter = await entriesOf(projectId, 'worldbuilding');
    expect(glossaryAfter.map((entry) => entry.id).sort()).toEqual(
      glossaryBefore.map((entry) => entry.id).sort(),
    );
  });
});

describe('D-13 GET …/dictionary(FR-161)', () => {
  const seedDictionary = async () => {
    const projectId = await seed();
    await approveDocs(projectId, 'characters', {
      worldbuilding: GLOSSARY_7,
      characters: characters(['이서준', '백리현']),
    });
    return projectId;
  };

  it('GWT-161-1 AC-161-1 D-13 항목 "천마신교"(별칭 "마교"), 검색어 "마교" → 1순위 천마신교', async () => {
    const projectId = await seedDictionary();
    const body = await searchOk(projectId, `?q=${encodeURIComponent('마교')}`);
    expect(body.items[0]).toMatchObject({
      name: '천마신교',
      aliases: ['마교'],
      kind: 'organization',
      matchRank: 1,
      source: { docType: 'worldbuilding', versionNo: 1, section: '고유명사 사전', stale: false },
    });
    expect(body.truncated).toBe(false);
  });

  it('AC-161-2 VALIDATION_ERROR 검색어 51자 → 400', async () => {
    const projectId = await seedDictionary();
    const res = await search(projectId, `?q=${encodeURIComponent('가'.repeat(51))}`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: Json }).error.code).toBe('VALIDATION_ERROR');
    expect((await search(projectId, `?q=${encodeURIComponent('가'.repeat(50))}`)).status).toBe(200);
  });

  it('AC-161-3 이름 "이서준"(③)과 설명에 "이서준"이 든 ② 항목 → ③ 항목이 먼저', async () => {
    const projectId = await seedDictionary();
    const body = await searchOk(projectId, `?q=${encodeURIComponent('이서준')}`);
    expect(body.items.map((item) => [item.name, item.source.docType, item.matchRank])).toEqual([
      ['이서준', 'characters', 1],
      ['무림맹', 'worldbuilding', 4],
    ]);
  });

  it('FR-161 빈 검색어는 필터에 맞는 항목을 이름 가나다순 페이지로 보여 주고 커서로 잇는다', async () => {
    const projectId = await seedDictionary();
    const first = await searchOk(projectId, '?limit=4');
    expect(first.items.map((item) => item.name)).toEqual(['개봉', '낙양', '무림맹', '백리현']);
    expect(first.items.every((item) => item.matchRank === null)).toBe(true);
    expect(first.nextCursor).not.toBeNull();
    const rest = await searchOk(
      projectId,
      `?limit=50&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
    );
    expect(rest.items.map((item) => item.name)).toEqual([
      '이서준',
      '이형환위',
      '천마신공',
      '천마신교',
      '천산',
      '한설',
    ]);
    expect(rest.nextCursor).toBeNull();
  });

  it('FR-161 kind·role 필터(인물 주연·조연)', async () => {
    const projectId = await seedDictionary();
    const places = await searchOk(projectId, '?kind=place');
    expect(places.items.map((item) => item.name)).toEqual(['개봉', '낙양', '천산']);
    const supporting = await searchOk(projectId, '?kind=person&role=supporting');
    expect(supporting.items.map((item) => item.name)).toEqual(['한설']);
  });

  it('FR-161 출처 문서가 stale이면 source.stale = true', async () => {
    const projectId = await seedDictionary();
    // ② 재승인(내용 변경) → ③ TD-13 stale
    await reapprove(projectId, 'worldbuilding', `${GLOSSARY_7}\n| 소림사 | 조직 | 불문 | |`);
    expect((await docRow(projectId, 'characters')).status).toBe('stale');
    const body = await searchOk(projectId, `?q=${encodeURIComponent('이서준')}`);
    expect(body.items[0]?.source).toMatchObject({ docType: 'characters', stale: true });
  });

  it('FR-161 VALIDATION_ERROR 검색어와 커서를 함께 보내면 400', async () => {
    const projectId = await seedDictionary();
    const first = await searchOk(projectId, '?limit=1');
    const res = await search(
      projectId,
      `?q=a&cursor=${encodeURIComponent(first.nextCursor ?? '')}`,
    );
    expect(res.status).toBe(400);
  });

  it('PROJECT_NOT_FOUND 없는 프로젝트 → 404', async () => {
    const res = await search('01900000-0000-7000-8000-000000000000');
    expect(res.status).toBe(404);
  });
});
