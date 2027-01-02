import 'server-only';

// D-02 문서 에디터 데이터(08 3.3, 11 5.4). 보드 요약(`DocumentSummary`)에 현재 버전 전문·근거·구조 경고·최신 보고서·
// 승인 영향 미리보기·행위 가능 여부를 더한다. 조회 전용이라 잠그지 않는다. 버튼 값은 편의이고, 요청 때 같은 가드를
// 다시 평가한다(02 6.3).
import { eq } from 'drizzle-orm';

import { type DbOrTx, getDb } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { documents } from '@/db/schema';
import type { CopyrightItemCode, CopyrightVerdict, DocumentType } from '@/db/schema/enums';
import type { DocumentBasis, StructureWarning } from '@/db/schema/json-types';
import {
  findBlockedContentHashes,
  findCopyrightReport,
  findLatestReportForVersion,
} from '@/server/domain/copyright';
import { NotFoundError } from '@/server/errors';

import { type ApprovalImpact, computeApprovalImpact } from './approval-impact';
import { type DocumentSummary, getDocumentBoard } from './board';
import { isBasisCurrent } from './dependencies';
import { computeDocumentActions, type DocumentActions } from './editor-actions';
import {
  hasActiveDocumentJob,
  hasRunningEpisodeJob,
  statusMapOf,
  toSnapshot,
} from './transition-helpers';
import { findDocumentVersion } from './version-repository';
import { type DocumentVersionView, toVersionView } from './version-service';

// 08 5장 ReportSummary
export interface ReportSummary {
  id: string;
  verdict: CopyrightVerdict;
  items: { itemCode: CopyrightItemCode; applicable: boolean; verdict: CopyrightVerdict | null }[];
  findingCount: { block: number; warn: number; note: number };
  checkCompletedAt: string;
  versionId: string;
  versionNo: number;
}

export interface DocumentEditorData extends DocumentSummary, DocumentActions {
  currentVersion: DocumentVersionView | null;
  basis: DocumentBasis | null;
  basisFresh: boolean;
  structureWarnings: StructureWarning[];
  latestReport: ReportSummary | null;
  approvalImpact: ApprovalImpact;
}

export interface EditorProject {
  id: string;
  settingsRev: number;
  archived: boolean;
}

// 회차 에디터(E-02)도 같은 요약을 쓴다.
export async function loadReportSummary(
  db: DbOrTx,
  ownerId: string,
  reportId: string,
  versionId: string,
): Promise<ReportSummary | null> {
  const stored = await findCopyrightReport(db, ownerId, reportId);
  if (stored === null) return null;
  const { report } = stored;
  return {
    id: report.id,
    verdict: report.verdict,
    items: report.items.map((item) => ({
      itemCode: item.itemCode,
      applicable: item.applicable,
      verdict: item.verdict,
    })),
    findingCount: {
      block: report.findingCountBlock,
      warn: report.findingCountWarn,
      note: report.findingCountNote,
    },
    checkCompletedAt: report.checkCompletedAt.toISOString(),
    versionId,
    versionNo: report.versionNo,
  };
}

export async function loadDocumentEditor(
  db: DbOrTx,
  ownerId: string,
  project: EditorProject,
  docType: DocumentType,
  summary: DocumentSummary,
): Promise<DocumentEditorData> {
  const rows = await scoped(db, ownerId)
    .select()
    .from(documents, eq(documents.projectId, project.id));
  const doc = rows.find((row) => row.type === docType);
  if (doc === undefined) throw new NotFoundError('PROJECT_NOT_FOUND');
  const statusMap = statusMapOf(rows);

  const current =
    doc.currentVersionId === null
      ? null
      : await findDocumentVersion(db, ownerId, doc.id, doc.currentVersionId);
  const latest =
    current === null
      ? null
      : await findLatestReportForVersion(db, ownerId, { documentVersionId: current.id });
  const blockedContentHashes =
    current === null ? [] : await findBlockedContentHashes(db, ownerId, { documentId: doc.id });

  const actions = computeDocumentActions({
    doc: toSnapshot(doc),
    ctx: {
      // 보드 요약과 같은 트랜잭션이 아니므로 G-NOJOB은 jobs 행으로 다시 본다(요청 때와 같은 입력).
      hasActiveJob: await hasActiveDocumentJob(db, ownerId, doc.id),
      hasRunningEpisodeJob: await hasRunningEpisodeJob(db, ownerId, project.id),
      documents: statusMap,
      projectSettingsRev: project.settingsRev,
      currentVersion: current,
      blockedContentHashes,
      latestReport: latest,
    },
    archived: project.archived,
    activeJob: summary.activeJob,
  });

  return {
    ...summary,
    currentVersion: current === null ? null : toVersionView(current),
    basis: doc.basis,
    basisFresh: isBasisCurrent(doc.type, doc.basis, statusMap, project.settingsRev),
    structureWarnings: current?.structureWarnings ?? [],
    latestReport:
      latest === null || current === null
        ? null
        : await loadReportSummary(db, ownerId, latest.id, current.id),
    approvalImpact: computeApprovalImpact(doc, current?.contentHash ?? null, statusMap),
    ...actions,
  };
}

// 기본 인스턴스(공유 DB·작업 서비스). 라우트·서버 컴포넌트가 쓴다.
export async function getDocumentEditor(
  ownerId: string,
  project: EditorProject,
  docType: DocumentType,
): Promise<DocumentEditorData> {
  const board = await getDocumentBoard(ownerId, project);
  const summary = board.documents.find((item) => item.type === docType);
  if (summary === undefined) throw new NotFoundError('PROJECT_NOT_FOUND');
  return loadDocumentEditor(getDb(), ownerId, project, docType, summary);
}
