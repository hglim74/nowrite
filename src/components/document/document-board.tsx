'use client';

// 문서 보드(11 5.3, 03 FR-150). 첫 렌더는 서버 컴포넌트가 읽은 P-03을 `initialData`로 쓰고, 이후 갱신은
// SSE `entity.updated`·`job.*`가 `['project', pid]`를 무효화해 다시 읽는다(AC-150-2, 레이아웃의 ProjectEventsProvider).
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { DocumentCard } from '@/components/document/document-card';
import { type InitialProject, useProject } from '@/hooks/use-project';
import { approvedCount, type BoardDocument, DOCUMENT_COUNT, isFreshBoard } from '@/lib/ui/board';
import { genreTemplateLabel } from '@/lib/ui/project-labels';
import { DOCUMENT_TYPE_CODES } from '@/lib/ui/version-labels';

const usd = (value: number): string => `$${value.toFixed(2)}`;

// 경과 시간(1초)·상대 시간 갱신용 시계. 활성 작업이 없으면 30초마다만 깨운다.
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, intervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [intervalMs]);
  return now;
}

// 1행 ①②③, 2행 ④⑤⑥(03 FR-150 레이아웃). 칸 중심 좌표(viewBox 600×400)로 의존 선을 그린다.
const CELL_CENTER = (index: number): { x: number; y: number } => ({
  x: 100 + (index % 3) * 200,
  y: index < 3 ? 100 : 300,
});

function DependencyArrows({ documents }: Readonly<{ documents: readonly BoardDocument[] }>) {
  const edges = documents.flatMap((doc) =>
    doc.dependencies.map((dep) => ({
      from: DOCUMENT_TYPE_CODES.indexOf(dep.type),
      to: DOCUMENT_TYPE_CODES.indexOf(doc.type),
    })),
  );
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 400"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-0 hidden size-full text-muted-foreground/60 lg:block"
    >
      {edges.map(({ from, to }) => {
        const a = CELL_CENTER(from);
        const b = CELL_CENTER(to);
        return (
          <line
            key={`${String(from)}-${String(to)}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="currentColor"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
    </svg>
  );
}

function ApprovalProgress({ approved }: Readonly<{ approved: number }>) {
  return (
    <div className="flex items-center gap-2 text-sm">
      <span data-testid="approval-count">
        승인 {approved}/{DOCUMENT_COUNT}
      </span>
      <div
        role="progressbar"
        aria-label="승인된 기획 문서"
        aria-valuemin={0}
        aria-valuemax={DOCUMENT_COUNT}
        aria-valuenow={approved}
        className="h-2 w-24 overflow-hidden rounded bg-muted"
      >
        <div
          className="h-full bg-emerald-600"
          style={{ width: `${String((approved / DOCUMENT_COUNT) * 100)}%` }}
        />
      </div>
    </div>
  );
}

export function DocumentBoard({
  projectId,
  initial,
}: Readonly<{ projectId: string; initial: InitialProject }>) {
  const { data: project, isFetching, isError } = useProject(projectId, initial);
  const hasActiveJob = project.documents.some((doc) => doc.activeJob !== null);
  const nowMs = useNow(hasActiveJob ? 1_000 : 30_000);
  const archived = project.archivedAt !== null;
  const fresh = isFreshBoard(project.documents);

  return (
    <div className="flex flex-col gap-4">
      {isFetching && (
        <div
          aria-hidden="true"
          className="fixed inset-x-0 top-0 z-50 h-0.5 animate-pulse bg-blue-600 motion-reduce:animate-none"
        />
      )}
      {isError && (
        <p role="alert" className="text-sm text-orange-800">
          최신 상태를 불러오지 못했습니다 · 다시 시도
        </p>
      )}
      <section
        aria-label="프로젝트 요약"
        className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2"
      >
        <h1 className="text-xl font-semibold tracking-tight">
          {project.title}{' '}
          <span className="text-base font-normal text-muted-foreground">
            · {genreTemplateLabel(project.genreTemplate)}
          </span>
        </h1>
        <div className="flex flex-wrap items-center gap-4">
          <Link href="/usage" className="text-sm text-muted-foreground hover:underline">
            이번 달 {usd(project.usage.monthUsd)} · 이 프로젝트 {usd(project.usage.totalUsd)}
          </Link>
          <ApprovalProgress approved={approvedCount(project.documents)} />
        </div>
      </section>
      <div className="relative">
        <DependencyArrows documents={project.documents} />
        <div className="relative grid gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-10">
          {project.documents.map((doc) => (
            <DocumentCard
              key={doc.type}
              projectId={projectId}
              doc={doc}
              archived={archived}
              nowMs={nowMs}
              highlight={fresh && !archived && doc.type === 'project_brief'}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
