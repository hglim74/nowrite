// 저작권 도메인 입력 스키마. 기준값(06 FR-442, 08 C-05, D-85). 설정 화면(T-601)도 import하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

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
