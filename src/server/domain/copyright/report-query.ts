import 'server-only';

// 저작권 보고서 조회(08 C-01·C-02, 06 FR-470·FR-472). 저작권 검토 패널과 검토 기록 화면(T-601)이 같이 쓴다.
// 연결 승인은 보고서 행에 저장하지 않고 조회할 때 approvals.copyright_report_id로 결합한다(06 FR-470).
// approval 도메인은 copyright에 의존하므로(01 3.3) 여기서는 approvals 테이블을 직접 읽는다.
import { and, asc, desc, eq, gte, inArray, lt, lte, or, type SQL } from 'drizzle-orm';

import { type DbOrTx, getDb } from '@/db/client';
import { getOwnedOrThrow, scoped } from '@/db/owner-scope';
import { approvals, copyrightReports, projects } from '@/db/schema';
import type { ApprovalDecision, DocumentType } from '@/db/schema/enums';
import { DISCLAIMER_LONG } from '@/lib/copyright/disclaimer';
import { NotFoundError, ValidationError } from '@/server/errors';

import {
  type CopyrightFindingRow,
  type CopyrightReportRow,
  findCopyrightReport,
} from './report-repository';
import type { ListCopyrightReportsQuery } from './schemas';

// 08 1.9 TargetRef 중 보고서 대상. 프로젝트 입력은 프로젝트를 가리킨다.
export type ReportTargetRef =
  | { type: 'document_version'; id: string; docType: DocumentType }
  | { type: 'episode_version'; id: string; episodeNumber: number }
  | { type: 'project'; id: string };

// 08 3.6 ReportSummary + C-01 결합 필드
export interface CopyrightReportListItem {
  id: string;
  verdict: CopyrightReportRow['verdict'];
  items: { itemCode: string; applicable: boolean; verdict: CopyrightReportRow['verdict'] | null }[];
  findingCount: { block: number; warn: number; note: number };
  checkCompletedAt: string;
  versionId: string;
  versionNo: number;
  target: ReportTargetRef;
  approvals: { decision: ApprovalDecision; hasReason: boolean }[];
  models: string[];
}

export interface CopyrightReportList {
  items: CopyrightReportListItem[];
  nextCursor: string | null;
}

export interface ReportApproval {
  id: string;
  decision: ApprovalDecision;
  reason: string | null;
  approver: string;
  createdAt: string;
}

export type CopyrightReportView = Omit<
  CopyrightReportRow,
  | 'ownerId'
  | 'findingCountBlock'
  | 'findingCountWarn'
  | 'findingCountNote'
  | 'checkStartedAt'
  | 'checkCompletedAt'
  | 'createdAt'
> & {
  findingCount: { block: number; warn: number; note: number };
  checkStartedAt: string;
  checkCompletedAt: string;
  createdAt: string;
};

export type CopyrightFindingView = Omit<CopyrightFindingRow, 'ownerId' | 'createdAt'>;

// 08 C-02 응답
export interface CopyrightReportDetail {
  report: CopyrightReportView;
  findings: CopyrightFindingView[];
  approvals: ReportApproval[];
  disclaimer: { version: string; text: string };
}

const versionIdOf = (row: CopyrightReportRow): string =>
  row.documentVersionId ?? row.episodeVersionId ?? row.projectSettingsRevisionId ?? row.id;

const targetOf = (row: CopyrightReportRow): ReportTargetRef => {
  if (row.targetType === 'document' && row.documentVersionId !== null && row.documentType !== null)
    return { type: 'document_version', id: row.documentVersionId, docType: row.documentType };
  if (row.targetType === 'episode' && row.episodeVersionId !== null && row.episodeNumber !== null)
    return { type: 'episode_version', id: row.episodeVersionId, episodeNumber: row.episodeNumber };
  return { type: 'project', id: row.projectId };
};

// 응답에서 뺄 열(소유자·내부 시각)을 지운 얕은 복사본
const omitKeys = <T extends object, K extends keyof T>(row: T, keys: readonly K[]): Omit<T, K> =>
  Object.fromEntries(
    Object.entries(row).filter(([key]) => !(keys as readonly PropertyKey[]).includes(key)),
  ) as Omit<T, K>;

const toReportView = (row: CopyrightReportRow): CopyrightReportView => ({
  ...omitKeys(row, [
    'ownerId',
    'findingCountBlock',
    'findingCountWarn',
    'findingCountNote',
    'checkStartedAt',
    'checkCompletedAt',
    'createdAt',
  ]),
  findingCount: {
    block: row.findingCountBlock,
    warn: row.findingCountWarn,
    note: row.findingCountNote,
  },
  checkStartedAt: row.checkStartedAt.toISOString(),
  checkCompletedAt: row.checkCompletedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
});

const toFindingView = (row: CopyrightFindingRow): CopyrightFindingView =>
  omitKeys(row, ['ownerId', 'createdAt']);

// 키셋 커서(08 1.6): [created_at ISO, id]를 base64url JSON으로 감싼다.
interface ReportsCursor {
  createdAt: Date;
  id: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const encodeCursor = ({ createdAt, id }: ReportsCursor): string =>
  Buffer.from(JSON.stringify([createdAt.toISOString(), id]), 'utf8').toString('base64url');

const decodeCursor = (value: string): ReportsCursor | null => {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [iso, id] = parsed as unknown[];
    if (typeof iso !== 'string' || typeof id !== 'string' || !UUID_RE.test(id)) return null;
    const createdAt = new Date(iso);
    return Number.isNaN(createdAt.getTime()) ? null : { createdAt, id };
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

// C-02. 다른 소유자·없는 보고서는 404 COPYRIGHT_REPORT_NOT_FOUND(AC-480-4).
export async function loadCopyrightReportDetail(
  db: DbOrTx,
  ownerId: string,
  reportId: string,
): Promise<CopyrightReportDetail> {
  const stored = await findCopyrightReport(db, ownerId, reportId);
  if (stored === null) throw new NotFoundError('COPYRIGHT_REPORT_NOT_FOUND');
  const rows = await scoped(db, ownerId)
    .select({
      id: approvals.id,
      decision: approvals.decision,
      reason: approvals.reason,
      approverId: approvals.approverId,
      createdAt: approvals.createdAt,
    })
    .from(approvals, eq(approvals.copyrightReportId, reportId))
    .orderBy(asc(approvals.createdAt), asc(approvals.id));
  return {
    report: toReportView(stored.report),
    findings: stored.findings.map(toFindingView),
    approvals: rows.map((row) => ({
      id: row.id,
      decision: row.decision,
      reason: row.reason,
      approver: row.approverId,
      createdAt: row.createdAt.toISOString(),
    })),
    // 고지 문구는 한 곳(FR-491)에서 읽고, 버전은 보고서에 저장된 값을 보인다.
    disclaimer: { version: stored.report.disclaimerVersion, text: DISCLAIMER_LONG },
  };
}

// C-01. created_at DESC, id DESC 키셋 페이지. 보관 프로젝트도 조회된다(FR-480).
export async function listCopyrightReportRows(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
  query: ListCopyrightReportsQuery,
): Promise<CopyrightReportList> {
  const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
  if (cursor === null) throw invalidCursor();
  await getOwnedOrThrow(db, ownerId, projects, projectId, 'PROJECT_NOT_FOUND');

  const conditions: SQL[] = [eq(copyrightReports.projectId, projectId)];
  if (query.targetType !== undefined)
    conditions.push(eq(copyrightReports.targetType, query.targetType));
  if (query.docTypes !== undefined)
    conditions.push(inArray(copyrightReports.documentType, query.docTypes));
  if (query.episodeFrom !== undefined)
    conditions.push(gte(copyrightReports.episodeNumber, query.episodeFrom));
  if (query.episodeTo !== undefined)
    conditions.push(lte(copyrightReports.episodeNumber, query.episodeTo));
  if (cursor !== undefined) {
    const after = or(
      lt(copyrightReports.createdAt, cursor.createdAt),
      and(eq(copyrightReports.createdAt, cursor.createdAt), lt(copyrightReports.id, cursor.id)),
    );
    if (after !== undefined) conditions.push(after);
  }

  const rows = await scoped(db, ownerId)
    .select()
    .from(copyrightReports, and(...conditions))
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);

  const linked =
    page.length === 0
      ? []
      : await scoped(db, ownerId)
          .select({
            reportId: approvals.copyrightReportId,
            decision: approvals.decision,
            reason: approvals.reason,
          })
          .from(
            approvals,
            inArray(
              approvals.copyrightReportId,
              page.map((row) => row.id),
            ),
          )
          .orderBy(asc(approvals.createdAt), asc(approvals.id));

  const last = page.at(-1);
  return {
    items: page.map((row) => ({
      id: row.id,
      verdict: row.verdict,
      items: row.items.map((item) => ({
        itemCode: item.itemCode,
        applicable: item.applicable,
        verdict: item.verdict,
      })),
      findingCount: {
        block: row.findingCountBlock,
        warn: row.findingCountWarn,
        note: row.findingCountNote,
      },
      checkCompletedAt: row.checkCompletedAt.toISOString(),
      versionId: versionIdOf(row),
      versionNo: row.versionNo,
      target: targetOf(row),
      approvals: linked
        .filter((approval) => approval.reportId === row.id)
        .map((approval) => ({ decision: approval.decision, hasReason: approval.reason !== null })),
      models: [...new Set(row.engine.models.map((model) => model.model))],
    })),
    nextCursor:
      rows.length > query.limit && last !== undefined
        ? encodeCursor({ createdAt: last.createdAt, id: last.id })
        : null,
  };
}

export const getCopyrightReportDetail = (ownerId: string, reportId: string) =>
  loadCopyrightReportDetail(getDb(), ownerId, reportId);

export const listCopyrightReports = (
  ownerId: string,
  projectId: string,
  query: ListCopyrightReportsQuery,
) => listCopyrightReportRows(getDb(), ownerId, projectId, query);
