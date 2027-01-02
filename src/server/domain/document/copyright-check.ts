import 'server-only';

// 문서 저작권 검사(03 FR-127·FR-128·FR-142, 02 TD-06~10, 08 3.3 D-08·D-09, 09 1.6·5.6·5.7).
// 제출·재확인은 08 1.4 순서(프로젝트 FOR UPDATE → 404 → 409 보관 → G-NOJOB → 상태 → 가드)로 한 트랜잭션에서
// J5 행을 만들고 커밋 뒤 큐에 넣는다. 검사 결과 반영(TD-08/09)과 실패 복구(TD-10)는 워커가 잠금 트랜잭션 안에서 부른다.
// copyright 모듈은 document를 모르므로 검사 대상(CopyrightTarget)은 이 파일이 만든다(01 3.3 규칙 3, 09 12.4).
import { eq } from 'drizzle-orm';

import { type Db, type DbOrTx, getDb, type Tx } from '@/db/client';
import { findOwned, ownedBy } from '@/db/owner-scope';
import { documents, projects } from '@/db/schema';
import type { CopyrightVerdict, DocumentStatus, DocumentType } from '@/db/schema/enums';
import type { CopyrightSettingsSnapshot } from '@/db/schema/json-types';
import { env } from '@/server/config/env';
import {
  type CopyrightTarget,
  findBlockedContentHashes,
  findBlockedReportIdForHash,
  insertCopyrightReport,
  type ReportDraft,
  type StoredReport,
} from '@/server/domain/copyright';
import { lockProjectForChange, type ProjectRow, touchProject } from '@/server/domain/project';
import { ConflictError } from '@/server/errors';
import { createProjectEventPublisher, type PublishProjectEvent } from '@/server/events/publisher';
import { type Logger, logger as defaultLogger } from '@/server/infra/logger';
import {
  createJobRow,
  dispatchJobs,
  getQueuePort,
  type JobPayloadOf,
  type QueuePort,
} from '@/server/jobs/queue';
import { type Clock, systemClock } from '@/server/lib/clock';

import type { DocumentSummary } from './board';
import type { DocumentStatusMap } from './dependencies';
import { loadProperNounDictionary, properNounSeedsOf } from './proper-noun-seeds';
import { type DocumentGuardContext, transitionDocument } from './state-machine';
import {
  type DocumentRow,
  guardError,
  hasActiveDocumentJob,
  lockProjectDocuments,
  statusMapOf,
  toSnapshot,
} from './transition-helpers';
import { findDocumentVersion } from './version-repository';
import { loadDocumentSummary, type LoadDocumentSummary } from './version-service';

// 06 FR-402 LLM 분할 단위(`COPYRIGHT_LLM_CHUNK_CHARS` 기본값)와 자체 생성물 설정 유사 후보 기준
// (`COPYRIGHT_SELF_SIMILARITY_MIN` 기본값). 두 환경 변수는 그 값을 쓰는 항목(T-304)이 들이고, 그 전까지는 기본값이다(D-722).
export const COPYRIGHT_SPLIT_CHARS = 40_000;
export const COPYRIGHT_SELF_SIMILARITY_MIN = 0.85;

// 장르 템플릿 버전. 템플릿 모듈(T-304)이 들어오기 전까지 `<template>@1`로 고정한다(D-722).
const genreTemplateVersionOf = (template: string) => `${template}@1`;

export type CopyrightCheckPayload = JobPayloadOf<'copyright_check'>;

// 06 FR-402 payload 고정값 중 환경 변수에서 오는 값
export interface CheckSearchSettings {
  properNounMaxSearch: number;
  searchCacheDays: number;
}

// 문서 J5 payload. settingsSnapshot은 등록 트랜잭션에서 고정한다(06 FR-402, AC-402-2). TD-06·TD-07·TD-02가 같이 쓴다.
export const documentCheckPayload = (
  project: Pick<ProjectRow, 'copyrightTextWarnChars' | 'copyrightTextBlockChars'>,
  documentId: string,
  versionId: string,
  { properNounMaxSearch, searchCacheDays }: CheckSearchSettings,
): CopyrightCheckPayload => ({
  type: 'copyright_check',
  target: { targetType: 'document', targetId: documentId, versionId },
  settingsSnapshot: {
    textWarnChars: project.copyrightTextWarnChars,
    textBlockChars: project.copyrightTextBlockChars,
    properNounMaxSearch,
    searchCacheDays,
    splitChars: COPYRIGHT_SPLIT_CHARS,
  },
  pairJobId: null,
});

// 08 3.3 D-08·D-09 응답(202)
export interface SubmittedDocumentCheck {
  jobId: string;
  document: DocumentSummary;
}

export interface DocumentCheckServiceDeps {
  db: Db;
  queue: QueuePort;
  clock: Clock;
  logger: Logger;
  publish: PublishProjectEvent;
  loadSummary: LoadDocumentSummary;
  // 06 FR-402 payload 고정값 중 환경 변수에서 오는 값
  properNounMaxSearch: number;
  searchCacheDays: number;
}

export interface DocumentCheckService {
  submit(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
  ): Promise<SubmittedDocumentCheck>;
  reconfirm(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
  ): Promise<SubmittedDocumentCheck>;
}

export function createDocumentCheckService({
  db,
  queue,
  clock,
  logger,
  publish,
  loadSummary,
  properNounMaxSearch,
  searchCacheDays,
}: DocumentCheckServiceDeps): DocumentCheckService {
  // TD-06·TD-07 공통. 상태 머신이 basis·check_entry·검사 등록 효과를 정한다(02 2.3).
  async function enterCheck(
    ownerId: string,
    projectId: string,
    docType: DocumentType,
    event: 'submit' | 'reconfirm',
  ): Promise<SubmittedDocumentCheck> {
    const now = new Date(clock.now());
    const result = await db.transaction(async (tx) => {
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
      const transition = transitionDocument(
        toSnapshot(doc),
        { type: event },
        {
          hasActiveJob: await hasActiveDocumentJob(tx, ownerId, doc.id),
          hasRunningEpisodeJob: false,
          documents: statusMapOf(rows),
          projectSettingsRev: project.settingsRev,
          currentVersion: current,
          // 재확인(TD-07)은 차단 해시를 보지 않는다. 조회는 제출일 때만 한다.
          blockedContentHashes:
            event === 'submit' && current !== null
              ? await findBlockedContentHashes(tx, ownerId, { documentId: doc.id })
              : [],
          latestReport: null,
        },
      );
      if (!transition.ok) {
        // 08 6.1: 어느 block 보고서와 같은 내용인지 details.blockedReportId로 알려 준다.
        if (transition.error.code === 'BLOCKED_CONTENT_UNCHANGED' && current !== null) {
          const blockedReportId = await findBlockedReportIdForHash(
            tx,
            ownerId,
            { documentId: doc.id },
            current.contentHash,
          );
          throw guardError({ code: transition.error.code, details: { blockedReportId } });
        }
        throw guardError(transition.error);
      }
      // 상태 머신이 전이를 허용했다면 현재 버전이 있다(G-NONEMPTY, TD-07은 stale = 승인 버전 있음).
      if (current === null) {
        throw new Error(`[document] ${docType} 검사 진입에 현재 버전이 없음`);
      }

      let basis = doc.basis;
      let checkEntry = doc.checkEntry;
      let enqueue = false;
      for (const effect of transition.value.effects) {
        if (effect.type === 'set_basis') basis = effect.basis;
        else if (effect.type === 'set_check_entry') checkEntry = effect.value;
        else if (effect.type === 'enqueue_copyright_check') enqueue = true;
      }
      if (!enqueue) throw new Error(`[document] ${event} 전이에 검사 등록 효과가 없음`);

      await tx
        .update(documents)
        .set({ status: transition.value.next, basis, checkEntry, updatedAt: now })
        .where(ownedBy(documents, ownerId, eq(documents.id, doc.id)));
      const ref = await createJobRow(tx, {
        ownerId,
        projectId,
        type: 'copyright_check',
        target: { type: 'document', id: doc.id },
        payload: documentCheckPayload(project, doc.id, current.id, {
          properNounMaxSearch,
          searchCacheDays,
        }),
        now,
      });
      await touchProject(tx, ownerId, projectId, now);
      return {
        ref,
        settingsRev: project.settingsRev,
        documentId: doc.id,
        prevStatus: doc.status,
        status: transition.value.next,
      };
    });

    // 커밋 후 큐 등록 → 발행(08 1.4 순서 6). 둘 다 실패해도 응답은 202다(reconciler가 재등록).
    await dispatchJobs([result.ref], { queue, logger });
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
          transition: event === 'submit' ? 'TD-06' : 'TD-07',
          cause: { kind: 'user' },
        },
        now,
      );
    } catch (error) {
      logger.warn({ event: 'infra.redis_error', projectId, err: error }, 'event publish failed');
    }
    return {
      jobId: result.ref.jobId,
      document: await loadSummary(
        ownerId,
        { id: projectId, settingsRev: result.settingsRev },
        docType,
      ),
    };
  }

  return {
    submit: (ownerId, projectId, docType) => enterCheck(ownerId, projectId, docType, 'submit'),
    reconfirm: (ownerId, projectId, docType) =>
      enterCheck(ownerId, projectId, docType, 'reconfirm'),
  };
}

// FR-401 ※1: 되돌리기 버전은 원본(되돌리기가 아닌 첫 조상) 버전의 source·input_filter 결과를 쓴다(D-54).
async function resolveOriginalVersion(
  db: DbOrTx,
  ownerId: string,
  documentId: string,
  versionId: string,
) {
  const start = await findDocumentVersion(db, ownerId, documentId, versionId);
  if (start === null) return null;
  let original = start;
  const seen = new Set<string>([start.id]);
  while (original.source === 'revert' && original.revertedFromVersionId !== null) {
    if (seen.has(original.revertedFromVersionId)) break;
    const next = await findDocumentVersion(db, ownerId, documentId, original.revertedFromVersionId);
    if (next === null) break;
    seen.add(next.id);
    original = next;
  }
  return { version: start, original };
}

// 09 12.4 preparing 단계: J5 payload → CopyrightTarget. 대상 버전이 없으면 null(불변식 위반, 호출자가 INTERNAL로 끝냄).
export async function buildDocumentCheckTarget(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  payload: CopyrightCheckPayload,
): Promise<CopyrightTarget | null> {
  const { target, settingsSnapshot } = payload;
  const doc = await findOwned(db, ownerId, documents, target.targetId);
  const project = await findOwned(db, ownerId, projects, projectId);
  if (doc === null || project === null || doc.projectId !== projectId) return null;
  const resolved = await resolveOriginalVersion(db, ownerId, doc.id, target.versionId);
  if (resolved === null) return null;
  const { version, original } = resolved;
  const seeds = properNounSeedsOf(doc.type, version.content, project.title);
  const reportSettings: CopyrightSettingsSnapshot = {
    textWarnChars: settingsSnapshot.textWarnChars,
    textBlockChars: settingsSnapshot.textBlockChars,
    properNounMaxSearch: settingsSnapshot.properNounMaxSearch,
    searchCacheDays: settingsSnapshot.searchCacheDays,
    selfSimilarityMin: COPYRIGHT_SELF_SIMILARITY_MIN,
    llmChunkChars: settingsSnapshot.splitChars,
  };
  return {
    ownerId,
    projectId,
    targetType: 'document',
    targetId: doc.id,
    versionId: version.id,
    versionNo: version.versionNo,
    subjectKind: doc.type,
    episodeNumber: null,
    text: version.content,
    contentHash: version.contentHash,
    authorship: {
      createdBy: version.createdBy,
      source: version.source,
      revertedFrom: version.revertedFromVersionId,
    },
    versionSource: original.source,
    inputFilterResult: original.inputFilterResult,
    // 06 FR-420: ①②③은 결정적 파싱 시드, ④⑤⑥은 null(P-CR-PN-X 추출)과 설정 사전
    properNounSeeds: seeds,
    properNounDictionary:
      seeds === null ? await loadProperNounDictionary(db, ownerId, projectId) : [],
    genreTemplate: project.genreTemplate,
    genreTemplateVersion: genreTemplateVersionOf(project.genreTemplate),
    excludeSourceVersionIds: [version.id],
    settingsSnapshot: reportSettings,
  };
}

// 전이 뒤 발행할 문서 이벤트(entity.updated). 08 5.3 순서는 작업 래퍼가 맞춘다.
export interface DocumentCheckEntityUpdate {
  entityType: 'document';
  entityId: string;
  docType: DocumentType;
  status: DocumentStatus;
  prevStatus: DocumentStatus;
  transition: string;
}

export type DocumentCheckSaveResult =
  | {
      kind: 'saved';
      stored: StoredReport;
      verdict: CopyrightVerdict;
      entity: DocumentCheckEntityUpdate | null;
    }
  // 09 5.6: 문서가 copyright_check가 아니면 결과를 버리고 TARGET_STATE_CHANGED로 끝낸다.
  | { kind: 'target_changed' };

// 워커 이벤트(TD-08~10)는 G-NOJOB·가드 입력을 보지 않는다(D-612). 상태 허용만 확인한다.
export const WORKER_EVENT_CONTEXT: DocumentGuardContext = {
  hasActiveJob: true,
  hasRunningEpisodeJob: false,
  documents: {} as DocumentStatusMap,
  projectSettingsRev: 0,
  currentVersion: null,
  blockedContentHashes: [],
  latestReport: null,
};

export async function lockDocument(
  tx: Tx,
  ownerId: string,
  documentId: string,
): Promise<DocumentRow | null> {
  const doc = await findOwned(tx, ownerId, documents, documentId);
  if (doc === null) return null;
  const rows = await lockProjectDocuments(tx, ownerId, doc.projectId);
  return rows.find((row) => row.id === documentId) ?? null;
}

// TD-08/09(09 5.4-3 ③④). 호출자가 projects·jobs 행을 잠근 트랜잭션에서 부른다. 보고서는 대상 버전이 현재 버전과
// 달라도 저장하고 전이만 생략한다(TD-08 가드). 차단 해시는 block 보고서에서 파생하므로 따로 쓰지 않는다(D-722).
export async function saveDocumentCheckResult(
  tx: Tx,
  input: { ownerId: string; documentId: string; versionId: string; draft: ReportDraft; now: Date },
): Promise<DocumentCheckSaveResult> {
  const doc = await lockDocument(tx, input.ownerId, input.documentId);
  if (doc?.status !== 'copyright_check') return { kind: 'target_changed' };
  const stored = await insertCopyrightReport(tx, input.draft, input.now);
  const verdict = stored.report.verdict;
  const transition = transitionDocument(
    toSnapshot(doc),
    { type: 'check_completed', verdict, reportVersionId: input.versionId },
    WORKER_EVENT_CONTEXT,
  );
  if (!transition.ok) throw guardError(transition.error);
  const next = transition.value.next;
  if (next === doc.status) return { kind: 'saved', stored, verdict, entity: null };
  await tx
    .update(documents)
    .set({ status: next, updatedAt: input.now })
    .where(ownedBy(documents, input.ownerId, eq(documents.id, doc.id)));
  await touchProject(tx, input.ownerId, doc.projectId, input.now);
  return {
    kind: 'saved',
    stored,
    verdict,
    entity: {
      entityType: 'document',
      entityId: doc.id,
      docType: doc.type,
      status: next,
      prevStatus: doc.status,
      transition: next === 'blocked' ? 'TD-09' : 'TD-08',
    },
  };
}

// TD-10(09 5.7 `document.onCheckFailed`). 실패·취소·타임아웃 모두 check_entry로 돌아간다. 보고서는 만들지 않는다.
// 문서가 copyright_check가 아니면(이미 복구됨) null.
export async function onDocumentCheckFailed(
  tx: Tx,
  input: { ownerId: string; documentId: string; canceled: boolean; now: Date },
): Promise<DocumentCheckEntityUpdate | null> {
  const doc = await lockDocument(tx, input.ownerId, input.documentId);
  if (doc?.status !== 'copyright_check') return null;
  const transition = transitionDocument(
    toSnapshot(doc),
    { type: 'check_failed', canceled: input.canceled },
    WORKER_EVENT_CONTEXT,
  );
  if (!transition.ok) throw guardError(transition.error);
  const next = transition.value.next;
  await tx
    .update(documents)
    .set({ status: next, updatedAt: input.now })
    .where(ownedBy(documents, input.ownerId, eq(documents.id, doc.id)));
  await touchProject(tx, input.ownerId, doc.projectId, input.now);
  return {
    entityType: 'document',
    entityId: doc.id,
    docType: doc.type,
    status: next,
    prevStatus: doc.status,
    transition: 'TD-10',
  };
}

const globalForDocumentChecks = globalThis as typeof globalThis & {
  __nowriteDocumentCheckService?: DocumentCheckService;
};

export function getDocumentCheckService(): DocumentCheckService {
  globalForDocumentChecks.__nowriteDocumentCheckService ??= createDocumentCheckService({
    db: getDb(),
    queue: getQueuePort(),
    clock: systemClock,
    logger: defaultLogger,
    publish: createProjectEventPublisher(),
    loadSummary: loadDocumentSummary,
    properNounMaxSearch: env.COPYRIGHT_PROPER_NOUN_MAX_SEARCH,
    searchCacheDays: env.COPYRIGHT_SEARCH_CACHE_DAYS,
  });
  return globalForDocumentChecks.__nowriteDocumentCheckService;
}

export const submitDocument: DocumentCheckService['submit'] = (...args) =>
  getDocumentCheckService().submit(...args);
export const reconfirmDocument: DocumentCheckService['reconfirm'] = (...args) =>
  getDocumentCheckService().reconfirm(...args);
