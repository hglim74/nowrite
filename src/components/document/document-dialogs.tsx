'use client';

// 문서 에디터 모달(11 5.4·7.3·7.4): `ApproveDialog`(영향 확인 → 판정별 사유), `RequestChangesDialog`(03 FR-131),
// `GenerateDialog`(추가 지시, 버전이 있으면 03 FR-121 재생성 확인 문구). 열림 상태와 요청은 부모가 가지고, 성공 시
// 부모가 닫는다. 요청 오류는 모달 안 빨간 문구로 보인다(11 7.3-4).
import { Loader2 } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { type ReactNode, useState } from 'react';

import { InputFilterHint } from '@/components/copyright/input-filter-hint';
import { Button } from '@/components/ui/button';
import { DISCLAIMER_SHORT } from '@/lib/copyright/disclaimer';
import type { WarnSummary } from '@/lib/ui/copyright-panel';
import {
  type ApprovalImpact,
  approvalImpactMessage,
  approveDialogTitle,
  type ApproveMode,
  canConfirmApproval,
  counterLine,
  INSTRUCTION_MAX,
  MIN_WARN_REASON,
  needsImpactConfirm,
  REASON_MAX,
  reasonLength,
  REGENERATE_CONFIRM_MESSAGE,
  REQUEST_CHANGES_PLACEHOLDER,
  WARN_REASON_PLACEHOLDER,
  WARN_REASON_SHORT_MESSAGE,
} from '@/lib/ui/document-panels';

export const textareaClass =
  'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive';

function DialogFrame({
  open,
  title,
  onClose,
  children,
}: Readonly<{ open: boolean; title: string; onClose: () => void; children: ReactNode }>) {
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed top-1/2 left-1/2 z-50 flex w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg"
        >
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ErrorLine({ message }: Readonly<{ message: string | null }>) {
  return message === null ? null : (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

function SubmitButton({
  label,
  busy,
  enabled,
  onClick,
  variant,
}: Readonly<{
  label: string;
  busy: boolean;
  enabled: boolean;
  onClick: () => void;
  variant?: 'default' | 'destructive';
}>) {
  return (
    <Button
      variant={variant ?? 'default'}
      aria-disabled={enabled && !busy ? undefined : 'true'}
      aria-busy={busy ? 'true' : undefined}
      className={enabled ? undefined : 'cursor-not-allowed opacity-50'}
      onClick={() => {
        if (enabled && !busy) onClick();
      }}
    >
      {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
      {label}
    </Button>
  );
}

// 11 7.3 승인 모달. 열 때마다 새로 마운트되어 단계·사유를 처음부터 시작한다.
export function ApproveDialog({
  open,
  docName,
  mode,
  impact,
  busy,
  error,
  warnings = [],
  reportLink = null,
  onConfirm,
  onClose,
}: Readonly<{
  open: boolean;
  docName: string;
  mode: ApproveMode;
  // 11 7.3 `warn`: 항목 라벨별 경고 수와 첫 3건 요약(C-02), 보고서 전체 보기 링크
  warnings?: readonly WarnSummary[];
  reportLink?: string | null;
  impact: ApprovalImpact;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}>) {
  const [step, setStep] = useState<'impact' | 'reason'>(
    needsImpactConfirm(impact) ? 'impact' : 'reason',
  );
  const [reason, setReason] = useState('');
  const canConfirm = canConfirmApproval(mode, reason);
  const short = mode === 'warn' && reasonLength(reason) < MIN_WARN_REASON;

  if (step === 'impact') {
    return (
      <DialogFrame open={open} title={`${docName} 승인`} onClose={onClose}>
        <p className="text-sm text-muted-foreground">{approvalImpactMessage(impact)}</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            취소
          </Button>
          <Button
            onClick={() => {
              setStep('reason');
            }}
          >
            계속
          </Button>
        </div>
      </DialogFrame>
    );
  }

  return (
    <DialogFrame open={open} title={approveDialogTitle(mode, docName)} onClose={onClose}>
      {mode === 'warn' && warnings.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm" aria-label="경고 항목">
          {warnings.map((warning) => (
            <li key={warning.label} className="flex flex-col gap-0.5">
              <span className="font-medium">
                {warning.label} {warning.count}건
              </span>
              {warning.lines.map((line) => (
                <span key={line} className="truncate text-xs text-muted-foreground" title={line}>
                  {line}
                </span>
              ))}
            </li>
          ))}
        </ul>
      ) : null}
      {mode === 'warn' && reportLink !== null ? (
        <a
          href={reportLink}
          target="_blank"
          rel="noopener"
          className="text-xs text-blue-700 hover:underline"
        >
          보고서 전체 보기
        </a>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        <span className="sr-only">{mode === 'warn' ? '경고 승인 사유' : '승인 메모'}</span>
        <textarea
          rows={4}
          maxLength={REASON_MAX}
          value={reason}
          placeholder={mode === 'warn' ? WARN_REASON_PLACEHOLDER : '승인 메모(선택)'}
          aria-invalid={short && reason !== '' ? 'true' : undefined}
          aria-describedby="approve-reason-hint"
          className={textareaClass}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </label>
      <div id="approve-reason-hint" className="flex justify-between text-xs text-muted-foreground">
        <span className={short ? 'text-destructive' : undefined}>
          {short ? WARN_REASON_SHORT_MESSAGE : ''}
        </span>
        <span>{counterLine(reason, REASON_MAX)}</span>
      </div>
      {mode === 'warn' ? <p className="text-xs text-muted-foreground">{DISCLAIMER_SHORT}</p> : null}
      <ErrorLine message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          취소
        </Button>
        <SubmitButton
          label="승인"
          busy={busy}
          enabled={canConfirm}
          onClick={() => {
            onConfirm(reason);
          }}
        />
      </div>
    </DialogFrame>
  );
}

// 03 FR-131 수정 요청(사유 선택, 0~2,000자)
export function RequestChangesDialog({
  open,
  busy,
  error,
  onConfirm,
  onClose,
}: Readonly<{
  open: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}>) {
  const [reason, setReason] = useState('');
  return (
    <DialogFrame open={open} title="수정 요청" onClose={onClose}>
      <label className="flex flex-col gap-1 text-sm">
        <span>사유(선택)</span>
        <textarea
          rows={4}
          maxLength={REASON_MAX}
          value={reason}
          placeholder={REQUEST_CHANGES_PLACEHOLDER}
          className={textareaClass}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      </label>
      <p className="text-right text-xs text-muted-foreground">{counterLine(reason, REASON_MAX)}</p>
      <ErrorLine message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          취소
        </Button>
        <SubmitButton
          label="수정 요청"
          busy={busy}
          enabled
          onClick={() => {
            onConfirm(reason);
          }}
        />
      </div>
    </DialogFrame>
  );
}

// 11 5.4 `GenerateDialog`: 추가 지시(선택, trim 뒤 0~4,000자). 버전이 있으면 03 FR-121 재생성 확인 문구를 함께 보인다.
export function GenerateDialog({
  open,
  projectId,
  hasVersion,
  busy,
  error,
  onConfirm,
  onClose,
}: Readonly<{
  open: boolean;
  projectId: string;
  hasVersion: boolean;
  busy: boolean;
  error: string | null;
  onConfirm: (instruction: string) => void;
  onClose: () => void;
}>) {
  const [instruction, setInstruction] = useState('');
  return (
    <DialogFrame open={open} title={hasVersion ? 'AI로 다시 생성' : 'AI 생성'} onClose={onClose}>
      {hasVersion ? (
        <p className="text-sm text-muted-foreground">{REGENERATE_CONFIRM_MESSAGE}</p>
      ) : null}
      <label className="flex flex-col gap-1 text-sm">
        <span>추가 지시(선택)</span>
        <textarea
          rows={3}
          maxLength={INSTRUCTION_MAX}
          value={instruction}
          className={textareaClass}
          onChange={(event) => {
            setInstruction(event.target.value);
          }}
        />
      </label>
      <p className="text-right text-xs text-muted-foreground">
        {counterLine(instruction, INSTRUCTION_MAX)}
      </p>
      <InputFilterHint text={instruction} projectId={projectId} />
      <ErrorLine message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onClose}>
          취소
        </Button>
        <SubmitButton
          label="생성"
          busy={busy}
          enabled
          onClick={() => {
            onConfirm(instruction);
          }}
        />
      </div>
    </DialogFrame>
  );
}
