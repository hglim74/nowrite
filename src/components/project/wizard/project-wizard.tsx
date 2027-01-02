'use client';

// 생성 마법사(11 5.2, 03 FR-101). 단계는 `?step=n`, 입력값은 `sessionStorage['nowrite:wizard']`에 둔다.
// 입력 필터 미리보기(P-07)는 인라인 경고로, 발견이 있으면 제출 전 확인 모달로 알린다(06 FR-412).
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { ConfirmDialog } from '@/components/common/confirm-dialog';
import { PrivacyNotice } from '@/components/common/privacy-notice';
import { InputFilterHint } from '@/components/copyright/input-filter-hint';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { countInputFilterFindings } from '@/hooks/use-input-filter-preview';
import { ApiError, apiFetch, NetworkError } from '@/lib/api-client';
import {
  INPUT_FILTER_CONFIRM_ACTION,
  INPUT_FILTER_CONFIRM_CANCEL,
  INPUT_FILTER_CONFIRM_TITLE,
  inputFilterConfirmMessage,
} from '@/lib/ui/input-filter';
import { genreTemplateLabel } from '@/lib/ui/project-labels';
import {
  allowedCharRange,
  codePointLength,
  IDEA_MEMO_MAX,
  KEYWORDS_MAX,
  normalizeText,
} from '@/server/domain/project/schemas';

import { ChipInput } from './chip-input';
import {
  addChips,
  type FieldErrors,
  formatIntegerField,
  initialWizardValues,
  isStepValid,
  LAST_STEP,
  parseIntegerField,
  parseStepParam,
  parseStoredWizard,
  reachableStep,
  serializeWizard,
  stepOfField,
  toCreateProjectBody,
  validateStep,
  WIZARD_STEP_TITLES,
  WIZARD_STEPS,
  WIZARD_STORAGE_KEY,
  type WizardStep,
  type WizardValues,
  wizardFilterTexts,
} from './wizard-state';

// 서버 컴포넌트가 `listGenrePublicMeta()`로 넘기는 장르 카드 메타(D-92)
export interface GenreCardMeta {
  id: string;
  label: string;
  description: string;
  cardConventions: readonly string[];
  recommendedKeywords: readonly string[];
}

const UNEXPECTED_MESSAGE = '요청을 처리하지 못했습니다. 다시 시도하세요.';
const numberFormat = new Intl.NumberFormat('ko-KR');

const subscribeNothing = () => () => undefined;

// sessionStorage는 브라우저에만 있으므로 하이드레이션이 끝난 뒤 저장값으로 폼을 연다.
export function ProjectWizard({ genres }: Readonly<{ genres: readonly GenreCardMeta[] }>) {
  const hydrated = useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
  if (!hydrated) return <WizardSkeleton />;
  const stored = parseStoredWizard(window.sessionStorage.getItem(WIZARD_STORAGE_KEY));
  return <WizardForm genres={genres} initialValues={stored ?? initialWizardValues()} />;
}

export function WizardSkeleton() {
  return (
    <ul aria-busy="true" aria-label="불러오는 중" className="grid gap-4 sm:grid-cols-2">
      {Array.from({ length: 4 }, (_, k) => (
        <li key={k} className="h-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
      ))}
    </ul>
  );
}

interface CreatedProject {
  project: { id: string };
}

interface ServerFieldError {
  field: string;
  message: string;
}

const readFieldErrors = (error: ApiError): ServerFieldError[] => {
  const fields = error.details?.fields;
  if (!Array.isArray(fields)) return [];
  return fields.filter(
    (item): item is ServerFieldError =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { field?: unknown }).field === 'string' &&
      typeof (item as { message?: unknown }).message === 'string',
  );
};

// 서버 경로 `keywords[0]`는 화면 필드 `keywords`에 붙인다.
const fieldKeyOf = (path: string): string => path.replace(/\.?\[\d+\]/g, '');

function WizardForm({
  genres,
  initialValues,
}: Readonly<{ genres: readonly GenreCardMeta[]; initialValues: WizardValues }>) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const [values, setValues] = useState(initialValues);
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // 전송 확인 모달에 보일 입력 필터 발견 수. null이면 닫힘(06 FR-412).
  const [confirmCount, setConfirmCount] = useState<number | null>(null);
  // 빠른 두 번 클릭은 state 반영 전에 들어오므로 ref로 막는다(AC-101-4).
  const submittingRef = useRef(false);
  // 같은 입력으로 다시 시도하면 같은 키를 쓰고, 입력이 바뀌면 새 키를 만든다(11 10.4).
  const idempotencyKeyRef = useRef<string | null>(null);

  const requested = parseStepParam(searchParams.get('step'));
  const step = reachableStep(requested, values);

  // `?step=` 직접 진입이 막히면 주소도 첫 무효 단계로 맞춘다(11 5.2 권한 행).
  useEffect(() => {
    if (searchParams.get('step') !== String(step)) {
      router.replace(`/projects/new?step=${String(step)}`, { scroll: false });
    }
  }, [router, searchParams, step]);

  // 임시 저장(03 FR-101). 단계 이동 때만 저장하면 현재 단계 입력이 새로 고침에 사라지므로 값이 바뀔 때마다 저장한다(D-731).
  useEffect(() => {
    window.sessionStorage.setItem(WIZARD_STORAGE_KEY, serializeWizard(values));
  }, [values]);

  const update = (patch: Partial<WizardValues>) => {
    setValues((prev) => ({ ...prev, ...patch }));
    idempotencyKeyRef.current = null;
    setSubmitError(null);
    const touched = Object.keys(patch);
    setServerErrors((prev) =>
      Object.fromEntries(
        Object.entries(prev).filter(
          ([key]) => !touched.some((name) => key === name || key.startsWith(`${name}.`)),
        ),
      ),
    );
  };

  const goTo = (next: WizardStep) => {
    router.replace(`/projects/new?step=${String(next)}`, { scroll: false });
  };

  const clientErrors = step === LAST_STEP ? {} : validateStep(step, values);
  const errors: FieldErrors = { ...clientErrors, ...serverErrors };
  const canProceed = isStepValid(step, values);

  const submit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();
    try {
      const created = await apiFetch<CreatedProject>('/api/projects', {
        method: 'POST',
        body: toCreateProjectBody(values),
        idempotencyKey: idempotencyKeyRef.current,
      });
      window.sessionStorage.removeItem(WIZARD_STORAGE_KEY);
      router.replace(`/projects/${created.project.id}`);
      return;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'VALIDATION_ERROR') {
        const fields = readFieldErrors(error);
        const next: FieldErrors = {};
        for (const { field, message } of fields) next[fieldKeyOf(field)] ??= message;
        setServerErrors(next);
        const first = fields[0];
        const target = first === undefined ? null : stepOfField(first.field);
        if (target !== null) goTo(target);
        else setSubmitError(error.message);
      } else {
        setSubmitError(
          error instanceof ApiError || error instanceof NetworkError
            ? error.message
            : UNEXPECTED_MESSAGE,
        );
      }
    }
    submittingRef.current = false;
    setSubmitting(false);
  };

  // "프로젝트 만들기": 미리보기 발견이 1건 이상이면 확인 모달을 먼저 띄우고, 0건이면 바로 P-01을 보낸다(AC-412-1·3).
  const requestSubmit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    const count = await countInputFilterFindings(queryClient, wizardFilterTexts(values));
    submittingRef.current = false;
    if (count > 0) {
      setSubmitting(false);
      setConfirmCount(count);
      return;
    }
    await submit();
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">새 프로젝트</h1>
        <Button asChild variant="ghost" size="sm">
          <Link href="/projects" aria-label="닫기">
            닫기
            <X aria-hidden="true" />
          </Link>
        </Button>
      </div>

      <WizardStepper current={step} values={values} onSelect={goTo} />

      <section aria-labelledby="wizard-step-title" className="flex flex-col gap-4 border-y py-6">
        <h2 id="wizard-step-title" className="text-lg font-semibold">
          {String(step)}. {STEP_HEADINGS[step]}
        </h2>
        {step === 1 && (
          <GenreStep
            genres={genres}
            selected={values.genreTemplate}
            onSelect={(genreTemplate) => {
              update({ genreTemplate });
            }}
            error={errors.genreTemplate}
          />
        )}
        {step === 2 && (
          <KeywordStep
            genre={genres.find((g) => g.id === values.genreTemplate) ?? null}
            keywords={values.keywords}
            onChange={(keywords) => {
              update({ keywords });
            }}
            error={errors.keywords}
          />
        )}
        {step === 3 && <VolumeStep values={values} update={update} errors={errors} />}
        {step === 4 && (
          <Field id="wizard-forbidden" label="금지 요소" error={errors.forbiddenElements}>
            <ChipInput
              id="wizard-forbidden"
              chips={values.forbiddenElements}
              onChange={(forbiddenElements) => {
                update({ forbiddenElements });
              }}
              placeholder="예: 회귀, 불륜, 동물 학대 묘사"
              invalid={errors.forbiddenElements !== undefined}
              describedBy={
                errors.forbiddenElements === undefined ? undefined : 'wizard-forbidden-error'
              }
            />
            <InputFilterHint text={values.forbiddenElements.join(', ')} debounce={false} />
          </Field>
        )}
        {step === 5 && <TitleMemoStep values={values} update={update} errors={errors} />}
        {step === 6 && <WizardSummaryTable values={values} errors={serverErrors} onEdit={goTo} />}
      </section>

      {submitError !== null && (
        <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
          <p>{submitError}</p>
        </div>
      )}

      <div className="flex items-center justify-between">
        <Button
          variant="outline"
          disabled={step === 1 || submitting}
          onClick={() => {
            goTo((step - 1) as WizardStep);
          }}
        >
          이전
        </Button>
        {step === LAST_STEP ? (
          <Button
            onClick={() => void requestSubmit()}
            disabled={!canProceed || submitting}
            aria-busy={submitting}
          >
            {submitting && <Loader2 className="animate-spin" aria-hidden="true" />}
            {submitError === null ? '프로젝트 만들기' : '다시 시도'}
          </Button>
        ) : (
          <Button
            disabled={!canProceed}
            onClick={() => {
              goTo((step + 1) as WizardStep);
            }}
          >
            다음
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmCount !== null}
        title={INPUT_FILTER_CONFIRM_TITLE}
        description={inputFilterConfirmMessage(confirmCount ?? 0)}
        cancelLabel={INPUT_FILTER_CONFIRM_CANCEL}
        confirmLabel={INPUT_FILTER_CONFIRM_ACTION}
        onCancel={() => {
          setConfirmCount(null);
        }}
        onConfirm={() => {
          setConfirmCount(null);
          void submit();
        }}
      />
    </div>
  );
}

const STEP_HEADINGS: Record<WizardStep, string> = {
  1: '장르 선택',
  2: '키워드',
  3: '분량 계획',
  4: '금지 요소',
  5: '제목·기획 메모',
  6: '확인',
};

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥'] as const;

// 앞 단계가 모두 유효한 단계만 누를 수 있다(직접 진입 규칙과 같음).
function WizardStepper({
  current,
  values,
  onSelect,
}: Readonly<{ current: WizardStep; values: WizardValues; onSelect: (step: WizardStep) => void }>) {
  return (
    <nav aria-label="마법사 단계" className="flex flex-wrap items-center gap-x-1 gap-y-2 text-sm">
      <ol className="flex flex-wrap items-center gap-1">
        {WIZARD_STEPS.map((s, index) => (
          <li key={s} className="flex items-center gap-1">
            {index > 0 && <span aria-hidden="true">─</span>}
            <button
              type="button"
              aria-current={s === current ? 'step' : undefined}
              disabled={reachableStep(s, values) !== s}
              onClick={() => {
                onSelect(s);
              }}
              className={`rounded px-1 disabled:cursor-not-allowed disabled:opacity-50 ${
                s === current ? 'font-semibold text-foreground' : 'text-muted-foreground'
              }`}
            >
              {CIRCLED[index]}
              {WIZARD_STEP_TITLES[s]}
            </button>
          </li>
        ))}
      </ol>
      <span className="ml-auto text-muted-foreground">
        (현재 {String(current)}/{String(LAST_STEP)})
      </span>
    </nav>
  );
}

function Field({
  id,
  label,
  error,
  hint,
  children,
}: Readonly<{
  id: string;
  label: string;
  error?: string | undefined;
  hint?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint}
      {error !== undefined && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function GenreStep({
  genres,
  selected,
  onSelect,
  error,
}: Readonly<{
  genres: readonly GenreCardMeta[];
  selected: string | null;
  onSelect: (id: string) => void;
  error?: string | undefined;
}>) {
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="장르 템플릿" className="grid gap-4 sm:grid-cols-2">
        {genres.map((genre) => {
          const checked = genre.id === selected;
          return (
            <button
              key={genre.id}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => {
                onSelect(genre.id);
              }}
              className={`flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none ${
                checked ? 'border-primary ring-1 ring-primary' : ''
              }`}
            >
              <span className="font-semibold">{genre.label}</span>
              <span className="text-sm text-muted-foreground">{genre.description}</span>
              <ul className="list-disc pl-5 text-sm">
                {genre.cardConventions.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </button>
          );
        })}
      </div>
      {error !== undefined && selected !== null && (
        <p className="text-sm text-destructive">{error}</p>
      )}
      <PrivacyNotice variant="summary" />
    </div>
  );
}

function KeywordStep({
  genre,
  keywords,
  onChange,
  error,
}: Readonly<{
  genre: GenreCardMeta | null;
  keywords: readonly string[];
  onChange: (next: string[]) => void;
  error?: string | undefined;
}>) {
  const lower = new Set(keywords.map((k) => k.toLowerCase()));
  // 0개일 때는 안내만 하고 오류 줄은 칩을 넣어 본 뒤에 보인다.
  const shownError = keywords.length === 0 ? undefined : error;
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="wizard-keywords"
        label={`키워드 (${String(keywords.length)}/${String(KEYWORDS_MAX)})`}
        error={shownError}
        hint={<p className="text-xs text-muted-foreground">Enter 또는 쉼표로 추가합니다.</p>}
      >
        <ChipInput
          id="wizard-keywords"
          chips={keywords}
          onChange={onChange}
          placeholder="예: 회귀, 복수"
          invalid={shownError !== undefined}
          describedBy={shownError === undefined ? undefined : 'wizard-keywords-error'}
        />
        <InputFilterHint text={keywords.join(', ')} debounce={false} />
      </Field>
      {genre !== null && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium">{genreTemplateLabel(genre.id)} 추천 키워드</p>
          <ul aria-label="추천 키워드" className="flex flex-wrap gap-2">
            {genre.recommendedKeywords.map((keyword) => {
              const added = lower.has(keyword.toLowerCase());
              return (
                <li key={keyword}>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={added || keywords.length >= KEYWORDS_MAX}
                    aria-pressed={added}
                    onClick={() => {
                      onChange(addChips(keywords, keyword));
                    }}
                  >
                    + {keyword}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function NumberField({
  id,
  value,
  onChange,
  invalid,
  className,
  ariaLabel,
}: Readonly<{
  id: string;
  value: string;
  onChange: (next: string) => void;
  invalid: boolean;
  className?: string;
  ariaLabel?: string;
}>) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      value={value}
      aria-invalid={invalid}
      aria-label={ariaLabel}
      className={className ?? 'w-32 text-right'}
      onChange={(event) => {
        onChange(event.target.value);
      }}
      onBlur={() => {
        onChange(formatIntegerField(value));
      }}
    />
  );
}

function VolumeStep({
  values,
  update,
  errors,
}: Readonly<{
  values: WizardValues;
  update: (patch: Partial<WizardValues>) => void;
  errors: FieldErrors;
}>) {
  const min = parseIntegerField(values.charsMin);
  const max = parseIntegerField(values.charsMax);
  const tolerance = parseIntegerField(values.lengthTolerance);
  const rangeValid =
    errors.charsPerEpisode === undefined &&
    errors['charsPerEpisode.min'] === undefined &&
    errors['charsPerEpisode.max'] === undefined &&
    errors.lengthTolerance === undefined;
  const range = rangeValid ? allowedCharRange(min, max, tolerance) : null;
  const charsError =
    errors['charsPerEpisode.min'] ?? errors['charsPerEpisode.max'] ?? errors.charsPerEpisode;
  const toleranceError = errors.lengthTolerance;
  return (
    <div className="flex flex-col gap-5">
      <Field id="wizard-total" label="총 회차 (1~500화)" error={errors.totalEpisodes}>
        <div className="flex items-center gap-2">
          <NumberField
            id="wizard-total"
            value={values.totalEpisodes}
            onChange={(totalEpisodes) => {
              update({ totalEpisodes });
            }}
            invalid={errors.totalEpisodes !== undefined}
          />
          <span className="text-sm">화</span>
        </div>
      </Field>
      <Field id="wizard-chars-min" label="1회 분량" error={charsError}>
        <div className="flex items-center gap-2">
          <NumberField
            id="wizard-chars-min"
            value={values.charsMin}
            onChange={(charsMin) => {
              update({ charsMin });
            }}
            invalid={
              errors['charsPerEpisode.min'] !== undefined || errors.charsPerEpisode !== undefined
            }
          />
          <span aria-hidden="true">~</span>
          <NumberField
            id="wizard-chars-max"
            ariaLabel="1회 최대 분량"
            value={values.charsMax}
            onChange={(charsMax) => {
              update({ charsMax });
            }}
            invalid={
              errors['charsPerEpisode.max'] !== undefined || errors.charsPerEpisode !== undefined
            }
          />
          <span className="text-sm">자</span>
        </div>
      </Field>
      <details open={toleranceError !== undefined} className="flex flex-col gap-2">
        <summary className="cursor-pointer text-sm font-medium">고급 설정</summary>
        <div className="pt-2">
          <Field id="wizard-tolerance" label="허용 오차 (0~30%)" error={toleranceError}>
            <div className="flex items-center gap-2">
              <NumberField
                id="wizard-tolerance"
                value={values.lengthTolerance}
                onChange={(lengthTolerance) => {
                  update({ lengthTolerance });
                }}
                invalid={toleranceError !== undefined}
                className="w-20 text-right"
              />
              <span className="text-sm">%</span>
            </div>
          </Field>
        </div>
      </details>
      {range !== null && (
        <p data-testid="allowed-range" className="text-sm">
          허용 범위 {numberFormat.format(range.min)}~{numberFormat.format(range.max)}자
        </p>
      )}
    </div>
  );
}

function TitleMemoStep({
  values,
  update,
  errors,
}: Readonly<{
  values: WizardValues;
  update: (patch: Partial<WizardValues>) => void;
  errors: FieldErrors;
}>) {
  const memoLength = codePointLength(normalizeText(values.ideaMemo));
  return (
    <div className="flex flex-col gap-5">
      <Field
        id="wizard-title"
        label="제목 (선택)"
        error={errors.title}
        hint={
          <p className="text-xs text-muted-foreground">
            비워 두면 &ldquo;제목 미정 날짜&rdquo;로 만듭니다.
          </p>
        }
      >
        <Input
          id="wizard-title"
          value={values.title}
          aria-invalid={errors.title !== undefined}
          onChange={(event) => {
            update({ title: event.target.value });
          }}
        />
        <InputFilterHint text={values.title} />
      </Field>
      <Field
        id="wizard-memo"
        label="기획 메모 (선택)"
        error={errors.ideaMemo}
        hint={
          <p
            data-testid="memo-counter"
            className={`text-right text-xs ${memoLength > IDEA_MEMO_MAX ? 'text-destructive' : 'text-muted-foreground'}`}
          >
            {numberFormat.format(memoLength)}/{numberFormat.format(IDEA_MEMO_MAX)}
          </p>
        }
      >
        <textarea
          id="wizard-memo"
          value={values.ideaMemo}
          rows={8}
          aria-invalid={errors.ideaMemo !== undefined}
          onChange={(event) => {
            update({ ideaMemo: event.target.value });
          }}
          className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive"
        />
        <InputFilterHint text={values.ideaMemo} />
      </Field>
    </div>
  );
}

function WizardSummaryTable({
  values,
  errors,
  onEdit,
}: Readonly<{ values: WizardValues; errors: FieldErrors; onEdit: (step: WizardStep) => void }>) {
  const format = (raw: string) => numberFormat.format(parseIntegerField(raw));
  const rows: { label: string; value: string; step: WizardStep }[] = [
    { label: '장르', value: genreTemplateLabel(values.genreTemplate ?? ''), step: 1 },
    { label: '키워드', value: values.keywords.join(', '), step: 2 },
    { label: '총 회차', value: `${format(values.totalEpisodes)}화`, step: 3 },
    {
      label: '1회 분량',
      value: `${format(values.charsMin)}~${format(values.charsMax)}자 (허용 오차 ${format(values.lengthTolerance)}%)`,
      step: 3,
    },
    {
      label: '금지 요소',
      value:
        values.forbiddenElements.length === 0
          ? '금지 요소 없음'
          : values.forbiddenElements.join(', '),
      step: 4,
    },
    {
      label: '제목',
      value: values.title.trim() === '' ? '제목 미정(자동)' : values.title.trim(),
      step: 5,
    },
    {
      label: '기획 메모',
      value:
        values.ideaMemo.trim() === ''
          ? '없음'
          : `${numberFormat.format(codePointLength(normalizeText(values.ideaMemo)))}자`,
      step: 5,
    },
  ];
  const errorSteps = new Set(
    Object.keys(errors)
      .map(stepOfField)
      .filter((s): s is WizardStep => s !== null),
  );
  return (
    <table className="w-full text-sm">
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className="border-b last:border-b-0">
            <th scope="row" className="w-28 py-2 text-left font-medium">
              {row.label}
            </th>
            <td className={`py-2 break-all ${errorSteps.has(row.step) ? 'text-destructive' : ''}`}>
              {row.value}
            </td>
            <td className="w-16 py-2 text-right">
              <Button
                type="button"
                variant="link"
                size="xs"
                aria-label={`${row.label} 수정`}
                onClick={() => {
                  onEdit(row.step);
                }}
              >
                수정
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
