import 'server-only';

// approvals 리포지토리(07 5.17, 02 6.4). append-only라 INSERT와 조회만 둔다. UPDATE·DELETE 함수를 만들지 않는다
// (01 7.7). DB 트리거 forbid_update_delete(07 9.1)와 승인 게이트 approvals_gate_check(07 9.4)가 한 번 더 막는다.
import { and, desc, eq, lt, or } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import type { DbOrTx, Tx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { approvals, copyrightReports, documentVersions } from '@/db/schema';
import type { CopyrightVerdict } from '@/db/schema/enums';

import { normalizeApprovalReason } from './gate';

export type ApprovalRow = typeof approvals.$inferSelect;

// 문서 승인·수정 요청(TD-11·TD-12) 기록. 회차·조정 대상은 그 전이를 만드는 작업(T-401·T-407·T-502)이 더한다.
export interface DocumentApprovalInput {
  ownerId: string;
  projectId: string;
  decision: 'approve' | 'request_changes';
  documentId: string;
  documentVersionId: string;
  reason: string | null | undefined;
  copyrightReportId: string | null;
  now: Date;
}

// 전이와 같은 트랜잭션에서 부른다(02 6.4). approver는 소유자(D-06), reason은 trim 후 빈 문자열이면 null.
export async function recordDocumentApproval(
  tx: Tx,
  input: DocumentApprovalInput,
): Promise<ApprovalRow> {
  const [row] = await tx
    .insert(approvals)
    .values({
      id: uuidv7(),
      ownerId: input.ownerId,
      projectId: input.projectId,
      targetType: 'document',
      decision: input.decision,
      approverId: input.ownerId,
      reason: normalizeApprovalReason(input.reason),
      copyrightReportId: input.copyrightReportId,
      documentId: input.documentId,
      documentVersionId: input.documentVersionId,
      createdAt: input.now,
    })
    .returning();
  if (row === undefined) throw new Error('[approval] approvals INSERT 결과가 없음');
  return row;
}

// 03 FR-132 이력 행(08 3.3 D-12)
export interface DocumentApprovalItem {
  id: string;
  decision: ApprovalRow['decision'];
  versionNo: number | null;
  reason: string | null;
  report: { id: string; verdict: CopyrightVerdict } | null;
  approver: string;
  createdAt: string;
}

export interface ApprovalsCursor {
  createdAt: Date;
  id: string;
}

// 문서별 이력 최신순 키셋 페이지(created_at DESC, id DESC, approvals_document_idx). limit + 1행을 읽는다.
export async function listDocumentApprovalRows(
  db: DbOrTx,
  ownerId: string,
  documentId: string,
  query: { limit: number; cursor?: ApprovalsCursor },
): Promise<DocumentApprovalItem[]> {
  const { cursor } = query;
  const rows = await scoped(db, ownerId)
    .select({
      id: approvals.id,
      decision: approvals.decision,
      versionNo: documentVersions.versionNo,
      reason: approvals.reason,
      reportId: copyrightReports.id,
      verdict: copyrightReports.verdict,
      approverId: approvals.approverId,
      createdAt: approvals.createdAt,
    })
    .from(
      approvals,
      eq(approvals.documentId, documentId),
      cursor === undefined
        ? undefined
        : or(
            lt(approvals.createdAt, cursor.createdAt),
            and(eq(approvals.createdAt, cursor.createdAt), lt(approvals.id, cursor.id)),
          ),
    )
    .leftJoin(documentVersions, eq(documentVersions.id, approvals.documentVersionId))
    .leftJoin(copyrightReports, eq(copyrightReports.id, approvals.copyrightReportId))
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(query.limit + 1);
  return rows.map((row) => ({
    id: row.id,
    decision: row.decision,
    versionNo: row.versionNo,
    reason: row.reason,
    report:
      row.reportId === null || row.verdict === null
        ? null
        : { id: row.reportId, verdict: row.verdict },
    approver: row.approverId,
    createdAt: row.createdAt.toISOString(),
  }));
}
