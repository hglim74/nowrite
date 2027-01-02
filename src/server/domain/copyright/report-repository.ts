import 'server-only';

// copyright_reports·copyright_findings 리포지토리(07 5.18·5.19·9.5, D-87). 둘 다 append-only라 INSERT와 조회만 둔다.
// UPDATE·DELETE 함수를 만들지 않는다(01 7.7). DB 트리거 forbid_update_delete(07 9.6)도 막는다.
import { and, asc, desc, eq } from 'drizzle-orm';

import type { DbOrTx, Tx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { copyrightFindings, copyrightReports } from '@/db/schema';
import { COPYRIGHT_ITEM_CODES, type CopyrightItemCode } from '@/db/schema/enums';

import { computeReportHash, type ReportDraft } from './report';

export type CopyrightReportRow = typeof copyrightReports.$inferSelect;
export type CopyrightFindingRow = typeof copyrightFindings.$inferSelect;

export interface StoredReport {
  report: CopyrightReportRow;
  findings: CopyrightFindingRow[];
}

// 같은 프로젝트의 체인 끝 보고서(07 9.5: created_at DESC, id DESC 첫 행). 없으면 null.
export async function findChainHead(
  db: DbOrTx,
  ownerId: string,
  projectId: string,
): Promise<Pick<CopyrightReportRow, 'id' | 'reportHash' | 'createdAt'> | null> {
  const [row] = await scoped(db, ownerId)
    .select({
      id: copyrightReports.id,
      reportHash: copyrightReports.reportHash,
      createdAt: copyrightReports.createdAt,
    })
    .from(copyrightReports, eq(copyrightReports.projectId, projectId))
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(1);
  return row ?? null;
}

// 보고서 1건 + 발견 사항을 한 트랜잭션에서 저장한다(06 FR-470·FR-471, 07 5.19).
// 호출자가 projects 행을 FOR UPDATE로 잠근 뒤 부른다(07 9.5: 체인 끝 읽기·쓰기 직렬화).
// created_at은 체인 끝보다 늦어야 created_at 순서가 체인 순서와 같으므로, 시계가 같거나 뒤면 끝 + 1ms로 올린다(D-721).
export async function insertCopyrightReport(
  tx: Tx,
  draft: ReportDraft,
  now: Date,
): Promise<StoredReport> {
  const { report, findings } = draft;
  const head = await findChainHead(tx, report.ownerId, report.projectId);
  const createdAt =
    head !== null && now.getTime() <= head.createdAt.getTime()
      ? new Date(head.createdAt.getTime() + 1)
      : now;

  const [reportRow] = await tx
    .insert(copyrightReports)
    .values({
      ...report,
      reportHash: computeReportHash(report, findings),
      prevReportHash: head?.reportHash ?? null,
      createdAt,
    })
    .returning();
  if (reportRow === undefined) throw new Error('[copyright] copyright_reports INSERT 결과가 없음');

  const findingRows =
    findings.length === 0
      ? []
      : await tx
          .insert(copyrightFindings)
          .values(findings.map((finding) => ({ ...finding, createdAt })))
          .returning();
  findingRows.sort((a, b) => a.ordinal - b.ordinal);
  return { report: reportRow, findings: findingRows };
}

// 보고서 1건과 발견 사항(ordinal 순). 다른 소유자의 보고서면 null.
export async function findCopyrightReport(
  db: DbOrTx,
  ownerId: string,
  reportId: string,
): Promise<StoredReport | null> {
  const [report] = await scoped(db, ownerId)
    .select()
    .from(copyrightReports, eq(copyrightReports.id, reportId))
    .limit(1);
  if (report === undefined) return null;
  const findings = await scoped(db, ownerId)
    .select()
    .from(copyrightFindings, eq(copyrightFindings.reportId, reportId))
    .orderBy(asc(copyrightFindings.ordinal));
  return { report, findings };
}

// 차단 회피 지시(06 FR-462, 10 2.5, D-89)에 넣는 발견 사항 상한
export const AVOID_BLOCK_MAX_FINDINGS = 20;

export interface AvoidBlockFinding {
  itemCode: CopyrightItemCode;
  // 위치를 못 찾은 발견 사항이면 null
  excerpt: string | null;
  evidence: string;
}

export interface AvoidBlockSource {
  reportId: string;
  findings: AvoidBlockFinding[];
}

// avoidReportId 보고서의 block 발견 사항(항목 코드 순 → 시작 오프셋 순, 최대 20건). 보고서가 없거나 다른 대상이거나
// block 판정이 아니면 null이다(회피 지시 없이 생성한다).
export async function findAvoidBlockSource(
  db: DbOrTx,
  ownerId: string,
  reportId: string,
  target: { documentId: string } | { episodeId: string },
): Promise<AvoidBlockSource | null> {
  const stored = await findCopyrightReport(db, ownerId, reportId);
  if (stored?.report.verdict !== 'block') return null;
  const sameTarget =
    'documentId' in target
      ? stored.report.documentId === target.documentId
      : stored.report.episodeId === target.episodeId;
  if (!sameTarget) return null;
  const order = (code: CopyrightItemCode) => COPYRIGHT_ITEM_CODES.indexOf(code);
  const findings = stored.findings
    .filter((f) => f.verdict === 'block')
    .sort(
      (a, b) =>
        order(a.itemCode) - order(b.itemCode) ||
        (a.spanStart ?? Number.MAX_SAFE_INTEGER) - (b.spanStart ?? Number.MAX_SAFE_INTEGER) ||
        a.ordinal - b.ordinal,
    )
    .slice(0, AVOID_BLOCK_MAX_FINDINGS)
    .map((f) => ({ itemCode: f.itemCode, excerpt: f.excerpt, evidence: f.evidence }));
  return { reportId, findings };
}

// G-NOT-BLOCKED-HASH(02 1.4, D-36): 같은 대상에서 block 판정을 받은 버전들의 내용 해시(중복 제거).
// 차단 해시는 보고서에서 파생하므로 TD-09의 "비교 대상 추가"는 block 보고서 저장으로 끝난다(D-722).
export async function findBlockedContentHashes(
  db: DbOrTx,
  ownerId: string,
  target: { documentId: string } | { episodeId: string },
): Promise<string[]> {
  const targetCondition =
    'documentId' in target
      ? eq(copyrightReports.documentId, target.documentId)
      : eq(copyrightReports.episodeId, target.episodeId);
  const rows = await scoped(db, ownerId)
    .selectDistinct({ contentHash: copyrightReports.contentHash })
    .from(copyrightReports, and(targetCondition, eq(copyrightReports.verdict, 'block')));
  return rows.map((row) => row.contentHash);
}

// 08 6.1 BLOCKED_CONTENT_UNCHANGED details.blockedReportId: 그 해시로 block을 받은 최신 보고서. 없으면 null
export async function findBlockedReportIdForHash(
  db: DbOrTx,
  ownerId: string,
  target: { documentId: string } | { episodeId: string },
  contentHash: string,
): Promise<string | null> {
  const targetCondition =
    'documentId' in target
      ? eq(copyrightReports.documentId, target.documentId)
      : eq(copyrightReports.episodeId, target.episodeId);
  const [row] = await scoped(db, ownerId)
    .select({ id: copyrightReports.id })
    .from(
      copyrightReports,
      and(
        targetCondition,
        eq(copyrightReports.verdict, 'block'),
        eq(copyrightReports.contentHash, contentHash),
      ),
    )
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(1);
  return row?.id ?? null;
}

// G-REPORT(02 1.4): 대상 버전을 검사한 최신 보고서(created_at DESC, id DESC 첫 행, 07 9.4 승인 게이트와 같은 순서).
// 없으면 null. 승인·수정 요청(TD-11·TD-12, TE-17)의 `copyright_report_id`가 된다.
export async function findLatestReportForVersion(
  db: DbOrTx,
  ownerId: string,
  target: { documentVersionId: string } | { episodeVersionId: string },
): Promise<Pick<CopyrightReportRow, 'id' | 'verdict'> | null> {
  const targetCondition =
    'documentVersionId' in target
      ? eq(copyrightReports.documentVersionId, target.documentVersionId)
      : eq(copyrightReports.episodeVersionId, target.episodeVersionId);
  const [row] = await scoped(db, ownerId)
    .select({ id: copyrightReports.id, verdict: copyrightReports.verdict })
    .from(copyrightReports, targetCondition)
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id))
    .limit(1);
  return row ?? null;
}
