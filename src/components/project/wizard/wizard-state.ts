// 생성 마법사 입력 상태·단계 검증·임시 저장(11 5.2, 03 FR-101). 검증은 서버와 같은 `createProjectBodySchema`
// 필드 스키마로 한다(03 FR-102, 01 7.4). React·브라우저 API 없이 순수 함수로 두어 단위 테스트한다.
import { z } from 'zod';

import {
  CHARS_PER_EPISODE_DEFAULT,
  createProjectBodySchema,
  type CreateProjectInput,
  dedupeIgnoringCase,
  LENGTH_TOLERANCE_DEFAULT,
  normalizeText,
  TOTAL_EPISODES_DEFAULT,
} from '@/server/domain/project/schemas';

export const WIZARD_STORAGE_KEY = 'nowrite:wizard';
export const WIZARD_STEPS = [1, 2, 3, 4, 5, 6] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];
export const LAST_STEP: WizardStep = 6;

export const WIZARD_STEP_TITLES: Record<WizardStep, string> = {
  1: '장르',
  2: '키워드',
  3: '분량',
  4: '금지 요소',
  5: '제목·메모',
  6: '확인',
};

// 숫자 칸은 입력 그대로(천 단위 쉼표 포함) 문자열로 들고, 전송할 때 쉼표를 지운다(11 5.2 `NumberField`).
export interface WizardValues {
  genreTemplate: string | null;
  keywords: string[];
  totalEpisodes: string;
  charsMin: string;
  charsMax: string;
  lengthTolerance: string;
  forbiddenElements: string[];
  title: string;
  ideaMemo: string;
}

const withCommas = (value: number): string => value.toLocaleString('en-US');

export const initialWizardValues = (): WizardValues => ({
  genreTemplate: null,
  keywords: [],
  totalEpisodes: withCommas(TOTAL_EPISODES_DEFAULT),
  charsMin: withCommas(CHARS_PER_EPISODE_DEFAULT.min),
  charsMax: withCommas(CHARS_PER_EPISODE_DEFAULT.max),
  lengthTolerance: String(LENGTH_TOLERANCE_DEFAULT),
  forbiddenElements: [],
  title: '',
  ideaMemo: '',
});

// 쉼표·공백을 지운 숫자 문자열만 정수로 바꾼다. 그 밖(빈 값·소수·문자)은 NaN으로 두어 스키마가 거절하게 한다.
export const parseIntegerField = (raw: string): number => {
  const digits = raw.replace(/[,\s]/g, '');
  return /^-?\d+$/.test(digits) ? Number(digits) : Number.NaN;
};

export const formatIntegerField = (raw: string): string => {
  const value = parseIntegerField(raw);
  return Number.isSafeInteger(value) ? withCommas(value) : raw;
};

// P-01 본문. 제목이 빈 값이면 보내지 않는다(서버가 "제목 미정 YYYY-MM-DD"로 채움, AC-102-5).
export const toCreateProjectBody = (values: WizardValues): CreateProjectInput => ({
  ...(values.title.trim() !== '' && { title: values.title }),
  genreTemplate: values.genreTemplate as CreateProjectInput['genreTemplate'],
  keywords: values.keywords,
  totalEpisodes: parseIntegerField(values.totalEpisodes),
  charsPerEpisode: {
    min: parseIntegerField(values.charsMin),
    max: parseIntegerField(values.charsMax),
  },
  lengthTolerance: parseIntegerField(values.lengthTolerance),
  forbiddenElements: values.forbiddenElements,
  ideaMemo: values.ideaMemo,
});

// 입력 필터 미리보기 대상(06 FR-412). 배열 필드는 서버 L1과 같이 ", "로 이어 한 입력으로 본다(D-737 ②).
export const wizardFilterTexts = (values: WizardValues): string[] => [
  values.keywords.join(', '),
  values.forbiddenElements.join(', '),
  values.title,
  values.ideaMemo,
];

// 서버 오류 경로(`details.fields[].field`)와 같은 형식의 필드 이름 → 단계(03 FR-101 표).
const STEP_OF_FIELD: Record<string, WizardStep> = {
  genreTemplate: 1,
  keywords: 2,
  totalEpisodes: 3,
  charsPerEpisode: 3,
  lengthTolerance: 3,
  forbiddenElements: 4,
  title: 5,
  ideaMemo: 5,
};

export const stepOfField = (field: string): WizardStep | null => {
  const root = /^[A-Za-z]+/.exec(field)?.[0] ?? '';
  return STEP_OF_FIELD[root] ?? null;
};

export type FieldErrors = Record<string, string>;

const shape = createProjectBodySchema.shape;
const STEP_SCHEMAS: Record<Exclude<WizardStep, 6>, z.ZodType> = {
  1: z.object({ genreTemplate: shape.genreTemplate }),
  2: z.object({ keywords: shape.keywords }),
  3: z.object({
    totalEpisodes: shape.totalEpisodes,
    charsPerEpisode: shape.charsPerEpisode,
    lengthTolerance: shape.lengthTolerance,
  }),
  4: z.object({ forbiddenElements: shape.forbiddenElements }),
  5: z.object({ title: shape.title, ideaMemo: shape.ideaMemo }),
};

const fieldPath = (path: readonly PropertyKey[]): string =>
  path.map((key) => (typeof key === 'number' ? `[${String(key)}]` : String(key))).join('.');

// 단계별 필드 오류. 키는 서버 오류 경로와 같고(`charsPerEpisode.max`, `keywords.[0]` 대신 `keywords`) 필드마다 첫 문구만 둔다.
export const validateStep = (step: WizardStep, values: WizardValues): FieldErrors => {
  if (step === LAST_STEP) {
    return WIZARD_STEPS.filter((s) => s !== LAST_STEP).reduce<FieldErrors>(
      (acc, s) => ({ ...acc, ...validateStep(s, values) }),
      {},
    );
  }
  const result = STEP_SCHEMAS[step].safeParse(toCreateProjectBody(values));
  if (result.success) return {};
  const errors: FieldErrors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.filter((key) => typeof key !== 'number');
    const key = fieldPath(path);
    errors[key] ??= issue.message;
  }
  return errors;
};

export const isStepValid = (step: WizardStep, values: WizardValues): boolean =>
  Object.keys(validateStep(step, values)).length === 0;

// `?step=n` 직접 진입 시 앞 단계가 무효면 첫 무효 단계로 보낸다(11 5.2 권한 행).
export const reachableStep = (requested: WizardStep, values: WizardValues): WizardStep => {
  for (const step of WIZARD_STEPS) {
    if (step >= requested) break;
    if (!isStepValid(step, values)) return step;
  }
  return requested;
};

export const parseStepParam = (raw: string | null): WizardStep => {
  const value = Number(raw);
  return (WIZARD_STEPS as readonly number[]).includes(value) ? (value as WizardStep) : 1;
};

// 칩 추가(Enter·쉼표 구분, 11 5.2 `ChipInput`). 쉼표로 나눈 뒤 trim·NFC, 빈 항목은 버리고 대소문자 무시 중복을 지운다.
export const addChips = (current: readonly string[], input: string): string[] => {
  const added = input
    .split(',')
    .map(normalizeText)
    .filter((item) => item !== '');
  return dedupeIgnoringCase([...current, ...added]);
};

const storedValuesSchema = z.object({
  genreTemplate: z.string().nullable(),
  keywords: z.array(z.string()),
  totalEpisodes: z.string(),
  charsMin: z.string(),
  charsMax: z.string(),
  lengthTolerance: z.string(),
  forbiddenElements: z.array(z.string()),
  title: z.string(),
  ideaMemo: z.string(),
});

// sessionStorage 값이 깨졌거나 형식이 다르면 처음 값으로 시작한다.
export const parseStoredWizard = (raw: string | null): WizardValues | null => {
  if (raw === null) return null;
  try {
    const parsed = storedValuesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

export const serializeWizard = (values: WizardValues): string => JSON.stringify(values);
