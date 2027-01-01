import 'server-only';

// 문서 승인·수정 요청·승인 이력(03 FR-130~132·FR-140, 02 TD-11~13·6.4, 08 3.3 D-10~D-12).
// 승인·수정 요청은 08 1.4 순서(프로젝트 FOR UPDATE → 404 → 문서 6행 FOR UPDATE → 409 보관 → 상태 머신 가드)로
// 한 트랜잭션에서 Approval 기록·문서 갱신·stale 전파(TD-13)를 끝내고, 커밋 뒤 entity.updated를 발행한다.
// ②③ 승인은 같은 트랜잭션에서 설정 사전을 교체하고(FR-160), 승인 내용이 바뀌면 J10·J11을 등록해 커밋 뒤 큐에 넣는다.
// 진행 중 회차 리셋(TE-18)은 T-409가 더한다(D-724, D-725).
import { and, eq, inArray } from 'drizzle-orm';

import { type Db, type DbOrTx, getDb, type Tx } from '@/db/client';
import { ownedBy, scoped } from '@/db/owner-scope';
import { documents, episodes } from '@/db/schema';
import type {
  ApprovalDecision,
  DocumentStatus,
  DocumentType,
  StaleReason,
} from '@/db/schema/enums';
import {
  type ApprovalsCursor,
  type DocumentApprovalItem,
  listDocumentApprovalRows,
  recordDocumentApproval,
} from '@/server/domain/approval';
import { findLatestReportForVersion } from '@/server/domain/copyright';
import { lockProjectForChange, touchProject } from '@/server/domain/project';
import { ConflictError, NotFoundError, ValidationError } from '@/server/errors';
import { createProjectEventPublisher, type PublishProjectEvent } from '@/server/events/publisher';
import {
  createJobRow,
  type DispatchRef,
  dispatchJobs,
  getQueuePort,
  type QueuePort,
} from '@/server/jobs/queue';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import { type Clock, systemClock } from '@/server/lib/clock';

import { type ApprovalImpact, computeApprovalImpact } from './approval-impact';
import { computeStaleTargets, shouldPropagateStale } from './dependencies';
import { isDictionarySource } from './dictionary';
import { replaceDictionaryEntries } from './dictionary-service';
import type {
  ApproveDocumentBody,
  ListDocumentApprovalsQuery,
  RequestDocumentChangesBody,
} from './schemas';
import { type DocumentEffect, transitionDocument } from './state-machine';
import {
  type DocumentRow,
  findDocumentRow,
  guardError,
  hasActiveDocumentJob,
  lockProjectDocuments,
  statusMapOf,
  toSnapshot,
} from './transition-helpers';
import { findDocumentVersion } from './version-repository';
import { evaluateWritingGate, type WritingGate } from './writing-gate';

// 08 3.3 D-10 응답(200)
export interface ApprovedDocument {
  document: { type: DocumentType; status: DocumentStatus; approvedVersionNo: number };
  approval: ApprovalView;
  impact: {
    contentChanged: boolean;
    staleDocuments: DocumentType[];
    resetEpisodes: { number: number; from: string }[];
    dictionaryUpdated: boolean;
    writingGate: WritingGate;
  };
}

export interface ApprovalView {
  id: string;
  decision: ApprovalDecision;
  reason: string | null;
  copyrightReportId: string | null;
}

// 08 3.3 D-11 응답(200)
export interface DocumentChangesRequested {
  document: { type: DocumentType; status: DocumentStatus; currentVersionNo: number | null };
  approval: ApprovalView;
}

// 08 3.3 D-12 응답(200)
export interface DocumentApprovalList {
  items: DocumentApprovalItem[];
  nextCursor: string | null;
}

export interface DocumentApprovalServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
  publish: PublishProjectEvent;
}

export interface DocumentApprovalService {
  approve(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: ApproveDocumentBody,
  ): Promise<ApprovedDocument>;
  requestChanges(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: RequestDocumentChangesBody,
  ): Promise<DocumentChangesRequested>;
  listApprovals(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    query: ListDocumentApprovalsQuery,
  ): Promise<DocumentApprovalList>;
}

// 커밋 뒤 발행할 문서 이벤트 한 건(08 5.3 entity.updated).
interface DocumentUpdate {
  entityId: string;
  docType: DocumentType;
  status: DocumentStatus;
  prevStatus: DocumentStatus;
  transition: 'TD-11' | 'TD-12' | 'TD-13';
  cause: { kind: 'user' } | { kind: 'propagation'; sourceType: DocumentType };
}

// G-NO-EPISODE-JOB(02 1.4): 프로젝트의 어떤 회차도 generating·checking이 아니다.
async function hasRunningEpisodeJob(tx: Tx, ownerId: string, projectId: string) {
  const count = await scoped(tx, ownerId).count(
    episodes,
    and(eq(episodes.projectId, projectId), inArray(episodes.status, ['generating', 'checking'])),
  );
  return count > 0;
}

// D-12 키셋 커서(08 1.6): [created_at ISO, id]를 base64url JSON으로 감싼다.
export const encodeApprovalsCursor = ({ createdAt, id }: ApprovalsCursor): string =>
  Buffer.from(JSON.stringify([createdAt.toISOString(), id]), 'utf8').toString('base64url');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const decodeApprovalsCursor = (value: string): ApprovalsCursor | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [iso, id] = parsed as unknown[];
    if (typeof iso !== 'string' || typeof id !== 'string' || !UUID_RE.test(id)) return null;
    const createdAt = new Date(iso);
    if (Number.isNaN(createdAt.getTime())) return null;
    const cursor = { createdAt, id };
    // 재인코딩 결과가 같아야 한다(다른 표기 거부).
    return encodeApprovalsCursor(cursor) === value ? cursor : null;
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

const approvalView = (row: {
  id: string;
  decision: ApprovalDecision;
  reason: string | null;
  copyrightReportId: string | null;
}): ApprovalView => ({
  id: row.id,
  decision: row.decision,
  reason: row.reason,
  copyrightReportId: row.copyrightReportId,
});

export function createDocumentApprovalService({
  db,
  queue,
  clock,
  logger,
  publish,
}: DocumentApprovalServiceDeps): DocumentApprovalService {
  // 08 1.4 순서 1~3. 문서 행은 프로젝트마다 6개가 항상 있다(TD-00).
  async function lockTarget(tx: Tx, ownerId: string, projectId: string, docType: DocumentType) {
    const project = await lockProjectForChange(tx, ownerId, projectId, true);
    const rows = await lockProjectDocuments(tx, ownerId, projectId);
    const doc = rows.find((row) => row.type === docType);
    if (doc === undefined) {
      throw new Error(`[document] 프로젝트 ${projectId}에 ${docType} 문서 행이 없음`);
    }
    if (project.archivedAt !== null) throw new ConflictError('PROJECT_ARCHIVED');
    const current =
      doc.currentVersionId === null
        ? null
        : await findDocumentVersion(tx, ownerId, doc.id, doc.currentVersionId);
    // G-REPORT 입력: 현재 버전 대상 최신 보고서(02 1.4). 수정 요청도 있으면 기록한다(02 6.4).
    const latestReport =
      current === null
        ? null
        : await findLatestReportForVersion(tx, ownerId, { documentVersionId: current.id });
    return { project, rows, doc, current, latestReport };
  }

  // 커밋 뒤 발행(08 1.4 순서 6). 실패해도 응답은 그대로다(클라이언트는 재연결 resync로 맞춘다).
  async function publishUpdates(projectId: string, updates: DocumentUpdate[], now: Date) {
    for (const { entityId, docType, status, prevStatus, transition, cause } of updates) {
      try {
        await publish(
          projectId,
          'entity.updated',
          { entityType: 'document', entityId, docType, status, prevStatus, transition, cause },
          now,
        );
      } catch (error) {
        logger.warn({ event: 'infra.redis_error', projectId, err: error }, 'event publish failed');
      }
    }
  }

  // TD-13(02 3.2-2): 전이적 하위 중 approved → stale, 이미 stale이면 stale_source만 갱신. 위상 순서.
  async function propagateStale(
    tx: Tx,
    ownerId: string,
    rows: readonly DocumentRow[],
    source: DocumentRow,
    nextHash: string,
    now: Date,
  ): Promise<{ transitioned: DocumentType[]; updates: DocumentUpdate[] }> {
    const targets = computeStaleTargets(source.type, statusMapOf(rows), {
      previousHash: source.approvedContentHash,
      nextHash,
    });
    const transitioned: DocumentType[] = [];
    const updates: DocumentUpdate[] = [];
    for (const target of targets) {
      const row = rows.find((candidate) => candidate.type === target.type);
      if (row === undefined) throw new Error(`[document] stale 전파 대상 ${target.type} 행이 없음`);
      const transition = transitionDocument(
        toSnapshot(row),
        { type: 'upstream_approved_changed', source: source.type },
        // TD-13은 시스템 전이라 가드 입력을 보지 않는다(D-612).
        {
          hasActiveJob: false,
          hasRunningEpisodeJob: false,
          documents: statusMapOf(rows),
          projectSettingsRev: 0,
          currentVersion: null,
          blockedContentHashes: [],
          latestReport: null,
        },
      );
      if (!transition.ok) throw guardError(transition.error);
      const setStale = transition.value.effects.find(
        (effect): effect is Extract<DocumentEffect, { type: 'set_stale' }> =>
          effect.type === 'set_stale',
      );
      await tx
        .update(documents)
        .set({
          status: transition.value.next,
          ...(setStale === undefined ? {} : staleColumns(setStale)),
          updatedAt: now,
        })
        .where(ownedBy(documents, ownerId, eq(documents.id, row.id)));
      if (target.action === 'transition') transitioned.push(row.type);
      updates.push({
        entityId: row.id,
        docType: row.type,
        status: transition.value.next,
        prevStatus: row.status,
        transition: 'TD-13',
        cause: { kind: 'propagation', sourceType: source.type },
      });
    }
    return { transitioned, updates };
  }

  async function approve(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: ApproveDocumentBody,
  ): Promise<ApprovedDocument> {
    const now = new Date(clock.now());
    const result = await db.transaction(async (tx) => {
      const { project, rows, doc, current, latestReport } = await lockTarget(
        tx,
        ownerId,
        projectId,
        docType,
      );
      const transition = transitionDocument(
        toSnapshot(doc),
        {
          type: 'approve',
          ...(body.reason === undefined ? {} : { reason: body.reason }),
          ...(body.reportId === undefined ? {} : { reportId: body.reportId }),
        },
        {
          hasActiveJob: await hasActiveDocumentJob(tx, ownerId, doc.id),
          hasRunningEpisodeJob: await hasRunningEpisodeJob(tx, ownerId, projectId),
          documents: statusMapOf(rows),
          projectSettingsRev: project.settingsRev,
          currentVersion: current,
          blockedContentHashes: [],
          latestReport,
        },
      );
      if (!transition.ok) throw guardError(transition.error);
      // 상태 머신이 승인을 허용했다면 현재 버전과 그 버전 대상 보고서가 있다(G-REPORT).
      if (current === null || latestReport === null) {
        throw new Error(`[document] ${docType} 승인에 현재 버전·보고서가 없음`);
      }

      let approvalInput: Extract<DocumentEffect, { type: 'create_approval' }> | undefined;
      let propagate = false;
      let replaceDictionary = false;
      let indexVersionId: string | null = null;
      for (const effect of transition.value.effects) {
        if (effect.type === 'create_approval') approvalInput = effect;
        else if (effect.type === 'propagate_stale') propagate = true;
        else if (effect.type === 'replace_dictionary') replaceDictionary = true;
        else if (effect.type === 'enqueue_index_jobs') indexVersionId = effect.versionId;
        // reset_episodes(TE-18)는 T-409가 실행한다(D-724).
      }
      if (approvalInput === undefined)
        throw new Error('[document] TD-11 전이에 승인 기록 효과가 없음');

      const approval = await recordDocumentApproval(tx, {
        ownerId,
        projectId,
        decision: 'approve',
        documentId: doc.id,
        documentVersionId: current.id,
        reason: approvalInput.reason,
        copyrightReportId: latestReport.id,
        now,
      });
      await tx
        .update(documents)
        .set({
          status: transition.value.next,
          approvedVersionId: current.id,
          approvedContentHash: current.contentHash,
          staleReason: null,
          staleSourceDocumentType: null,
          staleSourcePlanRevisionId: null,
          updatedAt: now,
        })
        .where(ownedBy(documents, ownerId, eq(documents.id, doc.id)));
      const propagation = propagate
        ? await propagateStale(tx, ownerId, rows, doc, current.contentHash, now)
        : { transitioned: [], updates: [] };
      const dictionaryUpdated = replaceDictionary && isDictionarySource(docType);
      if (dictionaryUpdated) {
        await replaceDictionaryEntries(tx, {
          ownerId,
          projectId,
          sourceType: docType,
          sourceVersionId: current.id,
          content: current.content,
          now,
        });
      }
      // J10·J11(09 1.11): 대상은 승인 버전. 취소 불가·활성 유일 제약 밖이라 같은 문서의 이전 작업과 겹쳐도 된다.
      const indexRefs: DispatchRef[] = [];
      if (indexVersionId !== null) {
        for (const type of ['text_index', 'embedding_index'] as const) {
          indexRefs.push(
            await createJobRow(tx, {
              ownerId,
              projectId,
              type,
              target: { type: 'document_version', id: indexVersionId },
              payload: {
                type,
                sourceType: 'document',
                sourceId: doc.id,
                versionId: indexVersionId,
              },
              now,
            }),
          );
        }
      }
      await touchProject(tx, ownerId, projectId, now);

      const after = await lockProjectDocuments(tx, ownerId, projectId);
      return {
        approval,
        documentId: doc.id,
        prevStatus: doc.status,
        status: transition.value.next,
        approvedVersionNo: current.versionNo,
        contentChanged: shouldPropagateStale(doc.approvedContentHash, current.contentHash),
        propagation,
        dictionaryUpdated,
        indexRefs,
        writingGate: evaluateWritingGate(
          after.map((row) => ({
            type: row.type,
            status: row.status,
            staleReason: row.staleReason,
          })),
        ),
      };
    });

    // 커밋 후 큐 등록 → 발행(08 1.4 순서 6). 큐 실패는 reconciler가 재등록한다.
    await dispatchJobs(result.indexRefs, { queue, logger });
    await publishUpdates(
      projectId,
      [
        {
          entityId: result.documentId,
          docType,
          status: result.status,
          prevStatus: result.prevStatus,
          transition: 'TD-11',
          cause: { kind: 'user' },
        },
        ...result.propagation.updates,
      ],
      now,
    );
    return {
      document: {
        type: docType,
        status: result.status,
        approvedVersionNo: result.approvedVersionNo,
      },
      approval: approvalView(result.approval),
      impact: {
        contentChanged: result.contentChanged,
        staleDocuments: result.propagation.transitioned,
        resetEpisodes: [],
        dictionaryUpdated: result.dictionaryUpdated,
        writingGate: result.writingGate,
      },
    };
  }

  async function requestChanges(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    body: RequestDocumentChangesBody,
  ): Promise<DocumentChangesRequested> {
    const now = new Date(clock.now());
    const result = await db.transaction(async (tx) => {
      const { project, rows, doc, current, latestReport } = await lockTarget(
        tx,
        ownerId,
        projectId,
        docType,
      );
      const transition = transitionDocument(
        toSnapshot(doc),
        { type: 'request_changes', ...(body.reason === undefined ? {} : { reason: body.reason }) },
        {
          hasActiveJob: await hasActiveDocumentJob(tx, ownerId, doc.id),
          hasRunningEpisodeJob: false,
          documents: statusMapOf(rows),
          projectSettingsRev: project.settingsRev,
          currentVersion: current,
          blockedContentHashes: [],
          latestReport,
        },
      );
      if (!transition.ok) throw guardError(transition.error);
      // in_review는 현재 버전이 있다(07 documents_current_version_required_ck).
      if (current === null) throw new Error(`[document] ${docType} 수정 요청에 현재 버전이 없음`);
      const effect = transition.value.effects.find(
        (candidate): candidate is Extract<DocumentEffect, { type: 'create_approval' }> =>
          candidate.type === 'create_approval',
      );
      if (effect === undefined) throw new Error('[document] TD-12 전이에 승인 기록 효과가 없음');

      const approval = await recordDocumentApproval(tx, {
        ownerId,
        projectId,
        decision: 'request_changes',
        documentId: doc.id,
        documentVersionId: current.id,
        reason: effect.reason,
        copyrightReportId: latestReport?.id ?? null,
        now,
      });
      await tx
        .update(documents)
        .set({ status: transition.value.next, updatedAt: now })
        .where(ownedBy(documents, ownerId, eq(documents.id, doc.id)));
      await touchProject(tx, ownerId, projectId, now);
      return {
        approval,
        documentId: doc.id,
        prevStatus: doc.status,
        status: transition.value.next,
        currentVersionNo: current.versionNo,
      };
    });

    await publishUpdates(
      projectId,
      [
        {
          entityId: result.documentId,
          docType,
          status: result.status,
          prevStatus: result.prevStatus,
          transition: 'TD-12',
          cause: { kind: 'user' },
        },
      ],
      now,
    );
    return {
      document: { type: docType, status: result.status, currentVersionNo: result.currentVersionNo },
      approval: approvalView(result.approval),
    };
  }

  async function listApprovals(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    query: ListDocumentApprovalsQuery,
  ): Promise<DocumentApprovalList> {
    const cursor = query.cursor === undefined ? undefined : decodeApprovalsCursor(query.cursor);
    if (cursor === null) throw invalidCursor();
    const doc = await findDocumentRow(db, ownerId, projectId, docType);
    if (doc === null) throw new NotFoundError('PROJECT_NOT_FOUND');
    const rows = await listDocumentApprovalRows(db, ownerId, doc.id, {
      limit: query.limit,
      ...(cursor === undefined ? {} : { cursor }),
    });
    const items = rows.slice(0, query.limit);
    const last = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > query.limit && last !== undefined
          ? encodeApprovalsCursor({ createdAt: new Date(last.createdAt), id: last.id })
          : null,
    };
  }

  return { approve, requestChanges, listApprovals };
}

// set_stale 효과 → documents 컬럼. 출처 컬럼은 사유와 짝이다(07 documents CHECK).
const staleColumns = (
  effect: Extract<DocumentEffect, { type: 'set_stale' }>,
): {
  staleReason: StaleReason;
  staleSourceDocumentType: DocumentType | null;
  staleSourcePlanRevisionId: string | null;
} => ({
  staleReason: effect.reason,
  staleSourceDocumentType:
    effect.source !== null && 'documentType' in effect.source ? effect.source.documentType : null,
  staleSourcePlanRevisionId:
    effect.source !== null && 'planRevisionId' in effect.source
      ? effect.source.planRevisionId
      : null,
});

// D-02 응답용 승인 영향 미리보기 로더(03 FR-130). 문서 조회 라우트가 쓴다.
export async function loadApprovalImpact(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  docType: DocumentType,
): Promise<ApprovalImpact> {
  const rows = await scoped(db, ownerId)
    .select()
    .from(documents, eq(documents.projectId, projectId));
  const doc = rows.find((row) => row.type === docType);
  if (doc === undefined) throw new NotFoundError('PROJECT_NOT_FOUND');
  const current =
    doc.currentVersionId === null
      ? null
      : await findDocumentVersion(db, ownerId, doc.id, doc.currentVersionId);
  return computeApprovalImpact(doc, current?.contentHash ?? null, statusMapOf(rows));
}

const globalForDocumentApprovals = globalThis as typeof globalThis & {
  __nowriteDocumentApprovalService?: DocumentApprovalService;
};

export function getDocumentApprovalService(): DocumentApprovalService {
  globalForDocumentApprovals.__nowriteDocumentApprovalService ??= createDocumentApprovalService({
    db: getDb(),
    queue: getQueuePort(),
    clock: systemClock,
    logger: defaultLogger,
    publish: createProjectEventPublisher(),
  });
  return globalForDocumentApprovals.__nowriteDocumentApprovalService;
}

export const approveDocument: DocumentApprovalService['approve'] = (...args) =>
  getDocumentApprovalService().approve(...args);
export const requestDocumentChanges: DocumentApprovalService['requestChanges'] = (...args) =>
  getDocumentApprovalService().requestChanges(...args);
export const listDocumentApprovals: DocumentApprovalService['listApprovals'] = (...args) =>
  getDocumentApprovalService().listApprovals(...args);
