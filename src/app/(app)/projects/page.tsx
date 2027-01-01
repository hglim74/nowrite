import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';

import { LogoutButton } from '@/components/auth/logout-button';
import { ProjectList } from '@/components/project/project-list';
import { Button } from '@/components/ui/button';
import type { InitialProjectPage } from '@/hooks/use-projects';
import { requireOwner } from '@/server/domain/auth';
import { listProjects } from '@/server/domain/project';

// 프로젝트 목록(11 5.1, 03 FR-104). 현재 탭의 첫 페이지는 서버에서 읽어 `initialData`로 넘긴다(11 10.2).
// 월 예산 배너(2.4 순위 11)는 사용량 화면 작업이 붙인다.
export const metadata: Metadata = {
  title: '프로젝트 · NoWrite',
};

const PAGE_LIMIT = 50;

async function loadInitialPage(ownerId: string, archived: boolean): Promise<InitialProjectPage> {
  const page = await listProjects(ownerId, { archived, limit: PAGE_LIMIT });
  return { archived, page, fetchedAt: Date.now() };
}

export default async function ProjectsPage({
  searchParams,
}: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const owner = await requireOwner();
  const archived = (await searchParams).tab === 'archived';
  const initial = await loadInitialPage(owner.ownerId, archived);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-6 py-8">
      <header className="flex items-center justify-between gap-4">
        <span className="text-lg font-semibold">NoWrite</span>
        <nav aria-label="전역" className="flex items-center gap-1">
          <Button asChild variant="ghost" size="sm">
            <Link href="/usage">사용량</Link>
          </Button>
          <LogoutButton />
        </nav>
      </header>
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">내 프로젝트</h1>
        <Button asChild>
          <Link href="/projects/new">
            <Plus aria-hidden="true" />새 프로젝트
          </Link>
        </Button>
      </div>
      <ProjectList initial={initial} />
    </main>
  );
}
