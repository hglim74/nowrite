'use client';

// 저작권 검토 패널(06 FR-472) 데이터: C-02 보고서 상세와 C-01 같은 대상의 이전 보고서 목록(11 5.4).
import { useQuery } from '@tanstack/react-query';

import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import type { PanelReportDetail, PanelReportListItem } from '@/lib/ui/copyright-panel';

// 패널 "이전 검사 보기"에 보일 최대 행 수(C-01 한 페이지)
export const PREVIOUS_REPORTS_LIMIT = 20;

export function useCopyrightReport(reportId: string | null) {
  return useQuery({
    queryKey: queryKeys.copyrightReport(reportId ?? ''),
    queryFn: ({ signal }) =>
      apiFetch<PanelReportDetail>(`/api/copyright-reports/${reportId ?? ''}`, { signal }),
    enabled: reportId !== null,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

// `filter`는 C-01 쿼리 문자열(예 `targetType=document&docTypes=worldbuilding`)
export function useCopyrightReportList(projectId: string, filter: string) {
  return useQuery({
    queryKey: queryKeys.copyrightReports(projectId, filter),
    queryFn: async ({ signal }) =>
      (
        await apiFetch<{ items: PanelReportListItem[]; nextCursor: string | null }>(
          `/api/projects/${projectId}/copyright-reports?${filter}&limit=${String(PREVIOUS_REPORTS_LIMIT)}`,
          { signal },
        )
      ).items,
  });
}
