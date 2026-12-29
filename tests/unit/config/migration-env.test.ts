import { describe, expect, it, vi } from 'vitest';

import { loadMigrationEnv, parseMigrationEnv } from '@/server/config/migration-env';

const VALID_URL = 'postgres://nowrite_owner:owner-secret@localhost:5432/nowrite';

const createFakeIo = () => {
  let output = '';
  const exit = vi.fn<(code: number) => void>();
  return {
    io: {
      exit,
      stderr: {
        write: (text: string) => {
          output += text;
          return true;
        },
      },
    },
    exit,
    output: () => output,
  };
};

describe('마이그레이션 env 로더(01 9장, D-279)', () => {
  it('D-174 T-005: DATABASE_MIGRATION_URL이 유효하면 값을 돌려준다', () => {
    const fake = createFakeIo();
    for (const url of [VALID_URL, 'postgresql://nowrite_owner@localhost/nowrite']) {
      expect(parseMigrationEnv({ DATABASE_MIGRATION_URL: url })).toEqual({
        ok: true,
        value: { DATABASE_MIGRATION_URL: url },
      });
      expect(loadMigrationEnv({ DATABASE_MIGRATION_URL: url }, fake.io)).toEqual({
        DATABASE_MIGRATION_URL: url,
      });
    }
    expect(fake.exit).not.toHaveBeenCalled();
    expect(fake.output()).toBe('');
  });

  it.each([
    ['없음', undefined],
    ['빈 문자열', ''],
  ])(
    "NFR-404 T-005: 값이 없거나 빈 문자열이면 이름과 '필수 값이 없습니다'만 출력하고 종료 코드 1 (%s)",
    (_label, value) => {
      const fake = createFakeIo();
      expect(() => loadMigrationEnv({ DATABASE_MIGRATION_URL: value }, fake.io)).toThrow();
      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(fake.output()).toBe(
        '[env] 환경 변수 검증 실패\n- DATABASE_MIGRATION_URL: 필수 값이 없습니다\n',
      );
    },
  );

  it('NFR-404 T-005: http:// 등 잘못된 프로토콜이면 실패하고 출력에 값이 없다', () => {
    for (const url of ['http://nowrite_owner:owner-secret@localhost:5432/nowrite', 'not-a-url']) {
      const fake = createFakeIo();
      expect(parseMigrationEnv({ DATABASE_MIGRATION_URL: url }).ok).toBe(false);
      expect(() => loadMigrationEnv({ DATABASE_MIGRATION_URL: url }, fake.io)).toThrow();
      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(fake.output()).toMatch(/^\[env\] 환경 변수 검증 실패\n- DATABASE_MIGRATION_URL: /);
      expect(fake.output()).not.toContain('owner-secret');
      expect(fake.output()).not.toContain(url);
    }
  });
});
