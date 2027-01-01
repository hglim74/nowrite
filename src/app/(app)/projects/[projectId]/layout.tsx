import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { ProjectChrome } from '@/components/project/project-chrome';
import { ProjectEventsProvider } from '@/hooks/use-project-events';

import { loadInitialProject } from './_lib/initial-project';

// 프로젝트 하위 화면 공통 레이아웃(11 2.3, D-151). SSE(S-01) 연결을 탭당 1개 열고 화면 이동에서 유지한다.
// 머리글·내비·연결 표시·배너(2.4)는 P-03 캐시를 읽는 `ProjectChrome`이 그린다(D-732).
const projectIdSchema = z.uuid();

export default async function ProjectLayout({
  children,
  params,
}: Readonly<{ children: ReactNode; params: Promise<{ projectId: string }> }>) {
  const { projectId } = await params;
  if (!projectIdSchema.safeParse(projectId).success) notFound();
  const initial = await loadInitialProject(projectId);
  return (
    <ProjectEventsProvider projectId={projectId}>
      <ProjectChrome projectId={projectId} initial={initial} />
      {children}
    </ProjectEventsProvider>
  );
}
