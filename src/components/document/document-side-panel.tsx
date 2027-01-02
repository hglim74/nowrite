'use client';

// 문서 에디터 오른쪽 패널(11 5.4 `RightPanelTabs`): `AiRevisePanel`(03 FR-122), `CopyrightPanel`(공용, 06 FR-472),
// `VersionListPanel`(03 FR-126, 05 FR-370·371), `ApprovalHistoryPanel`(03 FR-132).
// 비교·"변경 보기"는 `?compare=<left>,<right>` diff 진입점(05 FR-373, `VersionDiff`)으로 이동한다.
import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { type RefObject, useState } from 'react';

import { CopyrightPanel, type CopyrightPanelProps } from '@/components/copyright/copyright-panel';
import { InputFilterHint } from '@/components/copyright/input-filter-hint';
import { textareaClass } from '@/components/document/document-dialogs';
import { VerdictBadge } from '@/components/document/status-badge';
import { Button } from '@/components/ui/button';
import { useDocumentApprovals, useDocumentVersions } from '@/hooks/use-document-editor';
import { documentDiffHref, SAME_VERSION_REASON, selectedVersionsPair } from '@/lib/diff-entry';
import type { ToolbarButtonState } from '@/lib/ui/document-editor';
import { reportHref } from '@/lib/ui/copyright-panel';
import {
  APPROVAL_DECISION_LABELS,
  canSendInstruction,
  counterLine,
  INSTRUCTION_MAX,
  reviseBubbles,
  revertLabel,
  versionBadges,
} from '@/lib/ui/document-panels';
import {
  type DocumentTypeCode,
  formatKstDateTime,
  versionSourceLabel,
} from '@/lib/ui/version-labels';
import { cn } from '@/lib/utils';

export type SidePanelTab = 'revise' | 'copyright' | 'versions' | 'approvals';

const TAB_LABELS: Record<SidePanelTab, string> = {
  revise: 'AI 수정',
  copyright: '저작권',
  versions: '버전',
  approvals: '이력',
};

interface SidePanelProps {
  projectId: string;
  docType: DocumentTypeCode;
  currentVersionId: string | null;
  tab: SidePanelTab;
  onTab: (tab: SidePanelTab) => void;
  // AI 수정 입력(부모가 가져 수정 요청 사유를 미리 채운다, 03 FR-122)
  instruction: string;
  onInstruction: (value: string) => void;
  instructionRef: RefObject<HTMLTextAreaElement | null>;
  reviseState: ToolbarButtonState | null;
  reviseBusy: boolean;
  onSendRevise: () => void;
  // 되돌리기. null이면 행위 숨김(보관, 11 5.4 권한 ①)
  revertState: ToolbarButtonState | null;
  revertBusy: boolean;
  onRevert: (versionId: string) => void;
  copyright: CopyrightPanelProps;
}

export function DocumentSidePanel(props: Readonly<SidePanelProps>) {
  const { tab, onTab } = props;
  return (
    <aside aria-label="문서 패널" className="flex min-w-0 flex-col gap-2 text-sm">
      <div role="tablist" aria-label="문서 패널" className="flex gap-1 border-b">
        {(Object.keys(TAB_LABELS) as SidePanelTab[]).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`doc-panel-tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`doc-panel-${key}`}
            className={cn(
              '-mb-px border-b-2 px-2 py-1',
              tab === key ? 'border-primary font-medium' : 'border-transparent hover:bg-accent',
            )}
            onClick={() => {
              onTab(key);
            }}
          >
            {TAB_LABELS[key]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`doc-panel-${tab}`} aria-labelledby={`doc-panel-tab-${tab}`}>
        {tab === 'revise' ? <RevisePanel {...props} /> : null}
        {tab === 'copyright' ? <CopyrightPanel {...props.copyright} /> : null}
        {tab === 'versions' ? <VersionPanel {...props} /> : null}
        {tab === 'approvals' ? <ApprovalPanel {...props} /> : null}
      </div>
    </aside>
  );
}

function PanelLoading() {
  return (
    <p role="status" className="flex items-center gap-1 text-muted-foreground">
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      불러오는 중
    </p>
  );
}

function PanelError() {
  return (
    <p role="alert" className="text-destructive">
      목록을 불러오지 못했습니다.
    </p>
  );
}

function RevisePanel({
  projectId,
  docType,
  instruction,
  onInstruction,
  instructionRef,
  reviseState,
  reviseBusy,
  onSendRevise,
}: Readonly<SidePanelProps>) {
  const versions = useDocumentVersions(projectId, docType);
  const items = versions.data?.pages.flatMap((page) => page.items) ?? [];
  const bubbles = reviseBubbles(items);
  const canSend = reviseState?.enabled === true && canSendInstruction(instruction) && !reviseBusy;
  const send = () => {
    if (canSend) onSendRevise();
  };

  return (
    <div className="flex flex-col gap-3">
      {versions.isPending ? <PanelLoading /> : null}
      {versions.isError ? <PanelError /> : null}
      {versions.isSuccess && bubbles.length === 0 ? (
        <p className="text-muted-foreground">AI 수정 요청 기록이 없습니다.</p>
      ) : null}
      <ol className="flex flex-col gap-2" aria-label="AI 수정 요청 기록">
        {bubbles.map((bubble) => (
          <li key={bubble.versionId} className="flex flex-col gap-1 rounded-md bg-muted px-3 py-2">
            <p className="whitespace-pre-wrap">나: {bubble.instruction}</p>
            <p className="text-xs text-muted-foreground">
              → v{bubble.versionNo} 생성됨
              {bubble.diff === null ? null : (
                <>
                  {' · '}
                  <Link
                    className="text-blue-700 hover:underline"
                    href={documentDiffHref(projectId, docType, bubble.diff)}
                  >
                    변경 보기
                  </Link>
                </>
              )}
            </p>
          </li>
        ))}
      </ol>
      {reviseState === null ? null : (
        <div className="flex flex-col gap-1">
          <label htmlFor="ai-revise-input" className="sr-only">
            AI 수정 지시
          </label>
          <textarea
            id="ai-revise-input"
            ref={instructionRef}
            rows={4}
            maxLength={INSTRUCTION_MAX}
            value={instruction}
            placeholder="지시 입력…"
            readOnly={!reviseState.enabled}
            aria-describedby={reviseState.reason === null ? undefined : 'ai-revise-reason'}
            className={textareaClass}
            onChange={(event) => {
              onInstruction(event.target.value);
            }}
            onKeyDown={(event) => {
              // 11 5.4 Ctrl/Cmd+Enter 전송
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                send();
              }
            }}
          />
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span id="ai-revise-reason">{reviseState.reason ?? ''}</span>
            <span>{counterLine(instruction, INSTRUCTION_MAX)}</span>
          </div>
          <InputFilterHint text={instruction} projectId={projectId} />
          <div className="flex justify-end">
            <Button
              size="sm"
              aria-disabled={canSend ? undefined : 'true'}
              aria-busy={reviseBusy ? 'true' : undefined}
              className={cn(!canSend && 'cursor-not-allowed opacity-50')}
              onClick={send}
            >
              {reviseBusy && <Loader2 className="animate-spin" aria-hidden="true" />}
              보내기
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function VersionPanel({
  projectId,
  docType,
  currentVersionId,
  revertState,
  revertBusy,
  onRevert,
}: Readonly<SidePanelProps>) {
  const versions = useDocumentVersions(projectId, docType);
  const [selected, setSelected] = useState<string[]>([]);
  const items = versions.data?.pages.flatMap((page) => page.items) ?? [];
  const pair = selectedVersionsPair(selected);

  if (versions.isPending) return <PanelLoading />;
  if (versions.isError) return <PanelError />;
  if (items.length === 0) return <p className="text-muted-foreground">버전이 없습니다</p>;

  const toggle = (id: string) => {
    setSelected((prev) =>
      prev.includes(id) ? prev.filter((value) => value !== id) : [...prev, id].slice(-2),
    );
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        {pair === null ? (
          <Button
            size="xs"
            variant="outline"
            aria-disabled="true"
            aria-describedby="version-compare-reason"
            className="cursor-not-allowed opacity-50"
          >
            비교
          </Button>
        ) : (
          <Button size="xs" variant="outline" asChild>
            <Link href={documentDiffHref(projectId, docType, pair)}>비교</Link>
          </Button>
        )}
        {pair === null ? (
          <span id="version-compare-reason" className="text-xs text-muted-foreground">
            {SAME_VERSION_REASON}
          </span>
        ) : null}
      </div>
      <ul className="flex flex-col divide-y" aria-label="버전 목록">
        {items.map((item) => {
          const label = revertLabel(item, currentVersionId);
          return (
            <li
              key={item.id}
              data-testid="version-row"
              data-version-no={item.versionNo}
              className="flex flex-col gap-1 py-2"
            >
              <label className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <input
                  type="checkbox"
                  checked={selected.includes(item.id)}
                  onChange={() => {
                    toggle(item.id);
                  }}
                />
                <span className="font-medium">v{item.versionNo}</span>
                <span>{versionSourceLabel(item.source)}</span>
                <span className="text-xs text-muted-foreground">
                  {formatKstDateTime(item.createdAt)} · {item.charCount.toLocaleString('en-US')}자
                </span>
                {item.verdict === null ? null : <VerdictBadge verdict={item.verdict} />}
                {versionBadges(item, currentVersionId).map((badge) => (
                  <span key={badge} className="rounded bg-secondary px-1.5 py-0.5 text-xs">
                    {badge}
                  </span>
                ))}
              </label>
              {label === null || revertState === null ? null : (
                <div>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-disabled={revertState.enabled && !revertBusy ? undefined : 'true'}
                    title={revertState.reason ?? undefined}
                    className={cn(!revertState.enabled && 'cursor-not-allowed opacity-50')}
                    onClick={() => {
                      if (revertState.enabled && !revertBusy) onRevert(item.id);
                    }}
                  >
                    {label}
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {versions.hasNextPage ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => void versions.fetchNextPage()}
          aria-busy={versions.isFetchingNextPage ? 'true' : undefined}
        >
          더 보기
        </Button>
      ) : null}
    </div>
  );
}

function ApprovalPanel({ projectId, docType }: Readonly<SidePanelProps>) {
  const approvals = useDocumentApprovals(projectId, docType);
  const items = approvals.data?.pages.flatMap((page) => page.items) ?? [];

  if (approvals.isPending) return <PanelLoading />;
  if (approvals.isError) return <PanelError />;
  if (items.length === 0) return <p className="text-muted-foreground">승인 이력이 없습니다</p>;

  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col divide-y" aria-label="승인 이력">
        {items.map((item) => (
          <li key={item.id} data-testid="approval-row" className="flex flex-col gap-1 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">
                {formatKstDateTime(item.createdAt)}
              </span>
              <span className="font-medium">{APPROVAL_DECISION_LABELS[item.decision]}</span>
              <span>{item.versionNo === null ? '—' : `v${String(item.versionNo)}`}</span>
              {item.report === null ? null : <VerdictBadge verdict={item.report.verdict} />}
              {item.report === null ? null : (
                <Link
                  href={reportHref(projectId, item.report.id)}
                  target="_blank"
                  rel="noopener"
                  className="text-xs text-blue-700 hover:underline"
                >
                  보고서
                </Link>
              )}
            </div>
            <p className="whitespace-pre-wrap text-muted-foreground">{item.reason ?? '—'}</p>
          </li>
        ))}
      </ul>
      {approvals.hasNextPage ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => void approvals.fetchNextPage()}
          aria-busy={approvals.isFetchingNextPage ? 'true' : undefined}
        >
          더 보기
        </Button>
      ) : null}
    </div>
  );
}
