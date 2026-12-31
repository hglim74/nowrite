import { describe, expect, it } from 'vitest';

import {
  formatMmSs,
  readRetryAfterSec,
  remainingSeconds,
  tooManyAttemptsMessage,
} from '@/lib/auth/retry-countdown';

describe('로그인 429 카운트다운', () => {
  it.each([
    [0, '00:00'],
    [5, '00:05'],
    [59, '00:59'],
    [60, '01:00'],
    [900, '15:00'],
    [4500, '75:00'],
    [-3, '00:00'],
    [9.7, '00:09'],
  ])('11 5.0 formatMmSs(%s) → %s', (sec, expected) => {
    expect(formatMmSs(sec)).toBe(expected);
  });

  it('11 5.0 remainingSeconds는 올림하고 마감이 지나면 0이다', () => {
    expect(remainingSeconds(10_000, 0)).toBe(10);
    expect(remainingSeconds(10_000, 1)).toBe(10);
    expect(remainingSeconds(10_000, 9_001)).toBe(1);
    expect(remainingSeconds(10_000, 10_000)).toBe(0);
    expect(remainingSeconds(10_000, 20_000)).toBe(0);
  });

  it('11 5.0 TOO_MANY_LOGIN_ATTEMPTS details.retryAfterSec는 양의 정수만 쓴다', () => {
    expect(readRetryAfterSec({ retryAfterSec: 900 })).toBe(900);
    expect(readRetryAfterSec({ retryAfterSec: 0 })).toBeNull();
    expect(readRetryAfterSec({ retryAfterSec: 1.5 })).toBeNull();
    expect(readRetryAfterSec({ retryAfterSec: '900' })).toBeNull();
    expect(readRetryAfterSec({})).toBeNull();
    expect(readRetryAfterSec(undefined)).toBeNull();
  });

  it('11 5.0 429 문구는 명세 원문에 mm:ss를 넣는다', () => {
    expect(tooManyAttemptsMessage(61)).toBe(
      '로그인 시도가 너무 많습니다. 01:01 후 다시 시도하세요',
    );
  });
});
