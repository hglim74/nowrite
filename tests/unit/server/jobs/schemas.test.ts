// J-02 쿼리·커서 스키마(08 1.6·3.7, D-111, T-109).
import { describe, expect, it } from 'vitest';

import {
  decodeJobsCursor,
  encodeJobsCursor,
  JOBS_PAGE_LIMIT_DEFAULT,
  listJobsQuerySchema,
} from '@/server/jobs/schemas';

const ID = '01900000-0000-7000-8000-000000000001';

describe('J-02 쿼리 스키마', () => {
  it('J-02 08 1.6 커서는 (created_at, id) 왕복, 변조 문자열은 null', () => {
    const cursor = { createdAt: new Date('2027-01-01T00:00:00.123Z'), id: ID };
    expect(decodeJobsCursor(encodeJobsCursor(cursor))).toEqual(cursor);
    expect(decodeJobsCursor('not-a-cursor')).toBeNull();
    expect(decodeJobsCursor(Buffer.from('["x","y"]').toString('base64url'))).toBeNull();
  });

  it('J-02 기본 limit 50, active·type 파싱', () => {
    expect(listJobsQuerySchema.parse({})).toEqual({ limit: JOBS_PAGE_LIMIT_DEFAULT });
    expect(
      listJobsQuerySchema.parse({ active: 'true', type: 'document_generation,copyright_check' }),
    ).toEqual({ active: true, type: ['document_generation', 'copyright_check'], limit: 50 });
  });

  it('J-02 400 VALIDATION_ERROR: limit 0·101, 모르는 type, 변조 cursor, 모르는 키', () => {
    for (const query of [
      { limit: '0' },
      { limit: '101' },
      { type: 'nope' },
      { cursor: 'garbage' },
      { active: 'yes' },
      { extra: '1' },
    ]) {
      expect(listJobsQuerySchema.safeParse(query).success).toBe(false);
    }
  });
});
