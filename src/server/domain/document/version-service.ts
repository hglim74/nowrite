import 'server-only';

// 문서 버전 서비스(03 FR-124~126, 05 FR-370, 08 3.3 D-04~D-07). 직접 편집 저장·되돌리기(TD-05)는
// 08 1.4 순서(프로젝트 FOR UPDATE → 404 → 409 보관 → G-NOJOB → 상태 → 가드)로 한 트랜잭션에서 처리하고,
// 커밋 후 `entity.updated`를 발행한다. 앱 기본 인스턴스는 getDocumentVersionService()가 처음 부를 때 만든다.
import { createHash } from 'node:crypto';

import { and, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import { type Db, type DbOrTx, getDb, type Tx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { documents, documentVersions, jobs } from '@/db/schema';
import type {
  CopyrightVerdict,
  CreatedBy,
  DocumentStatus,
  DocumentType,
  DocumentVersionSource,
} from '@/db/schema/enums';
import type { DocumentBasis, InputFilterResult, StructureWarning } from '@/db/schema/json-types';
import { charCount, normalizeNewlines } from '@/lib/text';
import { lockProjectForChange, type ProjectRow, touchProject } from '@/server/domain/project';
import {
  ConflictError,
  type DomainError,
  ERROR_CODES,
  type ErrorCodeWithStatus,
  GateError,
  NotFoundError,
  ValidationError,
} from '@/server/errors';
import { createProjectEventPublisher, type PublishProjectEvent } from '@/server/events/publisher';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { type Clock, systemClock } from '@/server/lib/clock';

import { type DocumentSummary, getDocumentBoard } from './board';
import type { DocumentStatusMap } from './dependencies';
import type {
  ListDocumentVersionsQuery,
  RevertDocumentBody,
  SaveDocumentContentBody,
} from './schemas';
import { type DocumentStateSnapshot, type GuardFailure, transitionDocument } from './state-machine';
import { parseDocument, validateDocumentStructure } from './structure';
import {
  type DocumentVersionRow,
  findDocumentVersion,
  insertDocumentVersion,
  latestVerdictsOf,
  listDocumentVersionRows,
  nextVersionNo,
} from './version-repository';

// 08 3.3 D-02 `DocumentVersion`(D-06 응답)
export interface DocumentVersionView {
  id: string;
  versionNo: number;
  content: string;
  contentHash: string;
  charCount: number;
  createdBy: CreatedBy;
  source: DocumentVersionSource;
  revertedFromVersionId: string | null;
  basisSnapshot: DocumentBasis | null;
  inputFilterResult: InputFilterResult | null;
  jobId: string | null;
  createdAt: string;
}

// 08 3.3 D-05 목록 항목
export interface DocumentVersionItem {
  id: string;
  versionNo: number;
  createdBy: CreatedBy;
  source: DocumentVersionSource;
  charCount: number;
  contentHash: string;
  verdict: CopyrightVerdict | null;
  isApproved: boolean;
  instruction: string | null;
  createdAt: string;
}

export interface DocumentVersionList {
  items: DocumentVersionItem[];
  nextCursor: string | null;
}

// D-04·D-07 응답(D-53). 저장 응답에 구조 검사 경고를 싣는다(03 FR-124, D-716).
export type SavedDocumentVersion =
  | {
      changed: true;
      document: DocumentSummary;
      version: { id: string; versionNo: number };
      structureWarnings: StructureWarning[];
    }
  | { changed: false; document: DocumentSummary };

export type LoadDocumentSummary = (
  ownerId: string,
  project: { id: string; settingsRev: number },
  docType: DocumentType,
) => Promise<DocumentSummary>;

export interface DocumentVersionServiceDeps {
  db: Db;
  clock: Clock;
  logger: Logger;
  publish: PublishProjectEvent;
  // 커밋 후 응답용 요약(08 3.3 DocumentSummary). 기본은 보드에서 그 문서를 고른다.
  loadSummary: LoadDocumentSummary;
}

export interface DocumentVersionService {
  saveContent(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: SaveDocumentContentBody,
  ): Promise<SavedDocumentVersion>;
  revert(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: RevertDocumentBody,
  ): Promise<SavedDocumentVersion>;
  listVersions(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    query: ListDocumentVersionsQuery,
  ): Promise<DocumentVersionList>;
  getVersion(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    versionId: string,
  ): Promise<DocumentVersionView>;
}

// 03 FR-125 contentHash: 정규화된 content의 UTF-8 바이트 SHA-256(hex).
export const documentContentHash = (content: string): string =>
  createHash('sha256').update(content, 'utf8').digest('hex');

// versionNo 내림차순 키셋 커서(08 1.6, D-111). 정렬 키 하나를 base64url JSON으로 감싼다.
export const encodeVersionsCursor = (versionNo: number): string =>
  Buffer.from(JSON.stringify([versionNo]), 'utf8').toString('base64url');

export const decodeVersionsCursor = (value: string): number | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 1) return null;
    const [versionNo] = parsed as unknown[];
    if (typeof versionNo !== 'number' || !Number.isSafeInteger(versionNo) || versionNo < 1) {
      return null;
    }
    // 재인코딩 결과가 같아야 한다(공백·다른 표기 거부).
    return encodeVersionsCursor(versionNo) === value ? versionNo : null;
  } catch {
    return null;
  }
};

const invalidCursor = () =>
  new ValidationError('VALIDATION_ERROR', {
    details: {
      fields: [{ field: 'cursor', code: 'custom', message: '커서 형식이 올바르지 않습니다.' }],
    },
  });

// 상태 머신 가드 실패(Result) → 도메인 에러(08 1.4). 코드의 HTTP 상태로 클래스를 고른다.
const guardError = ({ code, details }: GuardFailure): DomainError => {
  const options = details === undefined ? {} : { details };
  switch (ERROR_CODES[code].status) {
    case 400:
      return new ValidationError(code as ErrorCodeWithStatus<400>, options);
    case 404:
      return new NotFoundError(code as ErrorCodeWithStatus<404>, options);
    case 422:
      return new GateError(code as ErrorCodeWithStatus<422>, options);
    default:
      return new ConflictError(code as ErrorCodeWithStatus<409>, options);
  }
};

type DocumentRow = typeof documents.$inferSelect;

const toSnapshot = (row: DocumentRow): DocumentStateSnapshot => ({
  ...row,
  // 저장 행의 check_entry는 CHECK(07 documents)로 draft·stale·null만 남는다.
  checkEntry: row.checkEntry as DocumentStateSnapshot['checkEntry'],
});

const toView = (row: DocumentVersionRow): DocumentVersionView => ({
  id: row.id,
  versionNo: row.versionNo,
  content: row.content,
  contentHash: row.contentHash,
  charCount: row.charCount,
  createdBy: row.createdBy,
  source: row.source,
  revertedFromVersionId: row.revertedFromVersionId,
  basisSnapshot: row.basisSnapshot,
  inputFilterResult: row.inputFilterResult,
  jobId: row.jobId,
  createdAt: row.createdAt.toISOString(),
});

// 문서 행(프로젝트당 type별 1행, 03 FR-103). 행이 없으면 프로젝트가 없거나 다른 소유자의 것이다.
async function findDocumentRow(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  docType: DocumentType,
): Promise<DocumentRow | null> {
  const [row] = await scoped(db, ownerId)
    .select()
    .from(documents, eq(documents.projectId, projectId), eq(documents.type, docType))
    .limit(1);
  return row ?? null;
}

// G-NOJOB(02 1.4): 문서 대상 queued·running 작업. 색인 작업은 버전 대상이라 걸리지 않는다(D-96).
async function hasActiveDocumentJob(tx: Tx, ownerId: string, documentId: string) {
  const count = await scoped(tx, ownerId).count(
    jobs,
    eq(jobs.targetType, 'document'),
    eq(jobs.targetId, documentId),
    inArray(jobs.status, ['queued', 'running']),
  );
  return count > 0;
}

// FR-110 구조 검사 입력. ⑤ 떡밥 ID 검사는 ④ 승인본의 떡밥 ID를 쓰고, 승인본이 없으면 건너뛴다(D-715).
async function structureProjectOf(
  tx: Tx,
  ownerId: string,
  project: ProjectRow,
  docType: DocumentType,
) {
  let approvedForeshadowingIds: string[] | null = null;
  if (docType === 'episode_outline') {
    const [arc] = await scoped(tx, ownerId)
      .select({ content: documentVersions.content })
      .from(documents, eq(documents.projectId, project.id), eq(documents.type, 'arc_structure'))
      .innerJoin(
        documentVersions,
        and(
          eq(documentVersions.id, documents.approvedVersionId),
          eq(documentVersions.ownerId, ownerId),
        ),
      )
      .limit(1);
    if (arc !== undefined) {
      const parsed = parseDocument('arc_structure', arc.content);
      approvedForeshadowingIds =
        parsed.type === 'arc_structure'
          ? (parsed.data.foreshadowing ?? []).map((item) => item.id)
          : null;
    }
  }
  return {
    totalEpisodes: project.totalEpisodes,
    forbiddenElements: project.forbiddenElements,
    approvedForeshadowingIds,
  };
}

interface SaveInput {
  event: 'human_edit_saved' | 'reverted';
  content: string;
  baseVersionId: string | undefined;
  // 되돌리기 원본(D-54). 편집 저장이면 null.
  original: DocumentVersionRow | null;
}

type TxResult =
  | {
      changed: true;
      project: ProjectRow;
      documentId: string;
      prevStatus: DocumentStatus;
      status: DocumentStatus;
      version: DocumentVersionRow;
    }
  | { changed: false; project: ProjectRow };

export function createDocumentVersionService({
  db,
  clock,
  logger,
  publish,
  loadSummary,
}: DocumentVersionServiceDeps): DocumentVersionService {
  // TD-05 공통 처리. 프로젝트·문서 잠금 뒤 `resolveOriginal`(되돌리기 대상 조회, 404)을 보관 확인보다 먼저 한다(08 3.3 D-07).
  async function saveVersion(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    prepare: (tx: Tx, doc: DocumentRow) => Promise<SaveInput>,
  ): Promise<SavedDocumentVersion> {
    const now = new Date(clock.now());
    const result = await db.transaction(async (tx): Promise<TxResult> => {
      const project = await lockProjectForChange(tx, ownerId, projectId, true);
      // 문서 6행을 잠근다(같은 프로젝트의 다른 상태 변경과 직렬화, D-716).
      const rows = await scoped(tx, ownerId)
        .select()
        .from(documents, eq(documents.projectId, projectId))
        .for('update');
      const doc = rows.find((row) => row.type === docType);
      if (doc === undefined) {
        throw new Error(`[document] 프로젝트 ${projectId}에 ${docType} 문서 행이 없음`);
      }
      const input = await prepare(tx, doc);
      if (project.archivedAt !== null) throw new ConflictError('PROJECT_ARCHIVED');

      const content = normalizeNewlines(input.content);
      const contentHash = documentContentHash(content);
      const chars = charCount(content);
      const current =
        doc.currentVersionId === null
          ? null
          : await findDocumentVersion(tx, ownerId, doc.id, doc.currentVersionId);

      // G-NOJOB → 상태 허용 → (VERSION_CONFLICT) → 길이(08 3.3 D-04 가드 순서)
      const transition = transitionDocument(
        toSnapshot(doc),
        { type: input.event, charCount: chars },
        {
          hasActiveJob: await hasActiveDocumentJob(tx, ownerId, doc.id),
          hasRunningEpisodeJob: false,
          documents: Object.fromEntries(
            rows.map((row) => [
              row.type,
              { status: row.status, approvedVersionId: row.approvedVersionId },
            ]),
          ) as DocumentStatusMap,
          projectSettingsRev: project.settingsRev,
          currentVersion: current,
          blockedContentHashes: [],
          latestReport: null,
        },
      );
      if (!transition.ok && transition.error.code !== 'VALIDATION_ERROR') {
        throw guardError(transition.error);
      }
      if (input.baseVersionId !== undefined && input.baseVersionId !== doc.currentVersionId) {
        throw new ConflictError('VERSION_CONFLICT', {
          details: {
            currentVersionId: current?.id ?? null,
            currentVersionNo: current?.versionNo ?? null,
          },
        });
      }
      if (!transition.ok) throw guardError(transition.error);

      // D-53: 정규화 후 해시가 현재 버전과 같으면 버전·상태를 바꾸지 않는다.
      if (current?.contentHash === contentHash) {
        return { changed: false, project };
      }

      const versionNo = await nextVersionNo(tx, ownerId, doc.id);
      const version = await insertDocumentVersion(tx, {
        id: uuidv7(),
        ownerId,
        projectId,
        documentId: doc.id,
        documentType: docType,
        versionNo,
        content,
        contentHash,
        charCount: chars,
        createdBy: input.original?.createdBy ?? 'human',
        source: input.event === 'reverted' ? 'revert' : 'human_edit',
        instruction: null,
        revertedFromVersionId: input.original?.id ?? null,
        // 사람·되돌리기 버전은 저장 시점 문서의 basis 복사(03 FR-125)
        basisSnapshot: doc.basis,
        jobId: null,
        model: null,
        structureWarnings: validateDocumentStructure(
          docType,
          content,
          await structureProjectOf(tx, ownerId, project, docType),
        ),
        inputFilterResult: null,
        createdAt: now,
      });
      // approved_version_id·basis·stale_*는 유지한다(02 2.4, 07 5.5 갱신 규칙).
      await tx
        .update(documents)
        .set({ status: transition.value.next, currentVersionId: version.id, updatedAt: now })
        .where(ownedBy(documents, ownerId, eq(documents.id, doc.id)));
      await touchProject(tx, ownerId, projectId, now);
      return {
        changed: true,
        project,
        documentId: doc.id,
        prevStatus: doc.status,
        status: transition.value.next,
        version,
      };
    });

    const boardProject = { id: projectId, settingsRev: result.project.settingsRev };
    if (!result.changed) {
      return { changed: false, document: await loadSummary(ownerId, boardProject, docType) };
    }
    // 커밋 후 발행(08 1.4 순서 6). 실패는 warn으로 남기고 무시한다(DB가 진실 원천).
    try {
      await publish(
        projectId,
        'entity.updated',
        {
          entityType: 'document',
          entityId: result.documentId,
          docType,
          status: result.status,
          prevStatus: result.prevStatus,
          transition: 'TD-05',
          cause: { kind: 'user' },
        },
        now,
      );
    } catch (error) {
      logger.warn({ event: 'infra.redis_error', projectId, err: error }, 'event publish failed');
    }
    return {
      changed: true,
      document: await loadSummary(ownerId, boardProject, docType),
      version: { id: result.version.id, versionNo: result.version.versionNo },
      structureWarnings: result.version.structureWarnings,
    };
  }

  function saveContent(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: SaveDocumentContentBody,
  ) {
    return saveVersion(ownerId, projectId, docType, () =>
      Promise.resolve({
        event: 'human_edit_saved',
        content: body.content,
        baseVersionId: body.baseVersionId,
        original: null,
      }),
    );
  }

  function revert(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: RevertDocumentBody,
  ) {
    return saveVersion(ownerId, projectId, docType, async (tx, doc) => {
      const original = await findDocumentVersion(tx, ownerId, doc.id, body.versionId);
      if (original === null) throw new NotFoundError('DOCUMENT_VERSION_NOT_FOUND');
      return {
        event: 'reverted',
        content: original.content,
        baseVersionId: body.baseVersionId,
        original,
      };
    });
  }

  async function requireDocument(ownerId: string, projectId: string, docType: DocumentType) {
    const doc = await findDocumentRow(db, ownerId, projectId, docType);
    if (doc === null) throw new NotFoundError('PROJECT_NOT_FOUND');
    return doc;
  }

  async function listVersions(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    query: ListDocumentVersionsQuery,
  ): Promise<DocumentVersionList> {
    const beforeVersionNo =
      query.cursor === undefined ? undefined : decodeVersionsCursor(query.cursor);
    if (beforeVersionNo === null) throw invalidCursor();
    const doc = await requireDocument(ownerId, projectId, docType);
    const rows = await listDocumentVersionRows(db, ownerId, doc.id, {
      limit: query.limit,
      ...(beforeVersionNo === undefined ? {} : { beforeVersionNo }),
    });
    const page = rows.slice(0, query.limit);
    // 그 버전 대상 최신 보고서 판정(02 6.2). 검사 중 표시는 보드·에디터가 활성 작업으로 만든다.
    const verdicts = await latestVerdictsOf(
      db,
      ownerId,
      page.map((row) => row.id),
    );
    const last = page.at(-1);
    return {
      items: page.map((row) => ({
        id: row.id,
        versionNo: row.versionNo,
        createdBy: row.createdBy,
        source: row.source,
        charCount: row.charCount,
        contentHash: row.contentHash,
        verdict: verdicts.get(row.id) ?? null,
        isApproved: row.id === doc.approvedVersionId,
        instruction: row.instruction,
        createdAt: row.createdAt.toISOString(),
      })),
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodeVersionsCursor(last.versionNo)
          : null,
    };
  }

  async function getVersion(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    versionId: string,
  ): Promise<DocumentVersionView> {
    const doc = await requireDocument(ownerId, projectId, docType);
    const row = await findDocumentVersion(db, ownerId, doc.id, versionId);
    if (row === null) throw new NotFoundError('DOCUMENT_VERSION_NOT_FOUND');
    return toView(row);
  }

  return { saveContent, revert, listVersions, getVersion };
}

// 보드(08 3.3)에서 문서 하나의 요약을 고른다. 활성 작업 목록은 작업 서비스가 준다.
export const loadDocumentSummary: LoadDocumentSummary = async (ownerId, project, docType) => {
  const { documents: summaries } = await getDocumentBoard(ownerId, project);
  const summary = summaries.find((item) => item.type === docType);
  if (summary === undefined) throw new Error(`[document] ${docType} 문서 요약이 없음`);
  return summary;
};

const globalForDocumentVersions = globalThis as typeof globalThis & {
  __nowriteDocumentVersionService?: DocumentVersionService;
};

export function getDocumentVersionService(): DocumentVersionService {
  globalForDocumentVersions.__nowriteDocumentVersionService ??= createDocumentVersionService({
    db: getDb(),
    clock: systemClock,
    logger: defaultLogger,
    publish: createProjectEventPublisher(),
    loadSummary: loadDocumentSummary,
  });
  return globalForDocumentVersions.__nowriteDocumentVersionService;
}

export const saveDocumentContent: DocumentVersionService['saveContent'] = (...args) =>
  getDocumentVersionService().saveContent(...args);
export const revertDocument: DocumentVersionService['revert'] = (...args) =>
  getDocumentVersionService().revert(...args);
export const listDocumentVersions: DocumentVersionService['listVersions'] = (...args) =>
  getDocumentVersionService().listVersions(...args);
export const getDocumentVersion: DocumentVersionService['getVersion'] = (...args) =>
  getDocumentVersionService().getVersion(...args);
