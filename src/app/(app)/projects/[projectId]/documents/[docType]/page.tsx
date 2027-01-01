import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { DocumentEditor } from '@/components/document/document-editor';
import { DocumentVersionDiff } from '@/components/document/document-version-diff';
import type { InitialDocument } from '@/hooks/use-document-editor';
import { documentDiffHref, parseCompareParam } from '@/lib/diff-entry';
import { staleSourceMessage } from '@/lib/ui/version-labels';
import { requireOwner } from '@/server/domain/auth';
import { getDocumentDiffContext, getDocumentEditor } from '@/server/domain/document';
import { documentParamsSchema } from '@/server/domain/document/schemas';
import { NotFoundError } from '@/server/errors';

import { loadInitialProject } from '../../_lib/initial-project';

// S3 문서 에디터(11 5.4). 첫 렌더는 D-02를 서버에서 읽어 `DocumentEditor`에 넘긴다(11 10.2). diff 진입점
// `?compare=<left>,<right>`(05 FR-373)와 stale "무엇이 바뀌었나"·"승인본과 비교" 링크는 T-213이 채운 그대로다(D-719).
export const metadata: Metadata = {
  title: '문서 · NoWrite',
};

const searchParamsSchema = z.object({ compare: z.string().optional() });

// D-02 첫 렌더 값(11 10.2 `initialData` + `initialDataUpdatedAt = 렌더 시각`)
const loadInitialDocument = async (
  ...args: Parameters<typeof getDocumentEditor>
): Promise<InitialDocument> => ({
  document: await getDocumentEditor(...args),
  fetchedAt: Date.now(),
});

export default async function DocumentPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ projectId: string; docType: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const parsed = documentParamsSchema.safeParse(await params);
  if (!parsed.success) notFound();
  const { projectId, docType } = parsed.data;
  const query = searchParamsSchema.safeParse(await searchParams);
  const pair = parseCompareParam(query.success ? query.data.compare : undefined);

  const owner = await requireOwner();
  const { project } = await loadInitialProject(projectId);
  const archived = project.archivedAt !== null;
  let context;
  let initial: InitialDocument;
  try {
    context = await getDocumentDiffContext(owner.ownerId, projectId, docType);
    initial = await loadInitialDocument(
      owner.ownerId,
      { id: project.id, settingsRev: project.settingsRev, archived },
      docType,
    );
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const { staleDiff, approvedCompare } = context;

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-6 py-6">
      <DocumentEditor
        projectId={projectId}
        docType={docType}
        archived={archived}
        initial={initial}
      />
      {staleDiff === null ? null : (
        <p className="text-sm">
          {staleSourceMessage(staleDiff.docType)}{' '}
          <Link
            className="text-blue-700 hover:underline"
            href={documentDiffHref(projectId, staleDiff.docType, staleDiff)}
          >
            무엇이 바뀌었나
          </Link>
        </p>
      )}
      {approvedCompare === null || pair !== null ? null : (
        <Link
          className="text-sm text-blue-700 hover:underline"
          href={documentDiffHref(projectId, docType, approvedCompare)}
        >
          승인본과 비교
        </Link>
      )}
      {pair === null ? null : (
        <DocumentVersionDiff
          projectId={projectId}
          docType={docType}
          pair={pair}
          currentVersionId={context.currentVersionId}
          approvedVersionId={context.approvedVersionId}
        />
      )}
    </main>
  );
}
