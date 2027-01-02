'use client';

// 문서·회차 공용 "저작권 검토" 패널(06 FR-472, 11 5.4). 머리(파생 판정 배지·검사 완료 시각·보고서 전체 보기),
// 항목 6행(펼치면 finding 카드), 이전 검사 목록(C-01), 하단 짧은 고지(FR-491). 본문 강조는 에디터가 그리고
// 카드 클릭 ↔ 강조 클릭 연동은 `activeFindingId`·`onFindingClick`으로 부모와 주고받는다(11 8.2).
import { ChevronDown, ChevronRight, Loader2, Minus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';

import { VerdictBadge } from '@/components/document/status-badge';
import { useCopyrightReport, useCopyrightReportList } from '@/hooks/use-copyright-reports';
import { DISCLAIMER_SHORT } from '@/lib/copyright/disclaimer';
import {
  comparisonView,
  EDITING_HIGHLIGHT_NOTICE,
  externalPlagiarismLine,
  FINDING_VERDICT_LABELS,
  itemRows,
  NOT_APPLICABLE_LABEL,
  NOT_CHECKED_HINT,
  type PanelFinding,
  type PanelItemRow,
  reportHref,
  reportScopeLabel,
  reportVersionIdOf,
  ruleIdOf,
  UNLOCATED_LABEL,
} from '@/lib/ui/copyright-panel';
import { derivedVerdictLabel } from '@/lib/ui/labels';
import { formatKstDateTime } from '@/lib/ui/version-labels';
import { cn } from '@/lib/utils';

export interface CopyrightPanelProps {
  projectId: string;
  // 파생 판정(02 6.2): 배지는 서버 값을 그대로 쓴다.
  verdict: string;
  currentVersionId: string | null;
  // 현재 버전 대상 최신 보고서(D-02·E-02 `latestReport`)
  latestReportId: string | null;
  // C-01 같은 대상 필터(예 `targetType=document&docTypes=worldbuilding`)
  reportsFilter: string;
  // 패널에 보이는 보고서. null이면 최신 보고서.
  viewedReportId: string | null;
  onViewReport: (reportId: string | null) => void;
  // 편집 중(저장 안 한 변경)이면 강조를 지우고 안내한다(11 8.2).
  dirty: boolean;
  activeFindingId: string | null;
  onFindingClick: (finding: PanelFinding) => void;
}

export function CopyrightPanel(props: Readonly<CopyrightPanelProps>) {
  const { projectId, verdict, latestReportId, viewedReportId, currentVersionId, dirty } = props;
  const reportId = viewedReportId ?? latestReportId;
  const detail = useCopyrightReport(reportId);
  const data = detail.data;
  const versionId = data === undefined ? null : reportVersionIdOf(data);
  const scope =
    data === undefined
      ? null
      : reportScopeLabel(versionId, data.report.versionNo, currentVersionId);

  return (
    <div className="flex flex-col gap-3" data-testid="copyright-panel">
      <div className="flex flex-wrap items-center gap-2" data-testid="copyright-summary">
        <VerdictBadge verdict={verdict} />
        {data === undefined ? null : (
          <span className="text-xs text-muted-foreground">
            {formatKstDateTime(data.report.checkCompletedAt)} 검사
          </span>
        )}
        {reportId === null ? null : (
          <Link
            href={reportHref(projectId, reportId)}
            target="_blank"
            rel="noopener"
            className="text-xs text-blue-700 hover:underline"
          >
            보고서 전체 보기
          </Link>
        )}
      </div>

      {reportId === null && verdict === 'not_checked' ? (
        <p className="text-muted-foreground">{NOT_CHECKED_HINT}</p>
      ) : null}
      {scope === null ? null : (
        <p className="flex items-center gap-2 text-xs text-amber-800" data-testid="report-scope">
          {scope}
          {viewedReportId === null ? null : (
            <button
              type="button"
              className="text-blue-700 hover:underline"
              onClick={() => {
                props.onViewReport(null);
              }}
            >
              최신 보고서로
            </button>
          )}
        </p>
      )}
      {dirty && scope === null && data !== undefined ? (
        <p className="text-xs text-muted-foreground">{EDITING_HIGHLIGHT_NOTICE}</p>
      ) : null}

      {detail.isPending && reportId !== null ? (
        <p role="status" className="flex items-center gap-1 text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          불러오는 중
        </p>
      ) : null}
      {detail.isError ? (
        <p role="alert" className="text-destructive">
          보고서를 불러오지 못했습니다.
        </p>
      ) : null}
      {data === undefined ? null : (
        <>
          <ItemRows rows={itemRows(data)} {...props} />
          {externalPlagiarismLine(data.report.externalPlagiarism) === null ? null : (
            <p className="text-xs text-muted-foreground">
              {externalPlagiarismLine(data.report.externalPlagiarism)}
            </p>
          )}
        </>
      )}

      <PreviousReports {...props} shownReportId={reportId} />

      <p className="border-t pt-2 text-xs text-muted-foreground" data-testid="copyright-disclaimer">
        {DISCLAIMER_SHORT}
      </p>
    </div>
  );
}

function ItemRows({
  rows,
  activeFindingId,
  onFindingClick,
}: Readonly<CopyrightPanelProps & { rows: PanelItemRow[] }>) {
  const [open, setOpen] = useState<string[]>([]);
  // 본문 강조를 누르면 그 finding이 속한 행을 펼친다.
  const activeItem =
    activeFindingId === null
      ? null
      : (rows.find((row) => row.findings.some((f) => f.id === activeFindingId))?.itemCode ?? null);
  const isOpen = (code: string) => open.includes(code) || code === activeItem;

  return (
    <ul className="flex flex-col divide-y rounded-md border" aria-label="저작권 항목">
      {rows.map((row) => {
        const expanded = isOpen(row.itemCode);
        const canExpand = row.findings.length > 0;
        return (
          <li key={row.itemCode} data-testid="copyright-item" data-item={row.itemCode}>
            <button
              type="button"
              aria-expanded={canExpand ? expanded : undefined}
              disabled={!canExpand}
              className="flex w-full items-center gap-2 px-2 py-1.5 text-left disabled:cursor-default"
              onClick={() => {
                setOpen((prev) =>
                  expanded ? prev.filter((code) => code !== row.itemCode) : [...prev, row.itemCode],
                );
              }}
            >
              {canExpand ? (
                expanded ? (
                  <ChevronDown className="size-4" aria-hidden="true" />
                ) : (
                  <ChevronRight className="size-4" aria-hidden="true" />
                )
              ) : (
                <span className="size-4" />
              )}
              <span className="flex-1">{row.label}</span>
              {row.applicable && row.verdict !== null ? (
                <ItemVerdict verdict={row.verdict} />
              ) : (
                <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">
                  <Minus className="size-3.5" aria-hidden="true" />
                  {NOT_APPLICABLE_LABEL}
                </span>
              )}
              <span className="w-10 text-right text-xs text-muted-foreground">
                {row.findings.length}건
              </span>
            </button>
            {expanded && canExpand ? (
              <ol className="flex flex-col gap-2 px-2 pb-2">
                {row.findings.map((finding) => (
                  <FindingCard
                    key={finding.id}
                    finding={finding}
                    active={finding.id === activeFindingId}
                    onClick={onFindingClick}
                  />
                ))}
              </ol>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function ItemVerdict({ verdict }: Readonly<{ verdict: string }>) {
  const label = derivedVerdictLabel(verdict);
  const Icon = label.icon;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs',
        label.className,
      )}
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {label.label}
    </span>
  );
}

const CARD_TONE: Record<PanelFinding['verdict'], string> = {
  block: 'border-red-300 bg-red-50',
  warn: 'border-amber-300 bg-amber-50',
  pass: 'border-slate-200 bg-background',
};

function FindingCard({
  finding,
  active,
  onClick,
}: Readonly<{ finding: PanelFinding; active: boolean; onClick: (finding: PanelFinding) => void }>) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  const comparison = comparisonView(finding.comparison);
  const rule = ruleIdOf(finding.evidence);

  return (
    <li
      ref={ref}
      id={`copyright-finding-${finding.id}`}
      data-testid="finding-card"
      data-verdict={finding.verdict}
      className={cn(
        'flex flex-col gap-1 rounded-md border p-2 text-xs',
        CARD_TONE[finding.verdict],
        active && 'ring-2 ring-primary',
      )}
    >
      <button
        type="button"
        className="flex flex-col gap-1 text-left"
        aria-current={active ? 'true' : undefined}
        onClick={() => {
          onClick(finding);
        }}
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{FINDING_VERDICT_LABELS[finding.verdict]}</span>
          {rule === null ? null : <span className="text-muted-foreground">{rule}</span>}
          {finding.unlocated ? (
            <span className="text-muted-foreground">{UNLOCATED_LABEL}</span>
          ) : null}
        </span>
        {finding.excerpt === null ? null : (
          <span className="whitespace-pre-wrap">‘{finding.excerpt}’</span>
        )}
        <span className="whitespace-pre-wrap text-muted-foreground">{finding.evidence}</span>
      </button>
      {comparison === null ? null : comparison.href === null ? (
        <span>비교 대상: {comparison.text}</span>
      ) : (
        <span>
          비교 대상:{' '}
          <a
            href={comparison.href}
            className="text-blue-700 hover:underline"
            {...(comparison.external && { target: '_blank', rel: 'noopener noreferrer' })}
          >
            {comparison.text}
          </a>
        </span>
      )}
    </li>
  );
}

function PreviousReports({
  projectId,
  reportsFilter,
  currentVersionId,
  shownReportId,
  onViewReport,
  latestReportId,
}: Readonly<CopyrightPanelProps & { shownReportId: string | null }>) {
  const list = useCopyrightReportList(projectId, reportsFilter);
  const items = list.data ?? [];
  if (items.length === 0) return null;

  return (
    <section aria-label="이전 검사" className="flex flex-col gap-1">
      <h3 className="text-xs font-medium text-muted-foreground">이전 검사</h3>
      <ul className="flex flex-col divide-y" aria-label="이전 검사 목록">
        {items.map((item) => {
          const scope = reportScopeLabel(item.versionId, item.versionNo, currentVersionId);
          return (
            <li key={item.id} data-testid="previous-report">
              <button
                type="button"
                aria-current={item.id === shownReportId ? 'true' : undefined}
                className={cn(
                  'flex w-full flex-wrap items-center gap-2 py-1 text-left text-xs hover:bg-accent',
                  item.id === shownReportId && 'font-medium',
                )}
                onClick={() => {
                  onViewReport(item.id === latestReportId ? null : item.id);
                }}
              >
                <span>v{item.versionNo}</span>
                <VerdictBadge verdict={item.verdict} />
                <span className="text-muted-foreground">
                  {formatKstDateTime(item.checkCompletedAt)}
                </span>
                {scope === null ? null : <span className="text-amber-800">{scope}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
