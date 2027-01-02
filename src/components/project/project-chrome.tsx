'use client';

// 프로젝트 공통 레이아웃 머리글(11 2.3 `ProjectHeader`·`ProjectNav`·연결 표시·`BannerStack`).
// 프로젝트 값은 P-03 캐시(`['project', pid]`)를 읽으므로 SSE 무효화로 함께 갱신된다.
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { BannerStack } from '@/components/common/banner-stack';
import { ArchiveProjectButton } from '@/components/project/archive-project-button';
import { ProjectConnectionStatus } from '@/components/project/connection-status';
import { Button } from '@/components/ui/button';
import { type InitialProject, useProject, useWorkerMissing } from '@/hooks/use-project';
import { useProjectEventsStatus } from '@/hooks/use-project-events';
import { boardBanners } from '@/lib/ui/board';
import { genreTemplateLabel } from '@/lib/ui/project-labels';
import { cn } from '@/lib/utils';

// "회차 12/100": 진행 중 회차 번호(lockedCount + 1)/총 회차, 마지막 회차 확정 뒤 "회차 완결"(11 2.3)
export const episodeNavLabel = (lockedCount: number, totalEpisodes: number): string =>
  lockedCount >= totalEpisodes
    ? '회차 완결'
    : `회차 ${String(lockedCount + 1)}/${String(totalEpisodes)}`;

export function ProjectChrome({
  projectId,
  initial,
}: Readonly<{ projectId: string; initial: InitialProject }>) {
  const status = useProjectEventsStatus();
  const offline = status === 'offline';
  const { data: project } = useProject(projectId, initial, { pollWhileOffline: offline });
  const workerMissing = useWorkerMissing();
  const pathname = usePathname();
  const base = `/projects/${projectId}`;
  const archived = project.archivedAt !== null;
  const banners = boardBanners(project, {
    workerMissing,
    offline,
    screen: pathname === base ? 'board' : 'other',
  });
  const navItems = [
    { href: base, label: '문서 보드', exact: true },
    {
      href: `${base}/episodes`,
      label: episodeNavLabel(project.lockedCount, project.totalEpisodes),
    },
    { href: `${base}/story-state`, label: '상태 기록' },
    { href: `${base}/reviews`, label: '검토 기록' },
    { href: `${base}/plan-revisions`, label: '총 회차 조정' },
  ];
  const activeJobs = project.activeJobCount;

  return (
    <div className="flex flex-col gap-3 border-b px-6 pt-3 pb-3">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm">
          <Link href="/projects" className="font-semibold">
            NoWrite
          </Link>
          <span aria-hidden="true">▸</span>
          <span data-testid="project-header-title">
            {project.title} ({genreTemplateLabel(project.genreTemplate)})
          </span>
        </p>
        <nav aria-label="프로젝트 메뉴" className="flex flex-wrap items-center gap-1">
          <Button asChild variant="ghost" size="sm">
            <Link href="/usage">사용량</Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href={`${base}?panel=settings`} scroll={false}>
              프로젝트 설정
            </Link>
          </Button>
          {!archived && (
            <ArchiveProjectButton
              projectId={projectId}
              title={project.title}
              archived={false}
              {...(activeJobs > 0 && {
                disabledReason: `진행 중인 작업 ${String(activeJobs)}개가 끝난 뒤 보관할 수 있습니다`,
              })}
            />
          )}
        </nav>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="프로젝트 화면" className="flex flex-wrap items-center gap-1">
          {navItems.map((item) => {
            const current =
              item.exact === true ? pathname === item.href : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'rounded px-2 py-1 text-sm hover:bg-muted',
                  current && 'bg-muted font-medium',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <ProjectConnectionStatus />
      </div>
      <BannerStack
        banners={banners}
        projectId={projectId}
        projectTitle={project.title}
        inputFilter={project.inputFilter}
        archived={archived}
      />
    </div>
  );
}
