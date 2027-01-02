'use client';

// 입력 필터 미리보기(06 FR-411·412, 08 3.3 P-07·P-08). 프로젝트가 없으면 P-07, 있으면 P-08을 부른다.
// 미리보기 실패는 무시한다(경고 줄 없음, 전송도 막지 않음, 11 5.2 오류 행).
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { apiFetch } from '@/lib/api-client';
import { queryKeys } from '@/lib/query/keys';
import { type InputFilterPreviewFinding, previewRequestText } from '@/lib/ui/input-filter';

const previewUrl = (projectId: string | null) =>
  projectId === null
    ? '/api/input-filter/preview'
    : `/api/projects/${projectId}/input-filter/preview`;

const previewQueryOptions = (projectId: string | null, text: string) => ({
  queryKey: queryKeys.inputFilterPreview(projectId, text),
  queryFn: async ({ signal }: { signal: AbortSignal }) =>
    (
      await apiFetch<{ findings: InputFilterPreviewFinding[] }>(previewUrl(projectId), {
        method: 'POST',
        body: { text },
        signal,
      })
    ).findings,
  // L1은 같은 입력에 같은 결과라 다시 읽지 않는다.
  staleTime: Infinity,
  retry: false,
});

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (delayMs === 0) return undefined;
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [value, delayMs]);
  return delayMs === 0 ? value : debounced;
}

const NO_FINDINGS: InputFilterPreviewFinding[] = [];

// 입력 정지 `delayMs` 뒤 미리보기한다. 반환 `text`는 발견 구간의 기준 텍스트(요청한 값)다.
export function useInputFilterPreview(
  text: string,
  { projectId = null, delayMs = 0 }: { projectId?: string | null; delayMs?: number } = {},
): { text: string; findings: InputFilterPreviewFinding[] } {
  const debounced = useDebounced(text, delayMs);
  const requestText = previewRequestText(debounced);
  const { data } = useQuery({
    ...previewQueryOptions(projectId, requestText ?? ''),
    enabled: requestText !== null,
  });
  return {
    text: requestText ?? '',
    findings: requestText === null ? NO_FINDINGS : (data ?? NO_FINDINGS),
  };
}

// 전송 직전 발견 수(전송 확인 모달, 06 FR-412). 디바운스 중이던 입력도 여기서 바로 확인한다. 실패한 입력은 0건이다.
export async function countInputFilterFindings(
  queryClient: QueryClient,
  texts: readonly string[],
  projectId: string | null = null,
): Promise<number> {
  const counts = await Promise.all(
    texts.map(async (text) => {
      const requestText = previewRequestText(text);
      if (requestText === null) return 0;
      try {
        return (await queryClient.query(previewQueryOptions(projectId, requestText))).length;
      } catch {
        return 0;
      }
    }),
  );
  return counts.reduce((sum, n) => sum + n, 0);
}
