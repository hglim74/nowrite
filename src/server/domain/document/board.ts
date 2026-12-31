import 'server-only';

// 문서 보드 요약(08 3.3 `DocumentSummary`, 03 FR-150·151). P-01·P-03의 `project.documents`·`writingGate`를 만든다.
// 프로젝트 행 필드는 project 모듈이 만들고, 둘을 합치는 일은 호출자(라우트)가 한다(D-708).
import { and, desc, eq, inArray } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { type DbOrTx, getDb } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { copyrightReports, documents, documentVersions } from '@/db/schema';
import {
  DOCUMENT_TYPES,
  type CopyrightVerdict,
  type DocumentStatus,
  type DocumentType,
  type StaleReason,
} from '@/db/schema/enums';
import { type JobSummary, listProjectJobs } from '@/server/jobs/queue';

import { canReconfirm, DIRECT_DEPENDENCIES } from './dependencies';
import { evaluateWritingGate, type WritingGate } from './writing-gate';

// 02 6.2 대상 버전 기준 판정 상태
export type DerivedVerdict = 'not_checked' | 'checking' | CopyrightVerdict;

export type DocumentNextAction =
  | 'generate'
  | 'continue_edit'
  | 'submit'
  | 'wait_check'
  | 'review'
  | 'resolve_block'
  | 'resolve_stale'
  | 'none';

// 08 3.3 StaleInfo(D-102)
export interface StaleInfo {
  reason: StaleReason;
  source:
    | { kind: 'document'; docType: DocumentType }
    | { kind: 'plan_revision'; revisionId: string }
    | { kind: 'project_settings'; settingsRev: number };
  reconfirmAllowed: boolean;
}

export interface DocumentSummary {
  id: string;
  type: DocumentType;
  status: DocumentStatus;
  currentVersionNo: number | null;
  approvedVersionNo: number | null;
  verdict: DerivedVerdict;
  stale: StaleInfo | null;
  activeJob: JobSummary | null;
  dependencies: { type: DocumentType; status: DocumentStatus }[];
  structureWarningCount: number;
  nextAction: DocumentNextAction;
  updatedAt: string;
}

export interface DocumentBoard {
  documents: DocumentSummary[];
  writingGate: WritingGate;
}

export interface BoardProject {
  id: string;
  settingsRev: number;
}

interface DocumentRow {
  id: string;
  type: DocumentType;
  status: DocumentStatus;
  currentVersionId: string | null;
  staleReason: StaleReason | null;
  staleSourceDocumentType: DocumentType | null;
  staleSourcePlanRevisionId: string | null;
  updatedAt: Date;
  currentVersionNo: number | null;
  structureWarnings: unknown[] | null;
  approvedVersionNo: number | null;
}

const staleInfoOf = (row: DocumentRow, settingsRev: number): StaleInfo | null => {
  if (row.status !== 'stale' || row.staleReason === null) return null;
  const reason = row.staleReason;
  const reconfirmAllowed = canReconfirm(reason);
  if (reason === 'plan_revision' && row.staleSourcePlanRevisionId !== null) {
    return {
      reason,
      source: { kind: 'plan_revision', revisionId: row.staleSourcePlanRevisionId },
      reconfirmAllowed,
    };
  }
  if (reason === 'upstream_changed' && row.staleSourceDocumentType !== null) {
    return {
      reason,
      source: { kind: 'document', docType: row.staleSourceDocumentType },
      reconfirmAllowed,
    };
  }
  // project_settings_changed: 원인 리비전 컬럼이 없어 현재 설정 리비전을 넣는다(D-709).
  return { reason, source: { kind: 'project_settings', settingsRev }, reconfirmAllowed };
};

// 03 FR-150 다음 행동 표(첫 번째로 맞는 조건). 의존 미승인 "② 승인 후 가능"은 화면이 `dependencies`로 만든다(11 S2).
export const nextActionOf = (
  status: DocumentStatus,
  hasVersion: boolean,
  hasActiveJob: boolean,
): DocumentNextAction => {
  if (hasActiveJob || status === 'copyright_check') return 'wait_check';
  switch (status) {
    case 'draft':
      return hasVersion ? 'submit' : 'generate';
    case 'in_review':
      return 'review';
    case 'blocked':
      return 'resolve_block';
    case 'stale':
      return 'resolve_stale';
    case 'approved':
      return 'none';
  }
};

// 문서 대상 작업(document·document_version)만 고른다. 대상별 활성 작업은 최대 1개다(D-96).
const activeJobOf = (jobs: readonly JobSummary[], doc: DocumentRow): JobSummary | null =>
  jobs.find(
    (job) =>
      (job.target.type === 'document' && job.target.id === doc.id) ||
      (job.target.type === 'document_version' && job.target.docType === doc.type),
  ) ?? null;

export async function buildDocumentBoard(
  db: DbOrTx,
  ownerId: string,
  project: BoardProject,
  activeJobs: readonly JobSummary[],
): Promise<DocumentBoard> {
  const current = alias(documentVersions, 'current_version');
  const approved = alias(documentVersions, 'approved_version');
  const rows: DocumentRow[] = await scoped(db, ownerId)
    .select({
      id: documents.id,
      type: documents.type,
      status: documents.status,
      currentVersionId: documents.currentVersionId,
      staleReason: documents.staleReason,
      staleSourceDocumentType: documents.staleSourceDocumentType,
      staleSourcePlanRevisionId: documents.staleSourcePlanRevisionId,
      updatedAt: documents.updatedAt,
      currentVersionNo: current.versionNo,
      structureWarnings: current.structureWarnings,
      approvedVersionNo: approved.versionNo,
    })
    .from(documents, eq(documents.projectId, project.id))
    .leftJoin(
      current,
      and(eq(current.id, documents.currentVersionId), eq(current.ownerId, ownerId)),
    )
    .leftJoin(
      approved,
      and(eq(approved.id, documents.approvedVersionId), eq(approved.ownerId, ownerId)),
    );

  // 현재 버전 대상 최신 보고서(02 6.2). copyright_reports_doc_version_idx 순서와 같다.
  const versionIds = rows.flatMap((row) =>
    row.currentVersionId === null ? [] : [row.currentVersionId],
  );
  const latestVerdict = new Map<string, CopyrightVerdict>();
  if (versionIds.length > 0) {
    const reports = await scoped(db, ownerId)
      .select({ versionId: copyrightReports.documentVersionId, verdict: copyrightReports.verdict })
      .from(copyrightReports, inArray(copyrightReports.documentVersionId, versionIds))
      .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id));
    for (const report of reports) {
      if (report.versionId !== null && !latestVerdict.has(report.versionId)) {
        latestVerdict.set(report.versionId, report.verdict);
      }
    }
  }

  const byType = new Map(rows.map((row) => [row.type, row]));
  const ordered = DOCUMENT_TYPES.map((type) => {
    const row = byType.get(type);
    if (row === undefined)
      throw new Error(`[document] 프로젝트 ${project.id}에 ${type} 문서 행이 없음`);
    return row;
  });

  const summaries = ordered.map((row): DocumentSummary => {
    const activeJob = activeJobOf(activeJobs, row);
    const checking = activeJob?.type === 'copyright_check' && row.currentVersionId !== null;
    const reported =
      row.currentVersionId === null ? undefined : latestVerdict.get(row.currentVersionId);
    return {
      id: row.id,
      type: row.type,
      status: row.status,
      currentVersionNo: row.currentVersionNo,
      approvedVersionNo: row.approvedVersionNo,
      verdict: checking ? 'checking' : (reported ?? 'not_checked'),
      stale: staleInfoOf(row, project.settingsRev),
      activeJob,
      dependencies: DIRECT_DEPENDENCIES[row.type].map((dep) => ({
        type: dep,
        status: byType.get(dep)?.status ?? 'draft',
      })),
      structureWarningCount: row.structureWarnings?.length ?? 0,
      nextAction: nextActionOf(row.status, row.currentVersionId !== null, activeJob !== null),
      updatedAt: row.updatedAt.toISOString(),
    };
  });

  return {
    documents: summaries,
    writingGate: evaluateWritingGate(
      ordered.map((row) => ({ type: row.type, status: row.status, staleReason: row.staleReason })),
    ),
  };
}

// J-02 페이지 상한(08 1.6). 프로젝트의 활성 작업은 대상별 1개라 이 안에 든다(D-96).
const ACTIVE_JOBS_LIMIT = 100;

// 기본 인스턴스(공유 DB·작업 서비스)로 보드를 만든다. 라우트가 쓴다.
export async function getDocumentBoard(
  ownerId: string,
  project: BoardProject,
): Promise<DocumentBoard> {
  const { items } = await listProjectJobs(ownerId, project.id, {
    active: true,
    limit: ACTIVE_JOBS_LIMIT,
  });
  return buildDocumentBoard(getDb(), ownerId, project, items);
}
