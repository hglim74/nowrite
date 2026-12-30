// 07 5.1~5.8 테이블 스키마 대조 통합 테스트(T-102, D-413). 컬럼은 명세 표를 직접 읽어 DB 카탈로그와 1:1로 비교한다.
import { describe, expect, it } from 'vitest';

import { type CatalogColumn, specColumn, withCatalog } from '../../helpers/db-catalog';
import { extractCodes, parseMarkdownTable, readSpecSection } from '../../helpers/spec-table';

const DATA_MODEL = 'spec/design/07-data-model.md';

// 07 5.x 절 번호 ↔ 테이블. 각 절의 첫 표가 컬럼 표다.
const TABLES = [
  { section: '5.1', table: 'users' },
  { section: '5.2', table: 'sessions' },
  { section: '5.3', table: 'projects' },
  { section: '5.4', table: 'project_settings_revisions' },
  { section: '5.5', table: 'documents' },
  { section: '5.6', table: 'document_versions' },
  { section: '5.7', table: 'document_chunks' },
  { section: '5.8', table: 'dictionary_entries' },
] as const;

// NFR-901: users·sessions를 뺀 도메인 테이블은 owner_id로 소유자를 가린다.
const OWNED_TABLES = TABLES.map(({ table }) => table).filter(
  (table) => table !== 'users' && table !== 'sessions',
);

// 컬럼 표 한 행(`컬럼|타입|NULL|기본값|설명`)을 펼친다. `start_offset`, `end_offset`처럼 한 행에 컬럼이 여럿일 수 있다.
const specColumns = (section: string): CatalogColumn[] =>
  parseMarkdownTable(readSpecSection(DATA_MODEL, `### ${section}`)).flatMap(
    ([nameCell = '', typeCell = '', nullableCell = '', defaultCell = '']) => {
      const names = extractCodes(nameCell);
      if (names.length === 0) throw new Error(`07 ${section} 컬럼 이름 칸이 비었음: ${nameCell}`);
      return names.map((name) => specColumn(name, typeCell, nullableCell, defaultCell));
    },
  );

const byName = <T extends { name: string }>(rows: readonly T[]): T[] =>
  [...rows].sort((a, b) => a.name.localeCompare(b.name));

describe('T-102 07 5.1~5.8 스키마 — 컬럼', () => {
  it.each(TABLES)(
    'NFR-901 07 $section $table 컬럼이 명세 표와 일치',
    async ({ section, table }) => {
      const expected = specColumns(section);
      const actual = await withCatalog((catalog) => catalog.listColumns(table));

      // 이름 집합 먼저 비교해 누락·추가 컬럼을 바로 보인다.
      expect(actual.map((column) => column.name).sort()).toEqual(
        expected.map((column) => column.name).sort(),
      );
      expect(byName(actual)).toEqual(byName(expected));
    },
  );

  it.each(OWNED_TABLES)(
    'NFR-901 %s → owner_id uuid NOT NULL, FK users(id) ON DELETE RESTRICT',
    async (table) => {
      const { columns, foreignKeys } = await withCatalog(async (catalog) => ({
        columns: await catalog.listColumns(table),
        foreignKeys: await catalog.listForeignKeys(table),
      }));

      expect(columns.find((column) => column.name === 'owner_id')).toMatchObject({
        dataType: 'uuid',
        isNullable: 'NO',
        columnDefault: null,
      });
      const ownerFks = foreignKeys.filter(
        (fk) => fk.columns.length === 1 && fk.columns[0] === 'owner_id',
      );
      expect(ownerFks).toEqual([
        expect.objectContaining({ refTable: 'users', refColumns: ['id'], deleteRule: 'RESTRICT' }),
      ]);
    },
  );
});
