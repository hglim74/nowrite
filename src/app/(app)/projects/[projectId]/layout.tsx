import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { z } from 'zod';

import { ProjectConnectionStatus } from '@/components/project/connection-status';
import { ProjectEventsProvider } from '@/hooks/use-project-events';

// 프로젝트 하위 화면 공통 레이아웃(11 2.3, D-151). SSE(S-01) 연결을 탭당 1개 열고 화면 이동에서 유지한다.
// 상단 내비·배너·소유자 확인 조회는 프로젝트 화면 작업(T-211)이 채운다(D-705).
const projectIdSchema = z.uuid();

export default async function ProjectLayout({
  children,
  params,
}: Readonly<{ children: ReactNode; params: Promise<{ projectId: string }> }>) {
  const { projectId } = await params;
  if (!projectIdSchema.safeParse(projectId).success) notFound();
  return (
    <ProjectEventsProvider projectId={projectId}>
      <div className="flex justify-end px-6 pt-3">
        <ProjectConnectionStatus />
      </div>
      {children}
    </ProjectEventsProvider>
  );
}
