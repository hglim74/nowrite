import { describe, expect, it } from 'vitest';

import {
  ERROR_CODES,
  formatJobErrorMessage,
  JOB_ERROR_CODES,
  type JobErrorCode,
} from '@/server/errors';

// CHECK_INCOMPLETE {item}에 넣는 가장 긴 검사 항목 표시명.
// 13 EC-CR-01·EC-CR-04, 06 3.x 적용 대상 매트릭스: "고유명사 웹 검색"·"설정·플롯 유사도"(9자)가 최장이다.
const LONGEST_CHECK_ITEM_LABEL = '고유명사 웹 검색';

// 13 DoD-12 금지 패턴(스택·SQL·영문 원시 오류)
const FORBIDDEN_PATTERN = /Error|at \w+\(|SELECT /;
const MAX_MESSAGE_LENGTH = 120;

// 화면에 노출되는 오류 문구 카탈로그(D-368): HTTP 56개 + 작업 오류 12개
const catalog: [string, string][] = [
  ...Object.entries(ERROR_CODES).map(([code, { message }]): [string, string] => [code, message]),
  ...(Object.keys(JOB_ERROR_CODES) as JobErrorCode[]).map((code): [string, string] => [
    `job:${code}`,
    formatJobErrorMessage(code, { item: LONGEST_CHECK_ITEM_LABEL }),
  ]),
];

describe('메시지 카탈로그(13 DoD-12, 3.1)', () => {
  it('T-101 DoD-12 카탈로그는 HTTP 56개와 작업 오류 12개를 모두 포함한다', () => {
    expect(catalog).toHaveLength(68);
    expect(catalog.find(([code]) => code === 'job:CHECK_INCOMPLETE')?.[1]).toBe(
      '검사를 끝내지 못했습니다(고유명사 웹 검색). 다시 검사하세요.',
    );
  });

  it.each(catalog)('T-101 DoD-12 %s message는 120자 이하다', (code, message) => {
    expect(Array.from(message).length, code).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
  });

  it.each(catalog)('T-101 DoD-12 %s message에 금지 패턴이 0건이다', (code, message) => {
    expect(message, code).not.toMatch(FORBIDDEN_PATTERN);
  });

  it.each(catalog)(
    'T-101 DoD-12 M-8 %s message는 비어 있지 않고 느낌표·이모지가 없다',
    (code, message) => {
      expect(message.trim(), code).not.toBe('');
      expect(message, code).not.toMatch(/[!！]/);
      expect(message, code).not.toMatch(/\p{Extended_Pictographic}/u);
    },
  );

  it('T-101 DoD-12 금지 패턴 검사는 원시 오류 문구를 잡아낸다', () => {
    expect('AnthropicError 529 overloaded_error').toMatch(FORBIDDEN_PATTERN);
    expect('at handler(src/app.ts:1)').toMatch(FORBIDDEN_PATTERN);
    expect('SELECT * FROM jobs').toMatch(FORBIDDEN_PATTERN);
  });
});
