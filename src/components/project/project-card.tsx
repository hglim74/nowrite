'use client';

// 프로젝트 카드(11 5.1 `ProjectCard`, 03 FR-104). 카드 전체가 문서 보드 링크이고, 보관·해제 버튼은 링크 밖에 둔다.
import Link from 'next/link';

import { GateLabelBadge } from '@/components/project/gate-label-badge';
import { ArchiveProjectButton } from '@/components/project/archive-project-button';
import type { ProjectCardData } from '@/hooks/use-projects';
import { genreTemplateLabel } from '@/lib/ui/project-labels';
import { formatRelativeTime } from '@/lib/ui/relative-time';
import { formatKstDateTime } from '@/lib/ui/version-labels';

const DOCUMENT_COUNT = 6;

export function ProjectCard({
  project,
  nowMs,
}: Readonly<{ project: ProjectCardData; nowMs: number }>) {
  const archived = project.archivedAt !== null;
  return (
    <li
      data-testid="project-card"
      className={`relative flex flex-col gap-1 rounded-lg border p-4 transition-colors hover:bg-accent/40 ${
        archived ? 'border-muted-foreground/40 text-muted-foreground' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-base font-semibold break-all">
          <Link
            href={`/projects/${project.id}`}
            className="after:absolute after:inset-0 after:content-[''] focus-visible:underline"
          >
            {project.title}
          </Link>
        </h2>
        {archived && (
          <span className="shrink-0 rounded border px-1.5 text-xs text-muted-foreground">
            보관됨
          </span>
        )}
      </div>
      <p className="text-sm">
        {genreTemplateLabel(project.genreTemplate)} · 총 {project.totalEpisodes.toLocaleString()}화
      </p>
      <p className="text-sm">
        확정 {project.lockedCount.toLocaleString()}화 · 승인 {project.approvedDocumentCount}/
        {DOCUMENT_COUNT}
      </p>
      <p className="flex items-center gap-3">
        <GateLabelBadge gateLabel={project.gateLabel} />
        {project.activeJobCount >= 1 && (
          <span className="text-sm text-muted-foreground">작업 {project.activeJobCount}개</span>
        )}
      </p>
      <div className="flex items-center justify-between gap-2">
        <time
          dateTime={project.updatedAt}
          title={formatKstDateTime(project.updatedAt)}
          className="text-xs text-muted-foreground"
        >
          {formatRelativeTime(project.updatedAt, nowMs)} 수정
        </time>
        {/* 링크 덮개(after:inset-0) 위로 올려 눌리게 한다. */}
        <div className="relative z-10">
          <ArchiveProjectButton projectId={project.id} title={project.title} archived={archived} />
        </div>
      </div>
    </li>
  );
}
