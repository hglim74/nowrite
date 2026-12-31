import 'server-only';

// document_versions 리포지토리(03 FR-125, 05 FR-370). 버전은 append-only라 INSERT와 조회만 둔다.
// UPDATE·DELETE 함수를 만들지 않는다(01 7.7, AC-125-2·AC-370-1). DB 트리거(07 9.1)도 막는다.
import { desc, eq, inArray, lt } from 'drizzle-orm';

import type { DbOrTx } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { copyrightReports, documentVersions } from '@/db/schema';
import type { CopyrightVerdict } from '@/db/schema/enums';

export type DocumentVersionRow = typeof documentVersions.$inferSelect;
export type NewDocumentVersion = Omit<typeof documentVersions.$inferInsert, 'createdAt'> & {
  createdAt: Date;
};

export async function insertDocumentVersion(
  db: DbOrTx,
  values: NewDocumentVersion,
): Promise<DocumentVersionRow> {
  const [row] = await db.insert(documentVersions).values(values).returning();
  if (row === undefined) throw new Error('[document] document_versions INSERT 결과가 없음');
  return row;
}

// 문서별 다음 버전 번호(1부터 1씩, 재사용 없음). 호출자가 문서 행을 FOR UPDATE로 잠근 뒤 부른다.
export async function nextVersionNo(
  db: DbOrTx,
  ownerId: string,
  documentId: string,
): Promise<number> {
  const [last] = await scoped(db, ownerId)
    .select({ versionNo: documentVersions.versionNo })
    .from(documentVersions, eq(documentVersions.documentId, documentId))
    .orderBy(desc(documentVersions.versionNo))
    .limit(1);
  return (last?.versionNo ?? 0) + 1;
}

// 이 문서의 버전 하나. 다른 문서·프로젝트·소유자의 버전이면 null(AC-126-2·AC-371-2).
export async function findDocumentVersion(
  db: DbOrTx,
  ownerId: string,
  documentId: string,
  versionId: string,
): Promise<DocumentVersionRow | null> {
  const [row] = await scoped(db, ownerId)
    .select()
    .from(
      documentVersions,
      eq(documentVersions.id, versionId),
      eq(documentVersions.documentId, documentId),
    )
    .limit(1);
  return row ?? null;
}

// versionNo 내림차순 키셋 페이지(08 1.6). limit + 1행을 읽어 다음 페이지 여부를 본다.
export async function listDocumentVersionRows(
  db: DbOrTx,
  ownerId: string,
  documentId: string,
  query: { limit: number; beforeVersionNo?: number },
): Promise<DocumentVersionRow[]> {
  return scoped(db, ownerId)
    .select()
    .from(
      documentVersions,
      eq(documentVersions.documentId, documentId),
      query.beforeVersionNo === undefined
        ? undefined
        : lt(documentVersions.versionNo, query.beforeVersionNo),
    )
    .orderBy(desc(documentVersions.versionNo))
    .limit(query.limit + 1);
}

// 버전별 최신 보고서 판정(02 6.2). copyright_reports_doc_version_idx 순서와 같다.
export async function latestVerdictsOf(
  db: DbOrTx,
  ownerId: string,
  versionIds: readonly string[],
): Promise<Map<string, CopyrightVerdict>> {
  const verdicts = new Map<string, CopyrightVerdict>();
  if (versionIds.length === 0) return verdicts;
  const reports = await scoped(db, ownerId)
    .select({ versionId: copyrightReports.documentVersionId, verdict: copyrightReports.verdict })
    .from(copyrightReports, inArray(copyrightReports.documentVersionId, [...versionIds]))
    .orderBy(desc(copyrightReports.createdAt), desc(copyrightReports.id));
  for (const report of reports) {
    if (report.versionId !== null && !verdicts.has(report.versionId)) {
      verdicts.set(report.versionId, report.verdict);
    }
  }
  return verdicts;
}
