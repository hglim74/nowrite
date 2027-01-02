// 저작권 도메인 입력 스키마. 기준값(06 FR-442, 08 C-05, D-85). 설정 화면(T-601)도 import하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

import { COPYRIGHT_TARGET_TYPES, DOCUMENT_TYPES } from '@/db/schema/enums';

// 06 FR-442 범위. 경고 하한은 shingle 길이 20(D-85).
export const TEXT_WARN_CHARS_MIN = 20;
export const TEXT_WARN_CHARS_MAX = 200;
export const TEXT_BLOCK_CHARS_MIN = 21;
export const TEXT_BLOCK_CHARS_MAX = 1000;

export const COPYRIGHT_SETTINGS_MESSAGES = {
  textWarnChars: '경고 기준은 20~200자 사이 정수로 입력하세요.',
  textBlockChars: '차단 기준은 경고 기준보다 큰 1,000자 이하 정수로 입력하세요.',
  unknownField: '정의되지 않은 필드입니다.',
  body: '요청 본문 형식이 올바르지 않습니다.',
} as const;

const M = COPYRIGHT_SETTINGS_MESSAGES;

// 08 C-05 요청. 경고 ≥ 차단은 textBlockChars 필드 오류다(AC-442-1).
export const updateCopyrightSettingsBodySchema = z
  .strictObject(
    {
      textWarnChars: z
        .int({ error: M.textWarnChars })
        .min(TEXT_WARN_CHARS_MIN, { error: M.textWarnChars })
        .max(TEXT_WARN_CHARS_MAX, { error: M.textWarnChars }),
      textBlockChars: z
        .int({ error: M.textBlockChars })
        .min(TEXT_BLOCK_CHARS_MIN, { error: M.textBlockChars })
        .max(TEXT_BLOCK_CHARS_MAX, { error: M.textBlockChars }),
    },
    { error: (issue) => (issue.code === 'unrecognized_keys' ? M.unknownField : M.body) },
  )
  .refine((v) => v.textWarnChars < v.textBlockChars, {
    error: M.textBlockChars,
    path: ['textBlockChars'],
  });

export type UpdateCopyrightSettingsBody = z.infer<typeof updateCopyrightSettingsBodySchema>;

export interface CopyrightTextSettings {
  textWarnChars: number;
  textBlockChars: number;
}

// 입력 필터 미리보기(06 FR-411, 08 P-07·P-08). trim 후 0~4,000자(코드포인트), 넘으면 400 VALIDATION_ERROR(AC-411-4).
export const INPUT_FILTER_PREVIEW_MAX_CHARS = 4000;

export const INPUT_FILTER_PREVIEW_MESSAGES = {
  text: '검사할 입력은 4,000자 이하로 입력하세요.',
  unknownField: '정의되지 않은 필드입니다.',
  body: '요청 본문 형식이 올바르지 않습니다.',
} as const;

export const inputFilterPreviewBodySchema = z.strictObject(
  {
    text: z
      .string({ error: INPUT_FILTER_PREVIEW_MESSAGES.text })
      .trim()
      .refine((text) => Array.from(text).length <= INPUT_FILTER_PREVIEW_MAX_CHARS, {
        error: INPUT_FILTER_PREVIEW_MESSAGES.text,
      }),
  },
  {
    error: (issue) =>
      issue.code === 'unrecognized_keys'
        ? INPUT_FILTER_PREVIEW_MESSAGES.unknownField
        : INPUT_FILTER_PREVIEW_MESSAGES.body,
  },
);

export type InputFilterPreviewBody = z.infer<typeof inputFilterPreviewBodySchema>;

// P-07·P-08 응답 발견 사항(06 FR-411). kind는 06 FR-410 발견 종류다.
export interface InputFilterPreviewFinding {
  start: number;
  end: number;
  kind:
    'real_author' | 'existing_work' | 'existing_character' | 'real_person' | 'imitation_request';
  name: string;
  patternId?: string;
}

// 08 C-02 경로
export const copyrightReportParamsSchema = z.strictObject({ reportId: z.uuid() });

export const REPORTS_PAGE_LIMIT_DEFAULT = 50;
export const REPORTS_PAGE_LIMIT_MAX = 100;

// 쉼표 구분(`docTypes=a,b`)과 키 반복(`docTypes=a&docTypes=b`)을 모두 받는다.
const listParam = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (value: unknown): unknown[] =>
      (Array.isArray(value) ? (value as unknown[]) : [value]).flatMap((v): unknown[] =>
        typeof v === 'string' ? v.split(',').filter((part) => part !== '') : [v],
      ),
    z.array(item).min(1),
  );

// 08 C-01 쿼리 중 저작권 검토 패널(06 FR-472 이전 검사 보기)이 쓰는 필터. 판정·기간·승인 필터는 T-601이 더한다(D-746).
export const listCopyrightReportsQuerySchema = z
  .strictObject({
    targetType: z.enum(COPYRIGHT_TARGET_TYPES).optional(),
    docTypes: listParam(z.enum(DOCUMENT_TYPES)).optional(),
    episodeFrom: z.coerce.number().int().min(1).optional(),
    episodeTo: z.coerce.number().int().min(1).optional(),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(REPORTS_PAGE_LIMIT_MAX)
      .default(REPORTS_PAGE_LIMIT_DEFAULT),
    cursor: z.string().min(1).optional(),
  })
  .refine(
    (v) => v.episodeFrom === undefined || v.episodeTo === undefined || v.episodeFrom <= v.episodeTo,
    { error: '회차 범위의 시작이 끝보다 큽니다.', path: ['episodeTo'] },
  );

export type ListCopyrightReportsQuery = z.output<typeof listCopyrightReportsQuerySchema>;
