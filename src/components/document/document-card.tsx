'use client';

// 문서 보드 카드(11 5.3 `DocumentCard`, 03 FR-150). 상태·버전·판정·구조 경고·활성 작업·stale 사유·수정 시각·다음 행동을 보인다.
// 행위 실패 문구는 토스트 컴포넌트(T-212 이후) 전이라 카드 안에 `role="alert"`로 둔다(D-732).
import { Loader2 } from 'lucide-react';
import Link from 'next/link';

import { StatusBadge, VerdictBadge } from '@/components/document/status-badge';
import { Button } from '@/components/ui/button';
import { useCancelJob, useDocumentJobAction } from '@/hooks/use-project';
import { ApiError, NetworkError } from '@/lib/api-client';
import {
  type BoardDocument,
  cardAction,
  jobProgressLine,
  resolutionHint,
  staleLine,
  versionLine,
} from '@/lib/ui/board';
import { formatRelativeTime } from '@/lib/ui/relative-time';
import { DOCUMENT_TYPE_NAMES, formatKstDateTime } from '@/lib/ui/version-labels';
import { cn } from '@/lib/utils';

const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';

const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof NetworkError ? error.message : UNEXPECTED_MESSAGE;

export function DocumentCard({
  projectId,
  doc,
  archived,
  nowMs,
  highlight,
}: Readonly<{
  projectId: string;
  doc: BoardDocument;
  archived: boolean;
  nowMs: number;
  highlight: boolean;
}>) {
  const jobAction = useDocumentJobAction(projectId);
  const cancel = useCancelJob(projectId);
  const action = cardAction(doc, archived);
  const hint = archived ? null : resolutionHint(doc);
  const name = DOCUMENT_TYPE_NAMES[doc.type];
  const editorHref = `/projects/${projectId}/documents/${doc.type}`;
  const progress = doc.activeJob === null ? null : jobProgressLine(doc.activeJob, nowMs);
  const error = jobAction.error ?? cancel.error;
  const titleId = `doc-card-${doc.type}`;

  return (
    <article
      data-testid="document-card"
      data-doc-type={doc.type}
      aria-labelledby={titleId}
      className={cn(
        'relative flex flex-col gap-2 rounded-lg border bg-background p-4',
        highlight && 'border-2 border-blue-600',
      )}
    >
      <h2 id={titleId} className="text-base font-semibold">
        <Link href={editorHref} className="hover:underline focus-visible:underline">
          {name}
        </Link>
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={doc.status} />
        <VerdictBadge verdict={doc.verdict} />
      </div>
      <p className="text-sm">
        <span data-testid="version-line">{versionLine(doc)}</span>
        {doc.structureWarningCount > 0 && (
          <span data-testid="structure-warnings" className="text-amber-800">
            {' '}
            · 구조 경고 {doc.structureWarningCount}
          </span>
        )}
      </p>
      {doc.stale !== null && (
        <p data-testid="stale-line" className="text-sm text-orange-900">
          {staleLine(doc.stale)}
        </p>
      )}
      {progress !== null && (
        <p data-testid="job-progress" className="text-sm text-blue-800">
          {progress}
        </p>
      )}
      {highlight && (
        <p className="text-sm text-blue-800">여기서 시작하세요 — ① 작품 기획서를 AI로 생성합니다</p>
      )}
      <time
        dateTime={doc.updatedAt}
        title={formatKstDateTime(doc.updatedAt)}
        className="text-xs text-muted-foreground"
      >
        {formatRelativeTime(doc.updatedAt, nowMs)}
      </time>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        {action.kind === 'open' && (
          <Button asChild size="sm" variant="outline">
            <Link href={editorHref} aria-label={`${name} ${action.label}`}>
              {action.label}
            </Link>
          </Button>
        )}
        {action.kind === 'blocked' && (
          <Button size="sm" variant="outline" disabled aria-label={`${name} ${action.label}`}>
            {action.label}
          </Button>
        )}
        {(action.kind === 'generate' || action.kind === 'submit') && (
          <Button
            size="sm"
            aria-label={`${name} ${action.label}`}
            aria-busy={jobAction.isPending}
            disabled={jobAction.isPending}
            onClick={() => {
              jobAction.mutate({ docType: doc.type, action: action.kind });
            }}
          >
            {jobAction.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            {action.label}
          </Button>
        )}
        {action.kind === 'wait' && (
          <>
            <Button size="sm" variant="outline" disabled aria-label={`${name} ${action.label}`}>
              {action.label}
            </Button>
            {action.jobId !== null && (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`${name} 작업 취소`}
                aria-busy={cancel.isPending}
                disabled={cancel.isPending || action.cancelRequested || cancel.isSuccess}
                onClick={() => {
                  if (action.jobId !== null) cancel.mutate(action.jobId);
                }}
              >
                {action.cancelRequested || cancel.isSuccess ? '취소 요청됨…' : '취소'}
              </Button>
            )}
          </>
        )}
        {hint !== null && (
          <span
            data-testid="resolution-hint"
            className={cn('text-xs', hint.ready ? 'text-blue-800' : 'text-muted-foreground')}
          >
            {hint.ready && <span aria-hidden="true">● </span>}
            {hint.text}
          </span>
        )}
      </div>
      {error !== null && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(error)}
        </p>
      )}
    </article>
  );
}
