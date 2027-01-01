import 'server-only';

// 문서 diff 진입점 문맥(05 FR-372·373, 11 8.3). S3 화면이 "이 버전으로 되돌리기" 표시(현재 버전 여부)와
// "승인본과 비교"·stale "무엇이 바뀌었나" 링크를 만들 때 쓴다. 버전 원문은 D-06이 따로 돌려준다.
import { eq } from 'drizzle-orm';

import { type DbOrTx, getDb } from '@/db/client';
import { scoped } from '@/db/owner-scope';
import { documents } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import {
  approvedComparePair,
  staleDiffTarget,
  type StaleDiffTarget,
  type VersionPair,
} from '@/lib/diff-entry';
import { NotFoundError } from '@/server/errors';

export interface DocumentDiffContext {
  currentVersionId: string | null;
  approvedVersionId: string | null;
  // "승인본과 비교"(현재 버전 ≠ 승인본)
  approvedCompare: VersionPair | null;
  // stale "무엇이 바뀌었나"(upstream_changed)
  staleDiff: StaleDiffTarget | null;
}

export async function getDocumentDiffContext(
  ownerId: string,
  projectId: string,
  docType: DocumentType,
  db: DbOrTx = getDb(),
): Promise<DocumentDiffContext> {
  const rows = await scoped(db, ownerId)
    .select({
      type: documents.type,
      currentVersionId: documents.currentVersionId,
      approvedVersionId: documents.approvedVersionId,
      basis: documents.basis,
      staleReason: documents.staleReason,
      staleSourceDocumentType: documents.staleSourceDocumentType,
    })
    .from(documents, eq(documents.projectId, projectId));
  const doc = rows.find((row) => row.type === docType);
  if (doc === undefined) throw new NotFoundError('PROJECT_NOT_FOUND');
  const source =
    doc.staleSourceDocumentType === null
      ? undefined
      : rows.find((row) => row.type === doc.staleSourceDocumentType);
  return {
    currentVersionId: doc.currentVersionId,
    approvedVersionId: doc.approvedVersionId,
    approvedCompare: approvedComparePair(doc),
    staleDiff: staleDiffTarget(doc, source?.approvedVersionId ?? null),
  };
}
