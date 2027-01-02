// 프로젝트 입력 스키마(03 FR-102, 08 3.2 P-01). 클라이언트 생성 마법사도 import하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

import { GENRE_TEMPLATES } from '@/db/schema/enums';

// 03 FR-102 표의 범위·기본값.
export const TITLE_MAX = 100;
export const KEYWORDS_MIN = 1;
export const KEYWORDS_MAX = 10;
export const KEYWORD_MAX_CHARS = 30;
export const TOTAL_EPISODES_MIN = 1;
export const TOTAL_EPISODES_MAX = 500;
export const TOTAL_EPISODES_DEFAULT = 100;
export const CHARS_PER_EPISODE_MIN = 1000;
export const CHARS_PER_EPISODE_MAX = 20000;
export const CHARS_PER_EPISODE_DEFAULT = { min: 5000, max: 6000 } as const;
export const LENGTH_TOLERANCE_MAX = 30;
export const LENGTH_TOLERANCE_DEFAULT = 10;
export const FORBIDDEN_ELEMENTS_MAX = 30;
export const FORBIDDEN_ELEMENT_MAX_CHARS = 100;
export const IDEA_MEMO_MAX = 2000;

// 03 1.3-5: trim + NFC 뒤 유니코드 코드포인트 수로 잰다.
export const normalizeText = (value: string): string => value.trim().normalize('NFC');
export const codePointLength = (value: string): number => Array.from(value).length;

// 대소문자 무시 중복은 먼저 입력한 것만 남긴다(03 FR-102 keywords·forbiddenElements).
export const dedupeIgnoringCase = (items: readonly string[]): string[] => {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }
  return result;
};

// 03 FR-102 허용 분량 범위(D-57): ⌈min × (100 − t) / 100⌉ ~ ⌊max × (100 + t) / 100⌋.
export const allowedCharRange = (
  min: number,
  max: number,
  tolerance: number,
): { min: number; max: number } => ({
  min: Math.ceil((min * (100 - tolerance)) / 100),
  max: Math.floor((max * (100 + tolerance)) / 100),
});

const MESSAGES = {
  title: `제목은 ${String(TITLE_MAX)}자 이하로 입력하세요.`,
  genreTemplate: '장르를 선택하세요.',
  keywordsCount: `키워드는 ${String(KEYWORDS_MIN)}~${String(KEYWORDS_MAX)}개 입력하세요.`,
  keywordLength: `키워드는 ${String(KEYWORD_MAX_CHARS)}자 이하로 입력하세요.`,
  keywordEmpty: '빈 키워드는 입력할 수 없습니다.',
  keywordComma: '키워드에는 쉼표(,)를 넣을 수 없습니다.',
  totalEpisodes: `총 회차는 ${String(TOTAL_EPISODES_MIN)}~${String(TOTAL_EPISODES_MAX)} 사이 정수로 입력하세요.`,
  charsMin: '최소 분량은 1,000~20,000자 사이로 입력하세요.',
  charsMax: '최대 분량은 1,000~20,000자 사이로 입력하세요.',
  charsOrder: '최대 분량은 최소 분량 이상이어야 합니다.',
  charsObject: '분량 계획을 입력하세요.',
  lengthTolerance: `허용 오차는 0~${String(LENGTH_TOLERANCE_MAX)}% 사이로 입력하세요.`,
  forbiddenCount: `금지 요소는 ${String(FORBIDDEN_ELEMENTS_MAX)}개까지 입력할 수 있습니다.`,
  forbiddenLength: `금지 요소는 ${String(FORBIDDEN_ELEMENT_MAX_CHARS)}자 이하로 입력하세요.`,
  forbiddenEmpty: '빈 금지 요소는 입력할 수 없습니다.',
  ideaMemo: '기획 메모는 2,000자 이하로 입력하세요.',
  baseSettingsRev: '설정 리비전은 1 이상의 정수여야 합니다.',
  emptyPatch: '변경할 항목을 1개 이상 입력하세요.',
  unknownField: '정의되지 않은 필드입니다.',
  body: '요청 본문 형식이 올바르지 않습니다.',
} as const;

// strictObject의 모르는 필드·형식 오류 문구(03 1.3-4 화면 문구).
const objectError = (issue: { code: string }) =>
  issue.code === 'unrecognized_keys' ? MESSAGES.unknownField : MESSAGES.body;

const normalizedText = (maxChars: number, message: string) =>
  z
    .string({ error: message })
    .transform(normalizeText)
    .refine((value) => codePointLength(value) <= maxChars, { error: message });

// 칩 입력 항목(키워드·금지 요소). trim·NFC 뒤 1~n자, 배열 개수는 입력 그대로 센다(D-710).
// 쉼표 금지는 키워드만이다(03 FR-102, 08 3.2).
const chipList = (opts: {
  min: number;
  max: number;
  itemMax: number;
  count: string;
  length: string;
  empty: string;
  comma?: string;
}) =>
  z
    .array(
      z
        .string({ error: opts.length })
        .transform(normalizeText)
        .refine((value) => value.length > 0, { error: opts.empty })
        .refine((value) => codePointLength(value) <= opts.itemMax, { error: opts.length })
        .refine((value) => opts.comma === undefined || !value.includes(','), {
          error: opts.comma,
        }),
      { error: opts.count },
    )
    .min(opts.min, { error: opts.count })
    .max(opts.max, { error: opts.count })
    .transform(dedupeIgnoringCase);

const totalEpisodes = z
  .int({ error: MESSAGES.totalEpisodes })
  .min(TOTAL_EPISODES_MIN, { error: MESSAGES.totalEpisodes })
  .max(TOTAL_EPISODES_MAX, { error: MESSAGES.totalEpisodes });

const charsPerEpisode = z
  .strictObject(
    {
      min: z
        .int({ error: MESSAGES.charsMin })
        .min(CHARS_PER_EPISODE_MIN, { error: MESSAGES.charsMin })
        .max(CHARS_PER_EPISODE_MAX, { error: MESSAGES.charsMin }),
      max: z
        .int({ error: MESSAGES.charsMax })
        .min(CHARS_PER_EPISODE_MIN, { error: MESSAGES.charsMax })
        .max(CHARS_PER_EPISODE_MAX, { error: MESSAGES.charsMax }),
    },
    {
      error: (issue) =>
        issue.code === 'unrecognized_keys' ? MESSAGES.unknownField : MESSAGES.charsObject,
    },
  )
  .refine((value) => value.min <= value.max, { error: MESSAGES.charsOrder, path: ['max'] });

const lengthTolerance = z
  .int({ error: MESSAGES.lengthTolerance })
  .min(0, { error: MESSAGES.lengthTolerance })
  .max(LENGTH_TOLERANCE_MAX, { error: MESSAGES.lengthTolerance });

// 생략·빈 문자열(trim 후)은 undefined → 서비스가 "제목 미정 YYYY-MM-DD"(KST)로 채운다(AC-102-5).
const title = normalizedText(TITLE_MAX, MESSAGES.title).transform((value) =>
  value === '' ? undefined : value,
);

const fields = {
  title: title.optional(),
  genreTemplate: z.enum(GENRE_TEMPLATES, { error: MESSAGES.genreTemplate }),
  keywords: chipList({
    min: KEYWORDS_MIN,
    max: KEYWORDS_MAX,
    itemMax: KEYWORD_MAX_CHARS,
    count: MESSAGES.keywordsCount,
    length: MESSAGES.keywordLength,
    empty: MESSAGES.keywordEmpty,
    comma: MESSAGES.keywordComma,
  }),
  totalEpisodes,
  charsPerEpisode,
  lengthTolerance,
  forbiddenElements: chipList({
    min: 0,
    max: FORBIDDEN_ELEMENTS_MAX,
    itemMax: FORBIDDEN_ELEMENT_MAX_CHARS,
    count: MESSAGES.forbiddenCount,
    length: MESSAGES.forbiddenLength,
    empty: MESSAGES.forbiddenEmpty,
  }),
  ideaMemo: normalizedText(IDEA_MEMO_MAX, MESSAGES.ideaMemo),
};

// P-01 요청 본문(08 3.2). 모르는 필드는 400(AC-102-6).
export const createProjectBodySchema = z.strictObject(
  {
    title: fields.title,
    genreTemplate: fields.genreTemplate,
    keywords: fields.keywords,
    totalEpisodes: fields.totalEpisodes.default(TOTAL_EPISODES_DEFAULT),
    charsPerEpisode: fields.charsPerEpisode.default({ ...CHARS_PER_EPISODE_DEFAULT }),
    lengthTolerance: fields.lengthTolerance.default(LENGTH_TOLERANCE_DEFAULT),
    forbiddenElements: fields.forbiddenElements.default([]),
    ideaMemo: fields.ideaMemo.default(''),
  },
  { error: objectError },
);

export type CreateProjectBody = z.output<typeof createProjectBodySchema>;
export type CreateProjectInput = z.input<typeof createProjectBodySchema>;

// P-04 요청 본문(08 3.2). `CreateProjectBody`의 필드를 기본값 없이 모두 선택으로 두고 최소 1개를 요구한다.
// 빈 제목(trim 후)은 생략과 구별해 ''로 남기고, 서비스가 "제목 미정 YYYY-MM-DD"(변경일 KST)로 바꾼다(D-711).
export const UPDATE_SETTINGS_FIELDS = [
  'title',
  'genreTemplate',
  'keywords',
  'totalEpisodes',
  'charsPerEpisode',
  'lengthTolerance',
  'forbiddenElements',
  'ideaMemo',
] as const;

export const updateProjectBodySchema = z
  .strictObject(
    {
      title: normalizedText(TITLE_MAX, MESSAGES.title).optional(),
      genreTemplate: fields.genreTemplate.optional(),
      keywords: fields.keywords.optional(),
      totalEpisodes: fields.totalEpisodes.optional(),
      charsPerEpisode: fields.charsPerEpisode.optional(),
      lengthTolerance: fields.lengthTolerance.optional(),
      forbiddenElements: fields.forbiddenElements.optional(),
      ideaMemo: fields.ideaMemo.optional(),
      baseSettingsRev: z
        .int({ error: MESSAGES.baseSettingsRev })
        .min(1, {
          error: MESSAGES.baseSettingsRev,
        })
        .optional(),
    },
    { error: objectError },
  )
  .refine((body) => UPDATE_SETTINGS_FIELDS.some((key) => body[key] !== undefined), {
    error: MESSAGES.emptyPatch,
  });

export type UpdateProjectBody = z.output<typeof updateProjectBodySchema>;
export type UpdateProjectInput = z.input<typeof updateProjectBodySchema>;

export const projectParamsSchema = z.strictObject({ projectId: z.uuid() });

// P-09 입력 필터 경고 숨기기(08 3.2, D-156)
export const inputFilterDismissalBodySchema = z.strictObject({ reportId: z.uuid() });

// 03 FR-104 페이지 크기 50, 08 1.6 limit 1~100.
export const PROJECTS_PAGE_LIMIT_DEFAULT = 50;
export const PROJECTS_PAGE_LIMIT_MAX = 100;

const booleanParam = z.enum(['true', 'false']).transform((value) => value === 'true');

// P-02 쿼리(08 3.2·1.6). 커서는 서버가 만든 불투명 문자열이라 형식 검사는 서비스가 한다(Node Buffer 사용).
export const listProjectsQuerySchema = z.strictObject({
  archived: booleanParam.default(false),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PROJECTS_PAGE_LIMIT_MAX)
    .default(PROJECTS_PAGE_LIMIT_DEFAULT),
  cursor: z.string().min(1).optional(),
});

export type ListProjectsQuery = z.output<typeof listProjectsQuerySchema>;
