'use client';

// S3 문서 diff(`?compare=<left>,<right>`, 11 2.x·8.3). D-06으로 두 버전 원문을 읽고 VersionDiff에 넘긴다.
// 버전 원문은 불변이라 staleTime Infinity(11 10.2), 키 첫 값 `version`은 SSE resync 대상에서 빠진다.
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';

import { type DiffVersion, VersionDiff } from '@/components/common/version-diff';
import { ApiError, apiFetch } from '@/lib/api-client';
import type { VersionPair } from '@/lib/diff-entry';

interface DocumentVersionResponse {
  version: {
    id: string;
    versionNo: number;
    content: string;
    charCount: number;
    source: string;
    createdAt: string;
  };
}

interface DocumentVersionDiffProps {
  projectId: string;
  docType: string;
  pair: VersionPair;
  currentVersionId: string | null;
  approvedVersionId: string | null;
}

const versionPath = (projectId: string, docType: string, versionId: string) =>
  `/api/projects/${projectId}/documents/${docType}/versions/${versionId}`;

function useDocumentVersion(projectId: string, docType: string, versionId: string) {
  return useQuery({
    queryKey: ['version', 'document', projectId, docType, versionId],
    queryFn: ({ signal }) =>
      apiFetch<DocumentVersionResponse>(versionPath(projectId, docType, versionId), { signal }),
    staleTime: Infinity,
  });
}

export function DocumentVersionDiff({
  projectId,
  docType,
  pair,
  currentVersionId,
  approvedVersionId,
}: DocumentVersionDiffProps) {
  const router = useRouter();
  const left = useDocumentVersion(projectId, docType, pair.leftVersionId);
  const right = useDocumentVersion(projectId, docType, pair.rightVersionId);
  const revert = useMutation({
    mutationFn: (versionId: string) =>
      apiFetch(`/api/projects/${projectId}/documents/${docType}/revert`, {
        method: 'POST',
        body:
          currentVersionId === null
            ? { versionId }
            : { versionId, baseVersionId: currentVersionId },
      }),
    onSuccess: () => {
      router.push(`/projects/${projectId}/documents/${docType}`);
      router.refresh();
    },
  });

  const error = left.error ?? right.error ?? revert.error;
  if (error !== null) {
    // 다른 대상 버전 ID → 404 DOCUMENT_VERSION_NOT_FOUND(05 AC-371-2)
    return (
      <p role="alert" className="text-sm text-red-700">
        {error instanceof ApiError || error instanceof Error
          ? error.message
          : '비교할 버전을 불러오지 못했습니다.'}
      </p>
    );
  }
  if (left.data === undefined || right.data === undefined) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        비교 중…
      </p>
    );
  }

  const toDiffVersion = ({ version }: DocumentVersionResponse): DiffVersion<'document'> => ({
    ...version,
    isCurrent: version.id === currentVersionId,
    badges: [
      ...(version.id === currentVersionId ? ['현재'] : []),
      ...(version.id === approvedVersionId ? ['승인본'] : []),
    ],
  });

  return (
    <VersionDiff
      kind="document"
      left={toDiffVersion(left.data)}
      right={toDiffVersion(right.data)}
      onRevert={(versionId) => {
        revert.mutate(versionId);
      }}
    />
  );
}
