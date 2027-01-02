'use client';

// 프로젝트 상세(P-03)·설정 변경(P-04)·문서 보드 카드 행위(D-03·D-08·J-03)·워커 확인(A-04) 훅(11 5.3·5.3.1·2.3·10.2).
// 변경은 낙관적 업데이트 없이 응답 뒤 `['project', pid]`를 무효화한다(11 10.3).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import type { BoardDocument, BoardWritingGate } from '@/lib/ui/board';
import type { DocumentTypeCode } from '@/lib/ui/version-labels';

export const PROJECT_STALE_TIME_MS = 60_000;
export const HEALTH_REFETCH_INTERVAL_MS = 60_000;
// 2.4 순위 3: SSE가 30초 이상 끊기면 10초마다 다시 읽는다(11 9.4-6).
export const OFFLINE_POLL_INTERVAL_MS = 10_000;

// 08 3.2 `Project`
export interface ProjectData {
  id: string;
  title: string;
  genreTemplate: string;
  keywords: string[];
  totalEpisodes: number;
  charsPerEpisode: { min: number; max: number };
  lengthTolerance: number;
  allowedCharRange: { min: number; max: number };
  forbiddenElements: string[];
  ideaMemo: string;
  settingsRev: number;
  archivedAt: string | null;
  lockedCount: number;
  activePlanRevision: { id: string; status: 'generating' | 'proposed'; newTotal: number } | null;
  storyState: {
    asOfEpisode: number;
    pendingFor: number | null;
    failed: { episodeNumber: number; jobId: string; message: string } | null;
  };
  inputFilter: {
    verdict: 'pass' | 'warn' | null;
    jobStatus: string | null;
    findingCount: number;
    reportId: string | null;
    dismissed: boolean;
    // 보드 배너 첫 발견 사항(06 FR-412, D-745)
    firstFinding: { name: string; field: string | null } | null;
  };
  usage: { monthUsd: number; totalUsd: number };
  activeJobCount: number;
  writingGate: BoardWritingGate;
  documents: BoardDocument[];
  createdAt: string;
  updatedAt: string;
}

// 서버 컴포넌트가 읽은 값(11 10.2 `initialData` + `initialDataUpdatedAt`)
export interface InitialProject {
  project: ProjectData;
  fetchedAt: number;
}

const projectQueryOptions = (projectId: string, pollWhileOffline: boolean) => ({
  queryKey: queryKeys.project(projectId),
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (await apiFetch<{ project: ProjectData }>(`/api/projects/${projectId}`, { signal })).project,
  staleTime: PROJECT_STALE_TIME_MS,
  refetchInterval: pollWhileOffline ? OFFLINE_POLL_INTERVAL_MS : (false as const),
});

// 서버 첫 렌더 값이 있는 화면(레이아웃·보드)은 `data`가 항상 있다.
export function useProject(
  projectId: string,
  initial: InitialProject,
  options?: { pollWhileOffline: boolean },
) {
  return useQuery({
    ...projectQueryOptions(projectId, options?.pollWhileOffline === true),
    initialData: initial.project,
    initialDataUpdatedAt: initial.fetchedAt,
  });
}

// 레이아웃이 이미 채운 캐시를 읽는 하위 컴포넌트(설정 시트)용
export function useProjectQuery(projectId: string) {
  return useQuery(projectQueryOptions(projectId, false));
}

// 202 작업 시작(D-03·D-08)은 클릭 1회마다 새 Idempotency-Key를 만든다(11 10.4).
export function useDocumentJobAction(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      docType,
      action,
    }: {
      docType: DocumentTypeCode;
      action: 'generate' | 'submit';
    }) =>
      apiFetch<unknown>(`/api/projects/${projectId}/documents/${docType}/${action}`, {
        method: 'POST',
        ...(action === 'generate' && { body: { mode: 'generate' } }),
        idempotencyKey: crypto.randomUUID(),
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
  });
}

// J-03 취소. 409 `JOB_NOT_CANCELABLE`도 재조회로 버튼을 다시 맞춘다(11 9.2).
export function useCancelJob(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) =>
      apiFetch<unknown>(`/api/jobs/${jobId}/cancel`, { method: 'POST' }),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.jobs(projectId) }),
      ]),
  });
}

// P-04 본문(바뀐 필드만 + `baseSettingsRev`, 08 1.8·D-109)
export interface ProjectSettingsPatch {
  title?: string;
  genreTemplate?: string;
  keywords?: string[];
  totalEpisodes?: number;
  charsPerEpisode?: { min: number; max: number };
  lengthTolerance?: number;
  forbiddenElements?: string[];
  ideaMemo?: string;
  baseSettingsRev: number;
}

export interface UpdatedProjectResponse {
  project: ProjectData;
  changed: boolean;
  staleDocuments: DocumentTypeCode[];
}

// 응답의 `project`는 서버가 확정한 값이라 바로 캐시에 넣는다(11 10.2 마지막 항목).
export function useUpdateProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: ProjectSettingsPatch) =>
      apiFetch<UpdatedProjectResponse>(`/api/projects/${projectId}`, {
        method: 'PATCH',
        body: patch,
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(queryKeys.project(projectId), data.project);
      await queryClient.invalidateQueries({ queryKey: queryKeys.projectsAll() });
    },
  });
}

// P-09 입력 필터 경고 숨기기(06 FR-412, D-156). 서버 저장이므로 200 응답의 `project`로 캐시를 바꾼 뒤 배너가 사라진다(11 9.5).
export function useDismissInputFilter(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (reportId: string) =>
      apiFetch<{ project: ProjectData }>(`/api/projects/${projectId}/input-filter/dismissal`, {
        method: 'PUT',
        body: { reportId },
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.project(projectId), data.project);
    },
  });
}

// 2.3 워커 확인: 60초마다 A-04. 503은 판단을 보류한다(워커 배너를 띄우지 않음).
export function useWorkerMissing(): boolean {
  const { data } = useQuery({
    queryKey: queryKeys.health(),
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<{ worker: 'ok' | 'missing' }>('/api/health', { signal });
      } catch (error) {
        if (error instanceof ApiError && error.status === 503) return null;
        throw error;
      }
    },
    staleTime: 0,
    refetchInterval: HEALTH_REFETCH_INTERVAL_MS,
    retry: false,
  });
  return data?.worker === 'missing';
}
