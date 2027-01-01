'use client';

// 프로젝트 보관·보관 해제 버튼과 확인 모달(03 FR-108, 11 5.1). 실패 문구는 모달 안에 빨간 글씨로 둔다(11 4.3).
import { AlertDialog } from 'radix-ui';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { useArchiveProject } from '@/hooks/use-projects';
import { ApiError, NetworkError } from '@/lib/api-client';

const ARCHIVE_CONFIRM = '보관하면 읽기 전용이 됩니다. 저작권 검토 기록은 보존됩니다.';
const UNARCHIVE_CONFIRM =
  '보관을 해제하면 다시 편집할 수 있습니다. 문서 상태는 보관 전과 같습니다.';
const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';

const errorMessage = (error: unknown): string =>
  error instanceof ApiError || error instanceof NetworkError ? error.message : UNEXPECTED_MESSAGE;

export function ArchiveProjectButton({
  projectId,
  title,
  archived,
  disabledReason,
}: Readonly<{ projectId: string; title: string; archived: boolean; disabledReason?: string }>) {
  const [open, setOpen] = useState(false);
  const mutation = useArchiveProject();
  const action = archived ? '보관 해제' : '보관';

  const handleOpenChange = (next: boolean) => {
    if (mutation.isPending) return;
    if (next) mutation.reset();
    setOpen(next);
  };

  const handleConfirm = () => {
    mutation.mutate(
      { projectId, archive: !archived },
      {
        onSuccess: () => {
          setOpen(false);
        },
      },
    );
  };

  // 활성 작업이 있으면 보관 버튼을 비활성으로 두고 이유를 옆에 보인다(11 2.3 "⋯" 메뉴).
  if (disabledReason !== undefined) {
    return (
      <span className="flex items-center gap-2">
        <Button variant="ghost" size="xs" disabled aria-label={`${title} ${action}`}>
          {action}
        </Button>
        <span className="text-xs text-muted-foreground">{disabledReason}</span>
      </span>
    );
  }

  return (
    <AlertDialog.Root open={open} onOpenChange={handleOpenChange}>
      <AlertDialog.Trigger asChild>
        <Button variant="ghost" size="xs" aria-label={`${title} ${action}`}>
          {action}
        </Button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-black/40" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg">
          <AlertDialog.Title className="text-lg font-semibold">
            {`프로젝트 ${action}`}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            {archived ? UNARCHIVE_CONFIRM : ARCHIVE_CONFIRM}
          </AlertDialog.Description>
          {mutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(mutation.error)}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="outline" disabled={mutation.isPending}>
                취소
              </Button>
            </AlertDialog.Cancel>
            {/* Action은 누르면 바로 닫히므로 일반 버튼으로 응답을 기다린다. */}
            <Button onClick={handleConfirm} disabled={mutation.isPending}>
              {mutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {action}
            </Button>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
