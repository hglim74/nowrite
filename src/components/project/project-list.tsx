'use client';

// 프로젝트 목록(11 5.1, 03 FR-104). 탭은 `?tab=active|archived`, "더 보기"는 다음 커서다.
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

import { ProjectCard } from '@/components/project/project-card';
import { Button } from '@/components/ui/button';
import { type InitialProjectPage, useProjectList } from '@/hooks/use-projects';
import { ApiError, NetworkError } from '@/lib/api-client';

type Tab = 'active' | 'archived';

const TAB_LABELS: Record<Tab, string> = { active: '진행 중', archived: '보관됨' };
const SKELETON_COUNT = 6;
const CLOCK_TICK_MS = 30_000;
const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';

// 탭 개수는 불러온 카드 수이고, 다음 페이지가 남았으면 "+"를 붙인다(P-02에 전체 개수가 없음, D-731).
const countLabel = (list: ReturnType<typeof useProjectList>): string => {
  if (list.data === undefined) return '';
  const count = list.data.pages.reduce((sum, page) => sum + page.items.length, 0);
  return ` (${String(count)}${list.hasNextPage ? '+' : ''})`;
};

export function ProjectList({ initial }: Readonly<{ initial?: InitialProjectPage }>) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab: Tab = searchParams.get('tab') === 'archived' ? 'archived' : 'active';
  const lists: Record<Tab, ReturnType<typeof useProjectList>> = {
    active: useProjectList(false, initial),
    archived: useProjectList(true, initial),
  };
  const list = lists[tab];

  // 상대 시간("3분 전")을 목록 재조회 주기에 맞춰 다시 계산한다.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, CLOCK_TICK_MS);
    return () => {
      window.clearInterval(id);
    };
  }, []);
  // 재조회 직후에는 응답 시각을 기준으로 삼아 막 바뀐 카드가 "방금 전"으로 보이게 한다.
  const now = Math.max(nowMs, list.dataUpdatedAt);

  const selectTab = (next: Tab) => {
    router.replace(next === 'active' ? '/projects' : '/projects?tab=archived', { scroll: false });
  };

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="프로젝트 구분" className="flex gap-2">
        {(['active', 'archived'] as const).map((key) => (
          <Button
            key={key}
            role="tab"
            id={`projects-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="projects-panel"
            variant={tab === key ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => {
              selectTab(key);
            }}
          >
            {TAB_LABELS[key]}
            {countLabel(lists[key])}
          </Button>
        ))}
      </div>

      <section id="projects-panel" role="tabpanel" aria-labelledby={`projects-tab-${tab}`}>
        {list.isPending ? (
          <ul
            aria-busy="true"
            aria-label="불러오는 중"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {Array.from({ length: SKELETON_COUNT }, (_, k) => (
              <li
                key={k}
                className="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none"
              />
            ))}
          </ul>
        ) : list.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm">
            <p className="text-destructive">
              {list.error instanceof ApiError || list.error instanceof NetworkError
                ? list.error.message
                : UNEXPECTED_MESSAGE}
            </p>
            <Button variant="outline" size="sm" onClick={() => void list.refetch()}>
              다시 시도
            </Button>
          </div>
        ) : items.length === 0 ? (
          tab === 'active' ? (
            <div className="flex flex-col items-start gap-3 py-8">
              <p>아직 프로젝트가 없습니다</p>
              <Button asChild>
                <Link href="/projects/new">첫 프로젝트 만들기</Link>
              </Button>
            </div>
          ) : (
            <p className="py-8">보관된 프로젝트가 없습니다</p>
          )
        ) : (
          <div className="flex flex-col items-center gap-4">
            <ul className="grid w-full gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((project) => (
                <ProjectCard key={project.id} project={project} nowMs={now} />
              ))}
            </ul>
            {list.hasNextPage && (
              <Button
                variant="outline"
                onClick={() => void list.fetchNextPage()}
                disabled={list.isFetchingNextPage}
              >
                {list.isFetchingNextPage && <Loader2 className="animate-spin" aria-hidden="true" />}
                더 보기
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
