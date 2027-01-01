'use client';

// 공용 diff 뷰어(11 8.3, 05 FR-372). 계산은 Web Worker(`src/lib/diff.worker.ts`, D-155)에서 하고,
// 여기서는 보기 방식·접기·변경 이동·머리글·되돌리기 버튼만 맡는다.
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  changeBlocks,
  changeCount,
  computeDiff,
  type DiffBeat,
  type DiffInput,
  type DiffKind,
  type DiffLine,
  type DiffResult,
  type DiffViewMode,
  DIFF_VIEW_MODE_STORAGE_KEY,
  defaultDiffViewMode,
  foldUnchanged,
  formatBeatField,
  formatBeatsDiffStats,
  formatDiffStats,
  isUnchanged,
  type LineDiffSection,
  orderVersions,
  parseDiffViewMode,
  toSplitRows,
  BEAT_FIELD_LABELS,
  BEAT_FIELDS,
} from '@/lib/diff';
import type { DiffWorkerResponse } from '@/lib/diff.worker';
import { formatVersionHeader } from '@/lib/ui/version-labels';
import { cn } from '@/lib/utils';

// E2E 성능 측정(NFR-111, 14 7.x)이 읽는 performance mark·measure 이름
export const DIFF_MARK_START = 'nowrite:diff:start';
export const DIFF_MARK_END = 'nowrite:diff:end';
export const DIFF_MEASURE = 'nowrite:diff';

interface VersionMeta {
  id: string;
  versionNo: number;
  source: string;
  createdAt: string;
  charCount: number;
  revertedFromVersionNo?: number | null;
  // FR-370-7 배지("현재"·"승인본" 등)
  badges?: string[];
  isCurrent?: boolean;
}

export type DiffVersion<K extends DiffKind> = VersionMeta & {
  content: K extends 'document' ? string : K extends 'body' ? string[] : DiffBeat[];
};

export type VersionDiffProps =
  | {
      kind: 'document';
      left: DiffVersion<'document'>;
      right: DiffVersion<'document'>;
      onRevert?: (versionId: string) => void;
    }
  | {
      kind: 'body';
      left: DiffVersion<'body'>;
      right: DiffVersion<'body'>;
      onRevert?: (versionId: string) => void;
    }
  | { kind: 'beats'; left: DiffVersion<'beats'>; right: DiffVersion<'beats'> };

const toInput = (props: VersionDiffProps, ignoreWhitespace: boolean): DiffInput => {
  if (props.kind === 'beats') {
    const [left, right] = orderVersions(props.left, props.right);
    return { kind: 'beats', left: left.content, right: right.content };
  }
  if (props.kind === 'body') {
    const [left, right] = orderVersions(props.left, props.right);
    return { kind: 'body', left: left.content, right: right.content, ignoreWhitespace };
  }
  const [left, right] = orderVersions(props.left, props.right);
  return { kind: 'document', left: left.content, right: right.content, ignoreWhitespace };
};

// 입력이 바뀔 때마다 워커를 새로 띄우고 이전 워커는 끝낸다(늦게 끝난 계산 결과를 버림).
function useDiffResult(input: DiffInput): DiffResult | null {
  const [state, setState] = useState<{ input: DiffInput; result: DiffResult } | null>(null);

  useEffect(() => {
    let cancelled = false;
    let worker: Worker | null = null;
    performance.clearMarks(DIFF_MARK_START);
    performance.clearMarks(DIFF_MARK_END);
    performance.clearMeasures(DIFF_MEASURE);
    performance.mark(DIFF_MARK_START);
    const done = (result: DiffResult) => {
      if (!cancelled) setState({ input, result });
    };
    // 워커를 못 쓰는 환경이면 메인 스레드에서 계산한다.
    const fallback = () => {
      void Promise.resolve().then(() => {
        done(computeDiff(input));
      });
    };
    if (typeof Worker === 'undefined') {
      fallback();
    } else {
      worker = new Worker(new URL('../../lib/diff.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<DiffWorkerResponse>) => {
        done(event.data.result);
      };
      worker.onerror = fallback;
      worker.postMessage({ id: 1, input });
    }
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [input]);

  const result = state?.input === input ? state.result : null;

  useEffect(() => {
    if (result === null) return;
    performance.mark(DIFF_MARK_END);
    performance.measure(DIFF_MEASURE, DIFF_MARK_START, DIFF_MARK_END);
  }, [result]);

  return result;
}

const initialViewMode = (): DiffViewMode => {
  if (typeof window === 'undefined') return 'split';
  return (
    parseDiffViewMode(window.localStorage.getItem(DIFF_VIEW_MODE_STORAGE_KEY)) ??
    defaultDiffViewMode(window.innerWidth)
  );
};

const LINE_TONE: Record<DiffLine['type'], string> = {
  equal: '',
  added: 'bg-emerald-50 text-emerald-950',
  removed: 'bg-red-50 text-red-950 line-through decoration-red-400',
};

const INLINE_TONE: Record<DiffLine['type'], string> = {
  equal: '',
  added: 'bg-emerald-200 font-semibold',
  removed: 'bg-red-200 font-semibold',
};

// 색만으로 구분하지 않도록 줄 앞에 +/− 표시(05 FR-372 접근성)
const SIGN: Record<DiffLine['type'], string> = { equal: ' ', added: '+', removed: '−' };

function LineText({ line }: { line: DiffLine }) {
  if (line.inline === null) return <>{line.text}</>;
  return (
    <>
      {line.inline.map((part, k) =>
        part.changed ? (
          <mark key={k} className={cn('rounded-sm text-inherit', INLINE_TONE[line.type])}>
            {part.text}
          </mark>
        ) : (
          <span key={k}>{part.text}</span>
        ),
      )}
    </>
  );
}

function LineCell({
  line,
  side,
  change,
}: {
  line: DiffLine | null;
  side: 'left' | 'right';
  change: number | undefined;
}) {
  if (line === null) return <td colSpan={3} className="bg-muted/40" />;
  const no = side === 'left' ? line.leftNo : line.rightNo;
  return (
    <>
      <td className="w-12 pr-2 text-right align-top text-muted-foreground select-none">{no}</td>
      <td
        className={cn('w-4 align-top select-none', LINE_TONE[line.type])}
        data-change={change}
        aria-hidden="true"
      >
        {SIGN[line.type]}
      </td>
      <td className={cn('align-top break-all whitespace-pre-wrap', LINE_TONE[line.type])}>
        <LineText line={line} />
      </td>
    </>
  );
}

function FoldRow({
  count,
  colSpan,
  onExpand,
}: {
  count: number;
  colSpan: number;
  onExpand: () => void;
}) {
  return (
    <tr>
      <td colSpan={colSpan} className="bg-muted/60 py-1 text-center">
        <button type="button" className="text-sm text-blue-700 hover:underline" onClick={onExpand}>
          변경 없는 {count.toLocaleString('en-US')}줄 펼치기
        </button>
      </td>
    </tr>
  );
}

interface SectionViewProps {
  section: LineDiffSection;
  sectionKey: number;
  mode: DiffViewMode;
  expanded: ReadonlySet<string>;
  onExpand: (key: string) => void;
  changeIndexOf: ReadonlyMap<DiffLine, number>;
}

function SectionView({
  section,
  sectionKey,
  mode,
  expanded,
  onExpand,
  changeIndexOf,
}: SectionViewProps) {
  const starts = new Set(
    [...expanded].flatMap((key) => {
      const [s, start] = key.split(':');
      return Number(s) === sectionKey ? [Number(start)] : [];
    }),
  );
  const rows = foldUnchanged(section.lines, starts);
  const colSpan = mode === 'split' ? 6 : 4;
  const body: ReactNode[] = [];
  let chunk: DiffLine[] = [];
  const flush = () => {
    if (chunk.length === 0) return;
    if (mode === 'split') {
      for (const row of toSplitRows(chunk)) {
        const anchor = row.left ?? row.right;
        if (anchor === null) continue;
        body.push(
          <tr
            key={`${String(anchor.leftNo)}-${String(anchor.rightNo)}-${String(body.length)}`}
            className="font-mono text-sm"
          >
            <LineCell
              line={row.left}
              side="left"
              change={row.left === null ? undefined : changeIndexOf.get(row.left)}
            />
            <LineCell
              line={row.right}
              side="right"
              change={
                row.right === null || row.left !== null ? undefined : changeIndexOf.get(row.right)
              }
            />
          </tr>,
        );
      }
    } else {
      for (const line of chunk) {
        body.push(
          <tr
            key={`${String(line.leftNo)}-${String(line.rightNo)}-${String(body.length)}`}
            className="font-mono text-sm"
          >
            <td className="w-12 pr-2 text-right align-top text-muted-foreground select-none">
              {line.leftNo}
            </td>
            <LineCell line={line} side="right" change={changeIndexOf.get(line)} />
          </tr>,
        );
      }
    }
    chunk = [];
  };
  for (const row of rows) {
    if (row.type === 'line') {
      chunk.push(row.line);
      continue;
    }
    flush();
    const key = `${String(sectionKey)}:${String(row.start)}`;
    body.push(
      <FoldRow
        key={`fold-${key}`}
        count={row.lines.length}
        colSpan={colSpan}
        onExpand={() => {
          onExpand(key);
        }}
      />,
    );
  }
  flush();
  return (
    <section className="flex flex-col">
      {section.title === null ? null : (
        <h3 className="border-b bg-muted/30 px-3 py-1 text-sm font-semibold">{section.title}</h3>
      )}
      <table className="w-full table-fixed border-collapse">
        <colgroup>
          {mode === 'split' ? (
            <>
              <col className="w-12" />
              <col className="w-4" />
              <col />
              <col className="w-12" />
              <col className="w-4" />
              <col />
            </>
          ) : (
            <>
              <col className="w-12" />
              <col className="w-12" />
              <col className="w-4" />
              <col />
            </>
          )}
        </colgroup>
        <tbody>{body}</tbody>
      </table>
    </section>
  );
}

function BeatsView({ result }: { result: Extract<DiffResult, { kind: 'beats'; status: 'ok' }> }) {
  // 변경 이동 번호는 바뀐 비트에만 매긴다(changeCount와 같은 기준).
  const changeIndex = new Map<number, number>();
  for (const entry of result.beats) {
    if (entry.status !== 'unchanged') changeIndex.set(entry.index, changeIndex.size);
  }
  return (
    <div className="flex flex-col gap-3 p-3">
      {result.beats.map((entry) => {
        const k = changeIndex.get(entry.index);
        if (entry.status === 'unchanged') {
          return (
            <div
              key={entry.index}
              className="rounded-md border px-3 py-2 text-sm text-muted-foreground"
            >
              비트 {entry.index} · 변경 없음
            </div>
          );
        }
        if (entry.status === 'changed') {
          return (
            <div key={entry.index} data-change={k} className="rounded-md border px-3 py-2 text-sm">
              <p className="font-semibold">비트 {entry.index} · 변경</p>
              <ul className="mt-1 flex flex-col gap-1">
                {entry.changes.map((change) => (
                  <li key={change.field}>
                    <span className="font-medium">{BEAT_FIELD_LABELS[change.field]}</span>:{' '}
                    <del className="bg-red-50">− {change.before}</del> →{' '}
                    <ins className="bg-emerald-50 no-underline">+ {change.after}</ins>
                  </li>
                ))}
              </ul>
            </div>
          );
        }
        const added = entry.status === 'added';
        return (
          <div
            key={entry.index}
            data-change={k}
            className={cn(
              'rounded-md border px-3 py-2 text-sm',
              added ? 'bg-emerald-50' : 'bg-red-50 line-through',
            )}
          >
            <p className="font-semibold">
              {added ? '+' : '−'} 비트 {entry.index} · {added ? '추가' : '삭제'}
            </p>
            <ul className="mt-1 flex flex-col gap-1">
              {BEAT_FIELDS.map((field) => (
                <li key={field}>
                  {BEAT_FIELD_LABELS[field]}: {formatBeatField(entry.beat, field)}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function VersionHeader({ version, label }: { version: VersionMeta; label: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm" data-testid={`diff-header-${label}`}>
      <span className="font-medium">{formatVersionHeader(version)}</span>
      {(version.badges ?? []).map((badge) => (
        <span key={badge} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-700">
          {badge}
        </span>
      ))}
    </div>
  );
}

const isTypingTarget = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function VersionDiff(props: VersionDiffProps) {
  const [mode, setMode] = useState<DiffViewMode>(initialViewMode);
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [left, right] = orderVersions<VersionMeta>(props.left, props.right);
  const same = props.left.id === props.right.id;
  // props 객체는 렌더마다 바뀌므로 내용 참조로 입력을 고정한다.
  const input = useMemo(
    () => toInput(props, ignoreWhitespace),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 내용·종류가 같으면 다시 계산하지 않는다
    [
      props.kind,
      props.left.content,
      props.right.content,
      props.left.versionNo,
      props.right.versionNo,
      ignoreWhitespace,
    ],
  );
  const result = useDiffResult(input);
  const [ui, setUi] = useState<{
    result: DiffResult | null;
    expanded: Set<string>;
    current: number;
  }>({
    result: null,
    expanded: new Set(),
    current: -1,
  });
  // 결과가 바뀌면 펼침·현재 변경 위치를 처음 상태로 본다.
  const expanded = ui.result === result ? ui.expanded : new Set<string>();
  const current = ui.result === result ? ui.current : -1;
  const containerRef = useRef<HTMLDivElement>(null);

  const total = result === null ? 0 : changeCount(result);
  const changeIndexOf = useMemo(() => {
    const map = new Map<DiffLine, number>();
    if (result?.status !== 'ok' || result.kind === 'beats') return map;
    for (const { lines } of result.sections) {
      for (const [start] of changeBlocks(lines)) {
        const first = lines[start];
        if (first !== undefined) map.set(first, map.size);
      }
    }
    return map;
  }, [result]);

  const goTo = (index: number) => {
    if (total === 0) return;
    const next = ((index % total) + total) % total;
    setUi({ result, expanded, current: next });
    containerRef.current
      ?.querySelector(`[data-change="${String(next)}"]`)
      ?.scrollIntoView({ block: 'center' });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (isTypingTarget(event.target)) return;
    if (event.key === '[') goTo(current - 1);
    if (event.key === ']') goTo(current + 1);
  };

  const changeMode = (next: DiffViewMode) => {
    setMode(next);
    window.localStorage.setItem(DIFF_VIEW_MODE_STORAGE_KEY, next);
  };

  const onRevert = props.kind === 'beats' ? undefined : props.onRevert;
  const showRevert = onRevert !== undefined && !same && right.isCurrent !== true;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="flex flex-col gap-3 rounded-md border outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      data-testid="version-diff"
      aria-label="버전 비교"
    >
      <div className="grid grid-cols-2 gap-3 border-b px-3 py-2">
        <VersionHeader version={left} label="left" />
        <VersionHeader version={right} label="right" />
      </div>
      <div className="flex flex-wrap items-center gap-3 px-3 text-sm">
        <div role="group" aria-label="보기 방식" className="flex gap-1">
          <Button
            size="sm"
            variant={mode === 'split' ? 'default' : 'outline'}
            aria-pressed={mode === 'split'}
            onClick={() => {
              changeMode('split');
            }}
          >
            나란히
          </Button>
          <Button
            size="sm"
            variant={mode === 'unified' ? 'default' : 'outline'}
            aria-pressed={mode === 'unified'}
            onClick={() => {
              changeMode('unified');
            }}
          >
            한 줄
          </Button>
        </div>
        {props.kind === 'beats' ? null : (
          <label className="flex items-center gap-1">
            <input
              type="checkbox"
              checked={ignoreWhitespace}
              onChange={(event) => {
                setIgnoreWhitespace(event.target.checked);
              }}
            />
            공백 무시
          </label>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={total === 0}
          onClick={() => {
            goTo(current - 1);
          }}
          title="단축키 ["
        >
          이전 변경
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={total === 0}
          onClick={() => {
            goTo(current + 1);
          }}
          title="단축키 ]"
        >
          다음 변경
        </Button>
        {total === 0 ? null : (
          <span data-testid="diff-position">
            변경 {total.toLocaleString('en-US')}곳 중 {current < 0 ? 0 : current + 1}
          </span>
        )}
        {result?.status === 'ok' ? (
          <span data-testid="diff-stats" className="text-muted-foreground">
            {result.kind === 'beats'
              ? formatBeatsDiffStats(result.stats)
              : formatDiffStats(result.stats)}
          </span>
        ) : null}
        {showRevert ? (
          <Button
            size="sm"
            className="ml-auto"
            onClick={() => {
              onRevert(right.id);
            }}
          >
            이 버전으로 되돌리기
          </Button>
        ) : null}
      </div>
      <div className="pb-3">
        {same ? (
          <p className="px-3 text-sm text-muted-foreground">바뀐 내용이 없습니다</p>
        ) : result === null ? (
          <p role="status" className="px-3 text-sm text-muted-foreground">
            비교 중…
          </p>
        ) : result.status === 'too_large' ? (
          <div className="flex flex-col gap-2 px-3">
            <p role="alert" className="text-sm text-red-700">
              차이가 너무 커서 비교를 표시할 수 없습니다
            </p>
            <div className="grid grid-cols-2 gap-3">
              <pre className="overflow-auto text-sm whitespace-pre-wrap">{result.left}</pre>
              <pre className="overflow-auto text-sm whitespace-pre-wrap">{result.right}</pre>
            </div>
          </div>
        ) : isUnchanged(result) ? (
          <p className="px-3 text-sm text-muted-foreground">바뀐 내용이 없습니다</p>
        ) : result.kind === 'beats' ? (
          <BeatsView result={result} />
        ) : (
          result.sections.map((section, k) => (
            <SectionView
              key={k}
              section={section}
              sectionKey={k}
              mode={mode}
              expanded={expanded}
              onExpand={(key) => {
                setUi({ result, expanded: new Set([...expanded, key]), current });
              }}
              changeIndexOf={changeIndexOf}
            />
          ))
        )}
      </div>
    </div>
  );
}
