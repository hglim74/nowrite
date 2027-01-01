import 'server-only';

import { notFound } from 'next/navigation';
import { cache } from 'react';

import { loadProjectView } from '@/app/api/projects/_lib/project-view';
import type { InitialProject } from '@/hooks/use-project';
import { requireOwner } from '@/server/domain/auth';
import { NotFoundError } from '@/server/errors';

// P-03 첫 렌더 데이터(11 2.1·10.2). 레이아웃과 페이지가 한 요청에서 같은 값을 쓰도록 `cache`로 한 번만 읽는다.
// 없는 프로젝트(또는 다른 소유자)는 `notFound()`다(11 2.1).
export const loadInitialProject = cache(async (projectId: string): Promise<InitialProject> => {
  const owner = await requireOwner();
  try {
    const project = await loadProjectView(owner.ownerId, projectId);
    return { project, fetchedAt: Date.now() };
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
});
