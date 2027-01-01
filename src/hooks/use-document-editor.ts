'use client';

// 문서 에디터(11 5.4) 데이터 D-02와 저장 D-04·검토 요청 D-08·재확인 D-09, 패널·모달의 D-03·D-05·D-07·D-10~D-12
// 훅(11 10.2·10.4).
// 변경은 낙관적 업데이트 없이 응답 뒤 `['document', pid, docType]`·`['project', pid]`를 무효화한다(11 10.3).
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import type { EditorDocument, EditorStructureWarning } from '@/lib/ui/document-editor';
import type { DocumentApprovalListItem, DocumentVersionListItem } from '@/lib/ui/document-panels';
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

interface DocumentVersionPage {
  items: DocumentVersionListItem[];
  nextCursor: string | null;
}

interface DocumentApprovalPage {
  items: DocumentApprovalListItem[];
  nextCursor: string | null;
}

const cursorQuery = (cursor: string | null) =>
  cursor === null ? '' : `?cursor=${encodeURIComponent(cursor)}`;

// D-05 버전 목록(최신순, 커서 "더 보기"). AI 수정 패널과 버전 패널이 같은 캐시를 쓴다.
export function useDocumentVersions(projectId: string, docType: DocumentTypeCode) {
  return useInfiniteQuery({
    queryKey: queryKeys.documentVersions(projectId, docType),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<DocumentVersionPage>(
        `/api/projects/${projectId}/documents/${docType}/versions${cursorQuery(pageParam)}`,
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: DOCUMENT_STALE_TIME_MS,
  });
}

// D-12 승인 이력(최신순, 커서 "더 보기")
export function useDocumentApprovals(projectId: string, docType: DocumentTypeCode) {
  return useInfiniteQuery({
    queryKey: queryKeys.documentApprovals(projectId, docType),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<DocumentApprovalPage>(
        `/api/projects/${projectId}/documents/${docType}/approvals${cursorQuery(pageParam)}`,
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: DOCUMENT_STALE_TIME_MS,
  });
}

const useInvalidateDocumentAll = (projectId: string, docType: DocumentTypeCode) => {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateDocument(projectId, docType);
  return () =>
    Promise.all([
      invalidate(),
      queryClient.invalidateQueries({ queryKey: queryKeys.documentVersions(projectId, docType) }),
    ]);
};

// D-03 AI 생성(추가 지시 선택)·AI 수정 요청(지시 필수). 202 작업 시작이라 클릭마다 새 Idempotency-Key(11 10.4).
export type GenerateRequest =
  { mode: 'generate'; instruction?: string } | { mode: 'revise'; instruction: string };

export function useGenerateDocument(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocumentAll(projectId, docType);
  return useMutation({
    mutationFn: (body: GenerateRequest) =>
      apiFetch<{ jobId: string }>(`/api/projects/${projectId}/documents/${docType}/generate`, {
        method: 'POST',
        body,
        idempotencyKey: crypto.randomUUID(),
      }),
    onSettled: invalidate,
  });
}

// 08 3.3 D-10 응답에서 화면이 읽는 부분
export interface ApproveDocumentResponse {
  impact: { staleDocuments: string[]; writingGate: { open: boolean } };
}

// D-10 승인. `reportId`는 사용자가 본 최신 보고서(D-109, 11 7.3-4).
export function useApproveDocument(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocumentAll(projectId, docType);
  return useMutation({
    mutationFn: (body: { reason?: string; reportId?: string }) =>
      apiFetch<ApproveDocumentResponse>(`/api/projects/${projectId}/documents/${docType}/approve`, {
        method: 'POST',
        body,
      }),
    onSettled: invalidate,
  });
}

// D-11 수정 요청
export function useRequestDocumentChanges(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocument(projectId, docType);
  return useMutation({
    mutationFn: (body: { reason?: string }) =>
      apiFetch<unknown>(`/api/projects/${projectId}/documents/${docType}/request-changes`, {
        method: 'POST',
        body,
      }),
    onSettled: invalidate,
  });
}

// D-07 되돌리기. `baseVersionId`는 화면이 본 현재 버전(08 1.8).
export function useRevertDocument(projectId: string, docType: DocumentTypeCode) {
  const invalidate = useInvalidateDocumentAll(projectId, docType);
  return useMutation({
    mutationFn: ({
      versionId,
      baseVersionId,
    }: {
      versionId: string;
      baseVersionId: string | null;
    }) =>
      apiFetch<SaveDocumentResponse>(`/api/projects/${projectId}/documents/${docType}/revert`, {
        method: 'POST',
        body: { versionId, ...(baseVersionId !== null && { baseVersionId }) },
      }),
    onSettled: invalidate,
  });
}
