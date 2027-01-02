'use client';

// 배너 영역(11 2.3 `BannerStack`, 2.4 우선순위). 최대 3개를 보이고 나머지는 "알림 n개 더"로 펼친다.
// 정보 배너는 `role="status"`, 실패·경고는 `role="alert"`다.
import { CircleCheck, Info, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';

import { ArchiveProjectButton } from '@/components/project/archive-project-button';
import { Button } from '@/components/ui/button';
import { useDismissInputFilter } from '@/hooks/use-project';
import { ApiError, NetworkError } from '@/lib/api-client';
import { type BannerTone, type BoardBanner, documentMark, VISIBLE_BANNERS } from '@/lib/ui/board';
import { type BannerInputFilter, inputFilterBannerText } from '@/lib/ui/input-filter';
import { cn } from '@/lib/utils';

const TONE_CLASS: Record<BannerTone, string> = {
  gray: 'border-slate-300 bg-slate-50 text-slate-800',
  info: 'border-blue-200 bg-blue-50 text-blue-900',
  warn: 'border-orange-300 bg-orange-50 text-orange-900',
  success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
};

const TONE_ICON = {
  gray: Info,
  info: Info,
  warn: TriangleAlert,
  success: CircleCheck,
} as const;

function Banner({
  banner,
  text,
  action,
}: Readonly<{ banner: BoardBanner; text: string; action?: ReactNode }>) {
  const Icon = TONE_ICON[banner.tone];
  return (
    <div
      data-testid="banner"
      data-banner={banner.id}
      role={banner.tone === 'warn' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-center gap-3 rounded-md border px-4 py-2 text-sm',
        TONE_CLASS[banner.tone],
      )}
    >
      <Icon aria-hidden="true" className="size-4 shrink-0" />
      <p className="flex-1">{text}</p>
      {action}
    </div>
  );
}

// 순위 9 입력 필터 경고(06 FR-412). [이 결과 숨기기]는 P-09 200 뒤 숨기고, 보관 프로젝트에서는 보이지 않는다(쓰기 409).
function InputFilterBanner({
  banner,
  projectId,
  inputFilter,
  archived,
}: Readonly<{
  banner: Extract<BoardBanner, { id: 'input-filter' }>;
  projectId: string;
  inputFilter: BannerInputFilter;
  archived: boolean;
}>) {
  const dismiss = useDismissInputFilter(projectId);
  const { reportId } = banner;
  const error = dismiss.error;
  return (
    <Banner
      banner={banner}
      text={inputFilterBannerText(inputFilter)}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {error !== null && (
            <span className="text-xs text-destructive">
              {error instanceof ApiError || error instanceof NetworkError
                ? error.message
                : '요청을 처리하지 못했습니다. 다시 시도하세요.'}
            </span>
          )}
          <Button asChild size="xs" variant="outline">
            <Link href={`/projects/${projectId}?panel=settings`} scroll={false}>
              프로젝트 설정에서 수정
            </Link>
          </Button>
          {!archived && reportId !== null && (
            <Button
              size="xs"
              variant="ghost"
              disabled={dismiss.isPending}
              aria-busy={dismiss.isPending}
              onClick={() => {
                dismiss.mutate(reportId);
              }}
            >
              이 결과 숨기기
            </Button>
          )}
        </div>
      }
    />
  );
}

function BannerView({
  banner,
  projectId,
  projectTitle,
  inputFilter,
  archived,
}: Readonly<{
  banner: BoardBanner;
  projectId: string;
  projectTitle: string;
  inputFilter: BannerInputFilter;
  archived: boolean;
}>) {
  switch (banner.id) {
    case 'archived':
      return (
        <Banner
          banner={banner}
          text="보관된 프로젝트 — 읽기 전용"
          action={<ArchiveProjectButton projectId={projectId} title={projectTitle} archived />}
        />
      );
    case 'worker':
      return (
        <Banner
          banner={banner}
          text="작업 처리기가 응답하지 않습니다. 생성·검사가 진행되지 않습니다."
        />
      );
    case 'offline':
      return (
        <Banner
          banner={banner}
          text="실시간 연결이 끊겨 10초마다 상태를 확인합니다."
          action={
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                window.location.reload();
              }}
            >
              다시 연결
            </Button>
          }
        />
      );
    case 'plan-revision-stale': {
      const mark = documentMark(banner.docType);
      return (
        <Banner
          banner={banner}
          text="총 회차 조정 반영 중 — ④ 남은 구간 재구성 → ⑤ 재구성 후 집필을 재개할 수 있습니다."
          action={
            <Button asChild size="xs" variant="outline">
              <Link href={`/projects/${projectId}/documents/${banner.docType}`}>
                {mark} 재구성하기
              </Link>
            </Button>
          }
        />
      );
    }
    case 'plan-revision':
      return (
        <Banner
          banner={banner}
          text={banner.text}
          action={
            banner.status === 'proposed' ? (
              <Button asChild size="xs" variant="outline">
                <Link href={`/projects/${projectId}/plan-revisions/${banner.revisionId}`}>
                  검토하기
                </Link>
              </Button>
            ) : undefined
          }
        />
      );
    case 'gate':
      return (
        <Banner
          banner={banner}
          text={banner.gate.text}
          action={
            banner.gate.kind === 'open' ? (
              <Button asChild size="xs" variant="outline">
                <Link href={`/projects/${projectId}/episodes`}>회차 목록으로</Link>
              </Button>
            ) : undefined
          }
        />
      );
    case 'input-filter':
      return (
        <InputFilterBanner
          banner={banner}
          projectId={projectId}
          inputFilter={inputFilter}
          archived={archived}
        />
      );
  }
}

export function BannerStack({
  banners,
  projectId,
  projectTitle,
  inputFilter,
  archived,
}: Readonly<{
  banners: readonly BoardBanner[];
  projectId: string;
  projectTitle: string;
  inputFilter: BannerInputFilter;
  archived: boolean;
}>) {
  const [expanded, setExpanded] = useState(false);
  if (banners.length === 0) return null;
  const visible = expanded ? banners : banners.slice(0, VISIBLE_BANNERS);
  const hidden = banners.length - visible.length;
  return (
    <div aria-label="알림" className="flex flex-col gap-2">
      {visible.map((banner) => (
        <BannerView
          key={banner.id}
          banner={banner}
          projectId={projectId}
          projectTitle={projectTitle}
          inputFilter={inputFilter}
          archived={archived}
        />
      ))}
      {hidden > 0 && (
        <Button
          size="xs"
          variant="ghost"
          className="self-start"
          onClick={() => {
            setExpanded(true);
          }}
        >
          알림 {hidden}개 더
        </Button>
      )}
    </div>
  );
}
