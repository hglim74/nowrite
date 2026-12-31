import { describe, expect, it } from 'vitest';

import {
  beatViolations,
  checkBeatsGuard,
  MAX_BEATS,
  MIN_BEATS,
} from '@/server/domain/episode/beats-guard';

import { makeBeats } from './builders';

describe('G-BEATS beatViolations', () => {
  it.each([MIN_BEATS, 4, 5, MAX_BEATS])('G-BEATS 비트 %i개, 필수 필드 채움 → 위반 없음', (n) => {
    expect(beatViolations(makeBeats(n))).toEqual([]);
  });

  it('G-BEATS BEATS_INVALID 비트 2개면 count actual 2', () => {
    expect(beatViolations(makeBeats(2))).toEqual([{ code: 'count', actual: 2 }]);
  });

  it('G-BEATS BEATS_INVALID AC-210-2 비트 7개면 count actual 7', () => {
    expect(beatViolations(makeBeats(7))).toEqual([{ code: 'count', actual: 7 }]);
  });

  it('AC-213-2 BEATS_INVALID 비트 3번 characters [] → field_empty beatIndex 3 field characters', () => {
    const beats = makeBeats(4);
    beats[2] = { ...beats[2]!, characters: [] };
    expect(beatViolations(beats)).toEqual([
      { code: 'field_empty', beatIndex: 3, field: 'characters' },
    ]);
  });

  it("G-BEATS BEATS_INVALID characters ['  ', ''] 처럼 모든 항목이 공백이면 field_empty", () => {
    const beats = makeBeats(3);
    beats[0] = { ...beats[0]!, characters: ['  ', ''] };
    expect(beatViolations(beats)).toEqual([
      { code: 'field_empty', beatIndex: 1, field: 'characters' },
    ]);
  });

  it('G-BEATS characters에 공백이 아닌 항목이 하나라도 있으면 통과', () => {
    const beats = makeBeats(3);
    beats[0] = { ...beats[0]!, characters: ['  ', '조연'] };
    expect(beatViolations(beats)).toEqual([]);
  });

  it.each(['purpose', 'summary'] as const)(
    'G-BEATS BEATS_INVALID %s가 공백만 있으면 field_empty',
    (field) => {
      const beats = makeBeats(3);
      beats[1] = { ...beats[1]!, [field]: ' \n\t ' };
      expect(beatViolations(beats)).toEqual([{ code: 'field_empty', beatIndex: 2, field }]);
    },
  );

  it('G-BEATS BEATS_INVALID 여러 위반은 개수 → 비트 순서 → 필드 순서로 나열한다', () => {
    const beats = makeBeats(7);
    beats[4] = { ...beats[4]!, summary: '' };
    beats[1] = { ...beats[1]!, purpose: '', characters: [], summary: ' ' };
    expect(beatViolations(beats)).toEqual([
      { code: 'count', actual: 7 },
      { code: 'field_empty', beatIndex: 2, field: 'purpose' },
      { code: 'field_empty', beatIndex: 2, field: 'characters' },
      { code: 'field_empty', beatIndex: 2, field: 'summary' },
      { code: 'field_empty', beatIndex: 5, field: 'summary' },
    ]);
  });

  it('G-BEATS beatIndex는 저장된 index 값이 아니라 배열 위치(1부터)를 쓴다', () => {
    const beats = makeBeats(3).map((b) => ({ ...b, index: 99 }));
    beats[2] = { ...beats[2]!, purpose: '' };
    expect(beatViolations(beats)).toEqual([
      { code: 'field_empty', beatIndex: 3, field: 'purpose' },
    ]);
  });
});

describe('G-BEATS checkBeatsGuard', () => {
  it('G-BEATS 정상 비트 → null', () => {
    expect(checkBeatsGuard(makeBeats(4))).toBeNull();
  });

  it('G-BEATS BEATS_INVALID 위반 → details.violations', () => {
    expect(checkBeatsGuard(makeBeats(2))).toEqual({
      code: 'BEATS_INVALID',
      details: { violations: [{ code: 'count', actual: 2 }] },
    });
  });

  it('G-BEATS BEATS_INVALID 비트 버전 없음(null) → count actual 0', () => {
    expect(checkBeatsGuard(null)).toEqual({
      code: 'BEATS_INVALID',
      details: { violations: [{ code: 'count', actual: 0 }] },
    });
  });
});
