// 상태 배지(11 6장 `StatusBadge`·`VerdictBadge`). 아이콘 + 글자 + 배경색으로 색만으로 구분하지 않는다(03 FR-150).
// `Loader`는 회전하고, `prefers-reduced-motion`이면 멈춘다(11 6.1).
import { Loader } from 'lucide-react';

import { derivedVerdictLabel, documentStatusLabel, type StatusLabel } from '@/lib/ui/labels';
import { cn } from '@/lib/utils';

function LabelBadge({
  label,
  prefix,
  testId,
}: Readonly<{ label: StatusLabel; prefix?: string; testId: string }>) {
  const Icon = label.icon;
  return (
    <span
      data-testid={testId}
      className={cn(
        'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium',
        label.className,
        label.strike === true && 'line-through',
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn('size-3.5', Icon === Loader && 'animate-spin motion-reduce:animate-none')}
      />
      {prefix === undefined ? label.label : `${prefix} ${label.label}`}
    </span>
  );
}

export function StatusBadge({ status }: Readonly<{ status: string }>) {
  return <LabelBadge label={documentStatusLabel(status)} testId="status-badge" />;
}

export function VerdictBadge({ verdict }: Readonly<{ verdict: string }>) {
  return <LabelBadge label={derivedVerdictLabel(verdict)} prefix="저작권" testId="verdict-badge" />;
}
