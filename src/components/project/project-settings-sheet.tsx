'use client';

// 프로젝트 설정 시트(11 5.3.1, 03 FR-106·107, 12-nfr 9.2 ②③). `?panel=settings`로 열고 닫으면 파라미터를 지운다.
// 섹션 1~4는 [설정 저장] 하나로 바뀐 필드만 P-04에 보낸다. 저작권 기준값(C-04·C-05)은 T-305가 API를 만든 뒤
// 검토 기록 작업(T-601)과 함께 붙이고, 입력 필터 인라인 경고는 T-302가 붙인다(D-732).
import { AlertDialog, Dialog } from 'radix-ui';
import { Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useState } from 'react';

import { InputFilterHint } from '@/components/copyright/input-filter-hint';
import { ChipInput } from '@/components/project/wizard/chip-input';
import { formatIntegerField, parseIntegerField } from '@/components/project/wizard/wizard-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { type ProjectData, useProjectQuery, useUpdateProject } from '@/hooks/use-project';
import { ApiError, NetworkError } from '@/lib/api-client';
import {
  PRIVACY_TRANSFER_ROWS,
  PRIVACY_VOYAGE_ROW,
  privacyNoticeVersion,
} from '@/lib/privacy/notice';
import { GENRE_TEMPLATE_CODES, GENRE_TEMPLATE_LABELS } from '@/lib/ui/project-labels';
import { allowedCharRange } from '@/server/domain/project/schemas';

import {
  changesInputSettings,
  hasChanges,
  needsBriefStaleConfirm,
  serverFieldErrors,
  settingsPatchOf,
  type SettingsValues,
  settingsValuesOf,
  totalEpisodesEditable,
} from './settings-state';

const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';
const CONFLICT_MESSAGE = '다른 곳에서 설정이 바뀌었습니다. 최신 값을 불러온 뒤 다시 저장하세요';
const BRIEF_STALE_CONFIRM = '① 작품 기획서가 재검토 필요 상태가 되고 집필 게이트가 닫힙니다.';
const numberFormat = new Intl.NumberFormat('ko-KR');
const textareaClass =
  'w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive read-only:bg-muted/40';

export const SETTINGS_PANEL = 'settings';

export function ProjectSettingsSheet({
  projectId,
  showVoyageRow,
}: Readonly<{ projectId: string; showVoyageRow: boolean }>) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const open = searchParams.get('panel') === SETTINGS_PANEL;
  const { data: project } = useProjectQuery(projectId);
  // 저장 성공 뒤 설정 리비전이 바뀌어 폼이 다시 만들어져도 안내 문구가 남도록 시트가 가진다.
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const mutation = useUpdateProject(projectId);

  const close = () => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('panel');
    setSavedNotice(null);
    mutation.reset();
    const query = next.toString();
    router.replace(query === '' ? pathname : `${pathname}?${query}`, { scroll: false });
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/30" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 right-0 z-50 flex w-full flex-col overflow-y-auto border-l bg-background shadow-lg md:w-[480px]"
        >
          <div className="flex items-center justify-between border-b px-5 py-3">
            <Dialog.Title className="text-lg font-semibold">프로젝트 설정</Dialog.Title>
            <Dialog.Close asChild>
              <Button variant="ghost" size="icon" aria-label="닫기">
                <X aria-hidden="true" />
              </Button>
            </Dialog.Close>
          </div>
          {project === undefined ? (
            <div aria-busy="true" aria-label="불러오는 중" className="flex flex-col gap-4 p-5">
              {Array.from({ length: 4 }, (_, k) => (
                <div
                  key={k}
                  className="h-20 animate-pulse rounded bg-muted motion-reduce:animate-none"
                />
              ))}
            </div>
          ) : (
            // 설정 리비전이 바뀌면(저장·최신 값 불러오기) 입력값을 서버 값으로 다시 맞춘다.
            <SettingsForm
              key={`${String(project.settingsRev)}-${project.updatedAt}`}
              project={project}
              showVoyageRow={showVoyageRow}
              mutation={mutation}
              savedNotice={savedNotice}
              onSavedNotice={setSavedNotice}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Section({
  title,
  children,
  notice,
}: Readonly<{ title: string; children: ReactNode; notice?: ReactNode }>) {
  return (
    <section aria-label={title} className="flex flex-col gap-3 border-b px-5 py-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {notice}
      {children}
    </section>
  );
}

function Field({
  id,
  label,
  error,
  children,
}: Readonly<{ id: string; label: string; error?: string | undefined; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error !== undefined && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function NumberInput({
  id,
  value,
  onChange,
  readOnly,
  disabled,
  invalid,
  ariaLabel,
  className,
}: Readonly<{
  id: string;
  value: string;
  onChange: (next: string) => void;
  readOnly: boolean;
  disabled?: boolean;
  invalid: boolean;
  ariaLabel?: string;
  className?: string;
}>) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      value={value}
      readOnly={readOnly}
      disabled={disabled}
      aria-invalid={invalid}
      aria-label={ariaLabel}
      className={className ?? 'w-28 text-right'}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onBlur={() => {
        onChange(formatIntegerField(value));
      }}
    />
  );
}

function SettingsForm({
  project,
  showVoyageRow,
  mutation,
  savedNotice,
  onSavedNotice: setSavedNotice,
}: Readonly<{
  project: ProjectData;
  showVoyageRow: boolean;
  mutation: ReturnType<typeof useUpdateProject>;
  savedNotice: string | null;
  onSavedNotice: (notice: string | null) => void;
}>) {
  const [values, setValues] = useState<SettingsValues>(() => settingsValuesOf(project));
  const [confirmOpen, setConfirmOpen] = useState(false);
  const { refetch, isRefetching } = useProjectQuery(project.id);
  const readOnly = project.archivedAt !== null;
  const patch = settingsPatchOf(project, values);
  const dirty = hasChanges(patch);
  const totalEditable = totalEpisodesEditable(project);

  const error = mutation.error;
  const apiError = error instanceof ApiError ? error : null;
  const conflict = apiError?.code === 'VERSION_CONFLICT';
  const fieldErrors = apiError?.status === 400 ? serverFieldErrors(apiError.details) : {};
  if (apiError?.code === 'TOTAL_EPISODES_CHANGE_NOT_ALLOWED') {
    fieldErrors.totalEpisodes = apiError.message;
  }
  const generalError =
    error === null || conflict || Object.keys(fieldErrors).length > 0
      ? null
      : error instanceof ApiError || error instanceof NetworkError
        ? error.message
        : UNEXPECTED_MESSAGE;

  const update = (next: Partial<SettingsValues>) => {
    setSavedNotice(null);
    mutation.reset();
    setValues((prev) => ({ ...prev, ...next }));
  };

  const save = () => {
    setConfirmOpen(false);
    mutation.mutate(patch, {
      onSuccess: (data) => {
        // 11 5.3.1: 응답 `staleDocuments`가 있으면 재검토 안내(토스트 컴포넌트 전이라 시트 안 문구, D-732)
        setSavedNotice(
          data.staleDocuments.includes('project_brief')
            ? '① 작품 기획서가 재검토 필요 상태가 되었습니다'
            : '설정을 저장했습니다',
        );
      },
    });
  };

  const requestSave = () => {
    if (needsBriefStaleConfirm(project, patch)) setConfirmOpen(true);
    else save();
  };

  const min = parseIntegerField(values.charsMin);
  const max = parseIntegerField(values.charsMax);
  const tolerance = parseIntegerField(values.lengthTolerance);
  const rangeValid =
    Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(tolerance) && min <= max;
  const range = rangeValid ? allowedCharRange(min, max, tolerance) : null;
  const charsError =
    fieldErrors['charsPerEpisode.min'] ??
    fieldErrors['charsPerEpisode.max'] ??
    fieldErrors.charsPerEpisode;

  return (
    <div className="flex flex-col">
      {readOnly && (
        <p role="status" className="bg-slate-50 px-5 py-2 text-sm text-slate-800">
          보관된 프로젝트 — 읽기 전용
        </p>
      )}
      <Section title="기본">
        <Field id="settings-title" label="제목" error={fieldErrors.title}>
          <Input
            id="settings-title"
            value={values.title}
            readOnly={readOnly}
            aria-invalid={fieldErrors.title !== undefined}
            onChange={(event) => {
              update({ title: event.target.value });
            }}
          />
        </Field>
      </Section>
      <Section
        title="① 입력 설정"
        notice={
          changesInputSettings(patch) && (
            <p data-testid="settings-rev-notice" className="text-sm text-blue-800">
              저장하면 설정 리비전이 올라갑니다.
            </p>
          )
        }
      >
        <Field id="settings-genre" label="장르 템플릿" error={fieldErrors.genreTemplate}>
          <select
            id="settings-genre"
            value={values.genreTemplate}
            disabled={readOnly}
            onChange={(event) => {
              update({ genreTemplate: event.target.value });
            }}
            className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
          >
            {GENRE_TEMPLATE_CODES.map((code) => (
              <option key={code} value={code}>
                {GENRE_TEMPLATE_LABELS[code]}
              </option>
            ))}
          </select>
        </Field>
        <Field id="settings-keywords" label="키워드 (1~10개)" error={fieldErrors.keywords}>
          {readOnly ? (
            <p id="settings-keywords" className="text-sm">
              {values.keywords.join(', ')}
            </p>
          ) : (
            <ChipInput
              id="settings-keywords"
              chips={values.keywords}
              onChange={(keywords) => {
                update({ keywords });
              }}
              invalid={fieldErrors.keywords !== undefined}
            />
          )}
          {!readOnly && (
            <InputFilterHint
              text={values.keywords.join(', ')}
              projectId={project.id}
              debounce={false}
            />
          )}
        </Field>
        <Field
          id="settings-forbidden"
          label="금지 요소 (0~30개)"
          error={fieldErrors.forbiddenElements}
        >
          {readOnly ? (
            <p id="settings-forbidden" className="text-sm">
              {values.forbiddenElements.join(', ') || '없음'}
            </p>
          ) : (
            <ChipInput
              id="settings-forbidden"
              chips={values.forbiddenElements}
              onChange={(forbiddenElements) => {
                update({ forbiddenElements });
              }}
              invalid={fieldErrors.forbiddenElements !== undefined}
            />
          )}
          {!readOnly && (
            <InputFilterHint
              text={values.forbiddenElements.join(', ')}
              projectId={project.id}
              debounce={false}
            />
          )}
        </Field>
        <Field id="settings-memo" label="기획 메모" error={fieldErrors.ideaMemo}>
          <textarea
            id="settings-memo"
            rows={5}
            value={values.ideaMemo}
            readOnly={readOnly}
            aria-invalid={fieldErrors.ideaMemo !== undefined}
            onChange={(event) => {
              update({ ideaMemo: event.target.value });
            }}
            className={textareaClass}
          />
          {!readOnly && <InputFilterHint text={values.ideaMemo} projectId={project.id} />}
        </Field>
      </Section>
      <Section
        title="분량"
        notice={<p className="text-xs text-muted-foreground">다음 본문 생성부터 적용됩니다</p>}
      >
        <Field id="settings-chars-min" label="1회 분량" error={charsError}>
          <div className="flex items-center gap-2">
            <NumberInput
              id="settings-chars-min"
              value={values.charsMin}
              readOnly={readOnly}
              invalid={charsError !== undefined}
              onChange={(charsMin) => {
                update({ charsMin });
              }}
            />
            <span aria-hidden="true">~</span>
            <NumberInput
              id="settings-chars-max"
              ariaLabel="1회 최대 분량"
              value={values.charsMax}
              readOnly={readOnly}
              invalid={charsError !== undefined}
              onChange={(charsMax) => {
                update({ charsMax });
              }}
            />
            <span className="text-sm">자</span>
          </div>
        </Field>
        <Field
          id="settings-tolerance"
          label="허용 오차 (0~30%)"
          error={fieldErrors.lengthTolerance}
        >
          <div className="flex items-center gap-2">
            <NumberInput
              id="settings-tolerance"
              value={values.lengthTolerance}
              readOnly={readOnly}
              invalid={fieldErrors.lengthTolerance !== undefined}
              onChange={(lengthTolerance) => {
                update({ lengthTolerance });
              }}
              className="w-20 text-right"
            />
            <span className="text-sm">%</span>
          </div>
        </Field>
        {range !== null && (
          <p data-testid="settings-allowed-range" className="text-sm">
            허용 범위 {numberFormat.format(range.min)}~{numberFormat.format(range.max)}자
          </p>
        )}
      </Section>
      <Section title="총 회차">
        <Field id="settings-total" label="총 회차 (1~500화)" error={fieldErrors.totalEpisodes}>
          <div className="flex items-center gap-2">
            <NumberInput
              id="settings-total"
              value={values.totalEpisodes}
              readOnly={readOnly}
              disabled={!totalEditable}
              invalid={fieldErrors.totalEpisodes !== undefined}
              onChange={(totalEpisodes) => {
                update({ totalEpisodes });
              }}
            />
            <span className="text-sm">화</span>
          </div>
        </Field>
        {!totalEditable && (
          <p className="text-sm text-muted-foreground">
            ④ 전체 구성이 작성된 뒤에는 총 회차 조정 기능으로 변경하세요.{' '}
            {!readOnly && (
              <Link
                href={`/projects/${project.id}/plan-revisions`}
                className="text-blue-700 hover:underline"
              >
                총 회차 조정
              </Link>
            )}
          </p>
        )}
      </Section>
      {!readOnly && (
        <div className="flex flex-col gap-2 border-b px-5 py-4">
          {conflict && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
            >
              <span>{CONFLICT_MESSAGE}</span>
              <Button
                size="xs"
                variant="outline"
                disabled={isRefetching}
                onClick={() => {
                  mutation.reset();
                  void refetch();
                }}
              >
                최신 값 불러오기
              </Button>
            </div>
          )}
          {generalError !== null && (
            <p role="alert" className="text-sm text-destructive">
              {generalError}
            </p>
          )}
          {savedNotice !== null && (
            <p role="status" className="text-sm text-blue-800">
              {savedNotice}
            </p>
          )}
          <Button
            className="self-end"
            disabled={!dirty || mutation.isPending}
            aria-busy={mutation.isPending}
            onClick={requestSave}
          >
            {mutation.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            설정 저장
          </Button>
        </div>
      )}
      <Section title="데이터 처리">
        <PrivacyTransferTable showVoyageRow={showVoyageRow} />
      </Section>
      <AlertDialog.Root open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[60] bg-black/40" />
          <AlertDialog.Content className="fixed top-1/2 left-1/2 z-[70] flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-lg border bg-background p-6 shadow-lg">
            <AlertDialog.Title className="text-lg font-semibold">설정 저장</AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">
              {BRIEF_STALE_CONFIRM}
            </AlertDialog.Description>
            <div className="flex justify-end gap-2">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">취소</Button>
              </AlertDialog.Cancel>
              <Button onClick={save}>저장</Button>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </div>
  );
}

// 12-nfr 9.1 표 전문(`PrivacyNotice variant="full"` 자리). 보관 프로젝트에서도 보인다.
function PrivacyTransferTable({ showVoyageRow }: Readonly<{ showVoyageRow: boolean }>) {
  const rows = showVoyageRow
    ? [...PRIVACY_TRANSFER_ROWS, PRIVACY_VOYAGE_ROW]
    : PRIVACY_TRANSFER_ROWS;
  return (
    <div
      data-testid="privacy-full"
      data-notice-version={privacyNoticeVersion}
      className="flex flex-col gap-2"
    >
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b">
            <th scope="col" className="py-1 pr-2">
              수신자
            </th>
            <th scope="col" className="py-1 pr-2">
              보내는 데이터
            </th>
            <th scope="col" className="py-1 pr-2">
              작업
            </th>
            <th scope="col" className="py-1">
              보내지 않는 데이터
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.recipient} className="border-b align-top">
              <th scope="row" className="py-1 pr-2 font-medium">
                {row.recipient}
              </th>
              <td className="py-1 pr-2">{row.sends}</td>
              <td className="py-1 pr-2">{row.jobs}</td>
              <td className="py-1">{row.notSent}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">고지 버전 {privacyNoticeVersion}</p>
    </div>
  );
}
