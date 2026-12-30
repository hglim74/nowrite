import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { toSnakeCase } from 'drizzle-orm/casing';
import { describe, expect, it } from 'vitest';

import {
  dictionaryEntries,
  documentChunks,
  documents,
  documentVersions,
  projects,
  projectSettingsRevisions,
  sessions,
  users,
} from '@/db/schema';

// Drizzle 정의 자체의 규칙을 본다. DB에 실제로 생긴 결과는 tests/integration/db/에서 대조한다(D-413).
// 컬럼 이름은 casing: 'snake_case'가 쿼리 때 바꾸므로 정의에는 camelCase로 남는다. pgTable 제약 콜백은 getTableConfig 때 실행되므로 단위 테스트에서도 정의 오류를 잡을 수 있다.
const TABLES: Record<string, PgTable> = {
  users,
  sessions,
  projects,
  project_settings_revisions: projectSettingsRevisions,
  documents,
  document_versions: documentVersions,
  document_chunks: documentChunks,
  dictionary_entries: dictionaryEntries,
};

// users·sessions를 뺀 도메인 테이블 6개(NFR-901)
const OWNED = Object.keys(TABLES).filter((name) => name !== 'users' && name !== 'sessions');

function foreignKeysOf(table: PgTable) {
  return getTableConfig(table).foreignKeys.map((fk) => {
    const ref = fk.reference();
    return {
      columns: ref.columns.map((c) => toSnakeCase(c.name)),
      foreignTable: getTableConfig(ref.foreignTable).name,
      foreignColumns: ref.foreignColumns.map((c) => toSnakeCase(c.name)),
      onDelete: fk.onDelete,
    };
  });
}

describe('T-102 Drizzle 스키마 정의', () => {
  it.each(Object.entries(TABLES))('T-102 테이블 이름 %s', (name, table) => {
    expect(getTableConfig(table).name).toBe(name);
  });

  it.each(OWNED)('NFR-901 %s.owner_id → users(id) ON DELETE RESTRICT', (name) => {
    const ownerFks = foreignKeysOf(TABLES[name]!).filter(
      (fk) => fk.columns.length === 1 && fk.columns[0] === 'owner_id',
    );
    expect(ownerFks).toEqual([
      {
        columns: ['owner_id'],
        foreignTable: 'users',
        foreignColumns: ['id'],
        onDelete: 'restrict',
      },
    ]);
    const ownerColumn = getTableConfig(TABLES[name]!).columns.find(
      (c) => toSnakeCase(c.name) === 'owner_id',
    );
    expect(ownerColumn?.notNull).toBe(true);
  });

  it('T-102 07 1.4 sessions.user_id만 CASCADE, 나머지 FK는 RESTRICT', () => {
    const fks = Object.values(TABLES).flatMap((table) =>
      foreignKeysOf(table).map((fk) => ({ table: getTableConfig(table).name, ...fk })),
    );
    const cascade = fks.filter((fk) => fk.onDelete === 'cascade');
    expect(cascade).toEqual([
      {
        table: 'sessions',
        columns: ['user_id'],
        foreignTable: 'users',
        foreignColumns: ['id'],
        onDelete: 'cascade',
      },
    ]);
    expect(fks.filter((fk) => fk.onDelete !== 'cascade').map((fk) => fk.onDelete)).toEqual(
      fks.filter((fk) => fk.onDelete !== 'cascade').map(() => 'restrict'),
    );
  });

  it.each(Object.entries(TABLES))(
    'T-102 07 5장 %s 제약·인덱스 이름은 테이블 이름으로 시작',
    (name, table) => {
      const config = getTableConfig(table);
      const checkNames = config.checks.map((c) => c.name);
      const names = [
        ...checkNames,
        ...config.indexes.map((i) => i.config.name),
        ...config.uniqueConstraints.map((u) => u.name),
        ...config.foreignKeys.filter((fk) => fk.reference().name).map((fk) => fk.getName()),
      ];
      for (const n of names) expect(n).toMatch(new RegExp(`^${name}_`));
      // CHECK 이름 규칙 <table>_<요약>_ck(D-412·D-424)
      for (const n of checkNames) expect(n).toMatch(/_ck$/);
    },
  );
});
