import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { z } from 'zod';

import { DocumentVersionDiff } from '@/components/document/document-version-diff';
import { documentDiffHref, parseCompareParam } from '@/lib/diff-entry';
import { DOCUMENT_TYPE_NAMES, staleSourceMessage } from '@/lib/ui/version-labels';
import { requireOwner } from '@/server/domain/auth';
import { getDocumentDiffContext } from '@/server/domain/document';
import { documentParamsSchema } from '@/server/domain/document/schemas';
import { NotFoundError } from '@/server/errors';

// S3 문서 에디터(11 5.4) 자리 화면. 이 작업(T-213)은 diff 진입점만 채운다: `?compare=<left>,<right>`(05 FR-373 문서 버전
// 비교·AI 수정 "변경 보기"·승인본과 비교)와 stale "무엇이 바뀌었나" 링크. 에디터 본체는 T-212가 채운다(D-719).
export const metadata: Metadata = {
  title: '문서 · NoWrite',
};

const searchParamsSchema = z.object({ compare: z.string().optional() });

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
  let context;
  try {
    context = await getDocumentDiffContext(owner.ownerId, projectId, docType);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const { staleDiff, approvedCompare } = context;

  return (
    <main className="flex flex-1 flex-col gap-4 px-6 py-6">
      <h1 className="text-2xl font-semibold tracking-tight">{DOCUMENT_TYPE_NAMES[docType]}</h1>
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
