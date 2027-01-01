'use client';

// 문서 에디터(11 5.4) 데이터 D-02와 저장 D-04·검토 요청 D-08·재확인 D-09 훅(11 10.2·10.4).
// 변경은 낙관적 업데이트 없이 응답 뒤 `['document', pid, docType]`·`['project', pid]`를 무효화한다(11 10.3).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import type { EditorDocument, EditorStructureWarning } from '@/lib/ui/document-editor';
import type { DocumentTypeCode } from '@/lib/ui/version-labels';

export const DOCUMENT_STALE_TIME_MS = 60_000;

// 서버 컴포넌트가 읽은 값(11 10.2 `initialData` + `initialDataUpdatedAt`)
export interface InitialDocument {
  document: EditorDocument;
  fetchedAt: number;
}

export function useDocumentEditor(
  projectId: string,
  docType: DocumentTypeCode,
  initial: InitialDocument,
) {
  return useQuery({
    queryKey: queryKeys.document(projectId, docType),
    queryFn: async ({ signal }) =>
      (
        await apiFetch<{ document: EditorDocument }>(
          `/api/projects/${projectId}/documents/${docType}`,
          { signal },
        )
      ).document,
    staleTime: DOCUMENT_STALE_TIME_MS,
    initialData: initial.document,
    initialDataUpdatedAt: initial.fetchedAt,
  });
}

// 08 3.3 D-04 응답
export type SaveDocumentResponse =
  | {
      changed: true;
      version: { id: string; versionNo: number };
      structureWarnings: EditorStructureWarning[];
    }
  | { changed: false };

const useInvalidateDocument = (projectId: string, docType: DocumentTypeCode) => {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.document(projectId, docType) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
    ]);
};

// D-04는 작업 시작이 아니라 `Idempotency-Key`를 보내지 않는다. `baseVersionId`는 편집을 시작한 시점의 현재 버전(08 1.8).
export function useSaveDocumentContent(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocument(projectId, docType);
  return useMutation({
    mutationFn: ({ content, baseVersionId }: { content: string; baseVersionId: string | null }) =>
      apiFetch<SaveDocumentResponse>(`/api/projects/${projectId}/documents/${docType}/content`, {
        method: 'PUT',
        body: { content, ...(baseVersionId !== null && { baseVersionId }) },
      }),
    onSettled: invalidate,
  });
}

// D-08·D-09는 202 작업 시작이라 클릭 1회마다 새 Idempotency-Key를 만든다(11 10.4).
export function useDocumentTransition(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocument(projectId, docType);
  return useMutation({
    mutationFn: (action: 'submit' | 'reconfirm') =>
      apiFetch<unknown>(`/api/projects/${projectId}/documents/${docType}/${action}`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
      }),
    onSettled: invalidate,
  });
}
