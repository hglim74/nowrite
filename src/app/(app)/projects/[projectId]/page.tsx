import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { z } from 'zod';

import { DocumentBoard } from '@/components/document/document-board';
import { ProjectSettingsSheet } from '@/components/project/project-settings-sheet';
import { env } from '@/server/config/env';

import { loadInitialProject } from './_lib/initial-project';

// S2 문서 보드(11 5.3) + 프로젝트 설정 시트(`?panel=settings`, 5.3.1). 첫 렌더는 P-03을 서버에서 읽어 넘긴다(11 10.2).
export const metadata: Metadata = {
  title: '문서 보드 · NoWrite',
};

const projectIdSchema = z.uuid();

export default async function ProjectBoardPage({
  params,
}: Readonly<{ params: Promise<{ projectId: string }> }>) {
  const { projectId } = await params;
  if (!projectIdSchema.safeParse(projectId).success) notFound();
  const initial = await loadInitialProject(projectId);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-6">
      <DocumentBoard projectId={projectId} initial={initial} />
      <Suspense>
        <ProjectSettingsSheet
          projectId={projectId}
          showVoyageRow={env.EMBEDDING_PROVIDER === 'voyage'}
        />
      </Suspense>
    </main>
  );
}
