// 문서 통합 테스트 선행 상태 빌더(14 2.5). 승인(T-208)·생성(T-206) 서비스 전이라 approved·stale 상태와
// AI 버전 행은 DB 제약을 지키는 직접 쓰기로 만든다(D-716과 같은 예외). 검사 진입·결과는 서비스 경로를 쓴다.
import { createHash } from 'node:crypto';

import { and, desc, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';

import { getDb } from '@/db/client';
import { documents, documentVersions } from '@/db/schema';
import type { DocumentType } from '@/db/schema/enums';
import { createJobRow, finishJobRow, markJobRunning } from '@/server/jobs/queue';

const db = () => getDb();

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

export async function docRow(projectId: string, type: DocumentType) {
  const [row] = await db()
    .select()
    .from(documents)
    .where(and(eq(documents.projectId, projectId), eq(documents.type, type)));
  if (row === undefined) throw new Error(`no ${type} row`);
  return row;
}

// 문서에 버전을 직접 넣고 현재 버전으로 만든다. AI source면 끝난 생성 작업 행을 함께 만든다.
export async function addVersion(
  ownerId: string,
  projectId: string,
  type: DocumentType,
  content: string,
  {
    source = 'ai_generate',
    now = new Date(),
  }: { source?: 'ai_generate' | 'human_edit'; now?: Date } = {},
) {
  const doc = await docRow(projectId, type);
  const [last] = await db()
    .select({ versionNo: documentVersions.versionNo })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, doc.id))
    .orderBy(desc(documentVersions.versionNo))
    .limit(1);
  const versionNo = (last?.versionNo ?? 0) + 1;
  let jobId: string | null = null;
  if (source === 'ai_generate') {
    jobId = uuidv7();
    const id = jobId;
    await db().transaction((tx) =>
      createJobRow(tx, {
        id,
        ownerId,
        projectId,
        now,
        type: 'document_generation',
        target: { type: 'document', id: doc.id },
        payload: {
          type: 'document_generation',
          documentId: doc.id,
          docType: type,
          mode: 'generate',
          instruction: null,
          basis: {},
          baseVersionId: null,
          avoidReportId: null,
          planRevision: null,
        },
      }),
    );
    await markJobRunning(db(), id, now);
    await finishJobRow(db(), id, { status: 'succeeded', now });
  }
  const id = uuidv7();
  await db()
    .insert(documentVersions)
    .values({
      id,
      ownerId,
      projectId,
      documentId: doc.id,
      documentType: type,
      versionNo,
      content,
      contentHash: sha256(content),
      charCount: Array.from(content).length,
      createdBy: source === 'ai_generate' ? 'ai' : 'human',
      source,
      jobId,
      model: source === 'ai_generate' ? 'claude-fake' : null,
    });
  await db()
    .update(documents)
    .set({ currentVersionId: id, status: 'draft' })
    .where(eq(documents.id, doc.id));
  return id;
}

// 현재 버전을 승인본으로 만든다(TD-11 결과).
export async function forceApproved(projectId: string, type: DocumentType) {
  const doc = await docRow(projectId, type);
  const [current] = await db()
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.id, doc.currentVersionId ?? ''));
  if (current === undefined) throw new Error('no current version');
  await db()
    .update(documents)
    .set({
      status: 'approved',
      approvedVersionId: current.id,
      approvedContentHash: current.contentHash,
      basis: { project_settings_rev: 1 },
    })
    .where(eq(documents.id, doc.id));
  return current;
}

// 승인 문서를 stale(upstream_changed)로 만든다(TD-13 결과).
export async function forceStale(projectId: string, type: DocumentType, source: DocumentType) {
  const doc = await docRow(projectId, type);
  await db()
    .update(documents)
    .set({ status: 'stale', staleReason: 'upstream_changed', staleSourceDocumentType: source })
    .where(eq(documents.id, doc.id));
}
