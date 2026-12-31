// no-unscoped-select 규칙 회귀 테스트(T-108 완료 조건 ②, 14 9.3-3, D-473).
// `pnpm lint`와 같은 `eslint.config.mjs`(타입 정보 포함)로 위반 예제 폴더를 검사해 헬퍼 없는 조회가 잡히는지 확인한다.
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

import nowrite from '../../../eslint-rules/index.mjs';

const fixtureDir = 'tests/fixtures/eslint/owner-scope';
const ruleId = 'nowrite/no-unscoped-select';

let counts: Map<string, number>;

const countOf = (file: string) => counts.get(file) ?? 0;

beforeAll(async () => {
  // 픽스처는 globalIgnores에 있고 규칙 적용 범위(src·worker·scripts) 밖이라 ignore를 끄고 규칙을 덧붙인다.
  const eslint = new ESLint({
    overrideConfigFile: 'eslint.config.mjs',
    ignore: false,
    overrideConfig: {
      files: [`${fixtureDir}/**/*.ts`],
      plugins: { nowrite },
      rules: { [ruleId]: 'error' },
    },
  });
  const results = await eslint.lintFiles([`${fixtureDir}/*.ts`]);
  counts = new Map(
    results.map((r) => [
      r.filePath.slice(r.filePath.indexOf(fixtureDir) + fixtureDir.length + 1),
      r.messages.filter((m) => m.ruleId === ruleId).length,
    ]),
  );
}, 120_000);

describe('T-108② NFR-409 no-unscoped-select 규칙(01 7.7·7.8)', () => {
  it('T-108② NFR-409 no-unscoped-select: 헬퍼 없는 db.select()를 오류로 잡는다', () => {
    expect(countOf('bad-select.ts')).toBe(1);
  });

  it('T-108② NFR-409 no-unscoped-select: 트랜잭션의 tx.selectDistinct()를 오류로 잡는다', () => {
    expect(countOf('bad-tx.ts')).toBe(1);
  });

  it('T-108② NFR-409 no-unscoped-select: db·tx가 아닌 이름의 Drizzle 인스턴스도 타입으로 잡는다', () => {
    expect(countOf('bad-alias.ts')).toBe(1);
  });

  it('T-108② NFR-409 no-unscoped-select: 관계형 쿼리 db.query.<table>.findMany()를 오류로 잡는다', () => {
    expect(countOf('bad-relational.ts')).toBe(1);
  });

  it('T-108② NFR-409 no-unscoped-select: db.$count()를 오류로 잡는다', () => {
    expect(countOf('bad-count.ts')).toBe(1);
  });

  it('T-108② NFR-409 no-unscoped-select: scoped()·findOwned() 경유 조회는 허용한다', () => {
    expect(counts.has('ok-scoped.ts')).toBe(true);
    expect(countOf('ok-scoped.ts')).toBe(0);
  });

  it('T-108② NFR-409 no-unscoped-select: Drizzle DB가 아닌 객체의 select·findMany는 오탐하지 않는다', () => {
    expect(counts.has('ok-non-db.ts')).toBe(true);
    expect(countOf('ok-non-db.ts')).toBe(0);
  });
});
