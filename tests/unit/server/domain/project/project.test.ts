// 프로젝트 도메인 순수 함수(03 FR-102~104, 07 5.4, 08 1.6, T-203).
import { describe, expect, it } from 'vitest';

import { nextActionOf } from '@/server/domain/document';
import {
  decodeProjectsCursor,
  encodeProjectsCursor,
  gateLabelOf,
} from '@/server/domain/project/service';
import { defaultProjectTitle, kstMonthStart, projectInputHash } from '@/server/domain/project';
import {
  allowedCharRange,
  createProjectBodySchema,
  dedupeIgnoringCase,
} from '@/server/domain/project/schemas';
import { canonicalJson } from '@/lib/canonical-json';

describe('canonicalJson(RFC 8785)', () => {
  it('FR-103 D-101: 객체 키는 정렬하고 배열 순서·유니코드 문자열은 그대로 둔다', () => {
    expect(canonicalJson({ b: [2, 1], a: '회귀', c: { z: null, y: true } })).toBe(
      '{"a":"회귀","b":[2,1],"c":{"y":true,"z":null}}',
    );
  });

  it('FR-103: 유한하지 않은 숫자는 직렬화하지 않는다', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(TypeError);
  });
});

describe('projectInputHash(07 5.4)', () => {
  it('FR-103 D-101: 필드 순서와 무관하게 같은 입력이면 같은 SHA-256, 값이 바뀌면 다르다', () => {
    const base = { title: 'a', keywords: ['k'], forbiddenElements: [], ideaMemo: '' };
    const hash = projectInputHash(base);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      projectInputHash({ ideaMemo: '', forbiddenElements: [], keywords: ['k'], title: 'a' }),
    ).toBe(hash);
    expect(projectInputHash({ ...base, keywords: ['k2'] })).not.toBe(hash);
  });
});

describe('프로젝트 입력 스키마(03 FR-102)', () => {
  it('AC-102-3: 대소문자 무시 중복은 먼저 입력한 것만 남긴다', () => {
    expect(dedupeIgnoringCase(['Abc', 'abc', 'B'])).toEqual(['Abc', 'B']);
  });

  it('AC-102-7 D-57: 허용 분량 범위는 ⌈min×(100−t)/100⌉~⌊max×(100+t)/100⌋', () => {
    expect(allowedCharRange(5000, 6000, 10)).toEqual({ min: 4500, max: 6600 });
    expect(allowedCharRange(1001, 1001, 30)).toEqual({ min: 701, max: 1301 });
  });

  it('AC-102-5: 제목 미정 기본값은 KST 날짜다', () => {
    expect(defaultProjectTitle(Date.UTC(2026, 11, 28, 14, 59))).toBe('제목 미정 2026-12-28');
    expect(defaultProjectTitle(Date.UTC(2026, 11, 28, 15, 0))).toBe('제목 미정 2026-12-29');
  });

  it('FR-102 VALIDATION_ERROR: 키워드 칩은 trim·NFC 뒤 빈 값이면 거부한다', () => {
    const result = createProjectBodySchema.safeParse({
      genreTemplate: 'fantasy',
      keywords: ['  '],
    });
    expect(result.success).toBe(false);
  });
});

describe('P-02 커서·카드(08 1.6, 03 FR-104)', () => {
  it('FR-104: 커서는 왕복 변환되고 형식이 틀리면 null', () => {
    const cursor = {
      updatedAt: new Date('2027-01-01T00:00:00.123Z'),
      id: '01a2ce2e-ee30-7f6a-bf29-26f5ff6e0bbc',
    };
    expect(decodeProjectsCursor(encodeProjectsCursor(cursor))).toEqual(cursor);
    for (const bad of [
      'abc',
      Buffer.from('[1,2]').toString('base64url'),
      Buffer.from('["x","y"]').toString('base64url'),
    ]) {
      expect(decodeProjectsCursor(bad), bad).toBeNull();
    }
  });

  it('FR-104: 게이트 라벨은 6종 승인이면 writable, 아니면 확정·진행 회차 여부로 paused/planning', () => {
    expect(
      gateLabelOf({ approvedDocumentCount: 6, lockedCount: 0, inProgressEpisodeCount: 0 }),
    ).toBe('writable');
    expect(
      gateLabelOf({ approvedDocumentCount: 5, lockedCount: 1, inProgressEpisodeCount: 0 }),
    ).toBe('paused');
    expect(
      gateLabelOf({ approvedDocumentCount: 5, lockedCount: 0, inProgressEpisodeCount: 1 }),
    ).toBe('paused');
    expect(
      gateLabelOf({ approvedDocumentCount: 0, lockedCount: 0, inProgressEpisodeCount: 0 }),
    ).toBe('planning');
  });

  it('FR-104: 이번 달 시작은 KST 1일 00:00(UTC 전날 15:00)', () => {
    expect(kstMonthStart(Date.UTC(2026, 11, 31, 15, 30)).toISOString()).toBe(
      '2026-12-31T15:00:00.000Z',
    );
  });
});

describe('문서 다음 행동(03 FR-150)', () => {
  it('FR-150: 활성 작업·검사 중이면 wait_check, draft는 버전 유무로 generate/submit', () => {
    expect(nextActionOf('draft', false, false)).toBe('generate');
    expect(nextActionOf('draft', true, false)).toBe('submit');
    expect(nextActionOf('draft', false, true)).toBe('wait_check');
    expect(nextActionOf('copyright_check', true, false)).toBe('wait_check');
    expect(nextActionOf('in_review', true, false)).toBe('review');
    expect(nextActionOf('blocked', true, false)).toBe('resolve_block');
    expect(nextActionOf('stale', true, false)).toBe('resolve_stale');
    expect(nextActionOf('approved', true, false)).toBe('none');
  });
});
