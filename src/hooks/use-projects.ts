'use client';

// 프로젝트 목록(P-02)·보관(P-05)·보관 해제(P-06) 훅(11 5.1·10.2). 목록은 SSE 없이 창 포커스 + 30초 간격으로
// 다시 조회한다(D-114).
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import type { GateLabelCode } from '@/lib/ui/project-labels';

export const PROJECTS_STALE_TIME_MS = 30_000;
export const PROJECTS_REFETCH_INTERVAL_MS = 30_000;
const PAGE_LIMIT = 50;

// 08 3.2 `ProjectCard`
export interface ProjectCardData {
  id: string;
  title: string;
  genreTemplate: string;
  totalEpisodes: number;
  lockedCount: number;
  approvedDocumentCount: number;
  gateLabel: GateLabelCode;
  activeJobCount: number;
  updatedAt: string;
  archivedAt: string | null;
}

export interface ProjectListPage {
  items: ProjectCardData[];
  nextCursor: string | null;
}

const listPath = (archived: boolean, cursor: string | null): string => {
  const params = new URLSearchParams({ archived: String(archived), limit: String(PAGE_LIMIT) });
  if (cursor !== null) params.set('cursor', cursor);
  return `/api/projects?${params.toString()}`;
};

// 서버 컴포넌트가 읽은 첫 페이지(11 10.2 `initialData`). 해당 탭 목록에만 넣는다.
export interface InitialProjectPage {
  archived: boolean;
  page: ProjectListPage;
  fetchedAt: number;
}

export function useProjectList(archived: boolean, initial?: InitialProjectPage) {
  const seed = initial?.archived === archived ? initial : undefined;
  return useInfiniteQuery({
    queryKey: queryKeys.projects({ archived }),
    queryFn: ({ pageParam, signal }) =>
      apiFetch<ProjectListPage>(listPath(archived, pageParam), { signal }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    ...(seed !== undefined && {
      initialData: { pages: [seed.page], pageParams: [null] },
      initialDataUpdatedAt: seed.fetchedAt,
    }),
    staleTime: PROJECTS_STALE_TIME_MS,
    refetchOnWindowFocus: true,
    refetchInterval: PROJECTS_REFETCH_INTERVAL_MS,
  });
}

// 보관·해제는 낙관적 업데이트 없이 응답 뒤 두 탭 목록을 모두 무효화한다(11 10.3).
export function useArchiveProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ projectId, archive }: { projectId: string; archive: boolean }) =>
      apiFetch<unknown>(`/api/projects/${projectId}/${archive ? 'archive' : 'unarchive'}`, {
        method: 'POST',
      }),
    onSuccess: async (_data, { projectId }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.projectsAll() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
      ]);
    },
  });
}
