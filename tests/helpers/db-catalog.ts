// DB 카탈로그 조회와 07 5.x 컬럼 표 정규화 테스트 헬퍼(T-102, D-413).
// 조회 함수는 fork별 복제 DB(14 2.2)에 owner 계정으로 붙는다. 정규화·파싱 함수는 순수 함수라 unit 프로젝트에서도 쓴다.
import { Client } from 'pg';

import { workerDbName } from './integration-global';
import { testWorkerId } from './redis';
import { appUrlFor, ownerUrlFor } from './test-env';

export interface CatalogColumn {
  name: string;
  dataType: string;
  udtName: string;
  // `format_type()` 결과. `vector(384)`처럼 typmod까지 보인다.
  formatType: string;
  isNullable: 'YES' | 'NO';
  columnDefault: string | null;
}

export interface CatalogCheck {
  name: string;
  // `pg_get_constraintdef()` 결과. 예 `CHECK ((settings_rev >= 1))`
  definition: string;
}

export interface CatalogIndex {
  name: string;
  definition: string;
}

export interface CatalogForeignKey {
  name: string;
  columns: string[];
  refTable: string;
  refColumns: string[];
  deleteRule: string;
}

export interface Catalog {
  listColumns(table: string): Promise<CatalogColumn[]>;
  listChecks(table: string): Promise<CatalogCheck[]>;
  listIndexes(table: string): Promise<CatalogIndex[]>;
  listForeignKeys(table: string): Promise<CatalogForeignKey[]>;
}

const COLUMNS_SQL = `
  select c.column_name as name, c.data_type as "dataType", c.udt_name as "udtName",
         format_type(a.atttypid, a.atttypmod) as "formatType",
         c.is_nullable as "isNullable", c.column_default as "columnDefault"
  from information_schema.columns c
  join pg_attribute a
    on a.attrelid = format('%I.%I', c.table_schema, c.table_name)::regclass
   and a.attname = c.column_name
  where c.table_schema = 'public' and c.table_name = $1
  order by c.ordinal_position`;

// NOT NULL 자동 제약(PG 18부터 table_constraints에 CHECK로 보임)은 pg_constraint.contype = 'c'로 걸러 낸다.
const CHECKS_SQL = `
  select tc.constraint_name as name, pg_get_constraintdef(pc.oid) as definition
  from information_schema.table_constraints tc
  join information_schema.check_constraints cc
    on cc.constraint_schema = tc.constraint_schema and cc.constraint_name = tc.constraint_name
  join pg_constraint pc
    on pc.conname = tc.constraint_name
   and pc.conrelid = format('%I.%I', tc.table_schema, tc.table_name)::regclass
  where tc.table_schema = 'public' and tc.table_name = $1
    and tc.constraint_type = 'CHECK' and pc.contype = 'c'
  order by tc.constraint_name`;

const INDEXES_SQL = `
  select indexname as name, indexdef as definition
  from pg_indexes
  where schemaname = 'public' and tablename = $1
  order by indexname`;

// 복합 FK는 참조 쪽 열을 position_in_unique_constraint로 맞춰 순서를 지킨다.
const FOREIGN_KEYS_SQL = `
  select rc.constraint_name as name, rc.delete_rule as "deleteRule",
         ref.table_name as "refTable",
         array_agg(fk.column_name::text order by fk.ordinal_position) as columns,
         array_agg(ref.column_name::text order by fk.ordinal_position) as "refColumns"
  from information_schema.referential_constraints rc
  join information_schema.key_column_usage fk
    on fk.constraint_schema = rc.constraint_schema and fk.constraint_name = rc.constraint_name
  join information_schema.key_column_usage ref
    on ref.constraint_schema = rc.unique_constraint_schema
   and ref.constraint_name = rc.unique_constraint_name
   and ref.ordinal_position = fk.position_in_unique_constraint
  where fk.table_schema = 'public' and fk.table_name = $1
  group by rc.constraint_name, rc.delete_rule, ref.table_name
  order by rc.constraint_name`;

const createCatalog = (client: Client): Catalog => {
  const query =
    <T extends object>(sql: string) =>
    async (table: string): Promise<T[]> =>
      (await client.query<T>(sql, [table])).rows;
  return {
    listColumns: query<CatalogColumn>(COLUMNS_SQL),
    listChecks: query<CatalogCheck>(CHECKS_SQL),
    listIndexes: query<CatalogIndex>(INDEXES_SQL),
    listForeignKeys: query<CatalogForeignKey>(FOREIGN_KEYS_SQL),
  };
};

// 현재 fork의 복제 DB에 owner 계정으로 붙어 fn을 실행하고 연결을 닫는다.
export async function withCatalog<T>(fn: (catalog: Catalog) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: ownerUrlFor(workerDbName(testWorkerId())) });
  await client.connect();
  try {
    return await fn(createCatalog(client));
  } finally {
    await client.end();
  }
}

// 현재 fork의 복제 DB에 붙어 트랜잭션 안에서 fn을 실행하고 항상 ROLLBACK한다. 기본은 owner 계정이고,
// 트리거 검사(T-105)처럼 앱 권한으로 확인할 때는 `{ role: 'app' }`으로 `nowrite_app`에 붙는다.
// 제약 위반 확인용이라 행을 남기지 않는다. 오류가 난 문장 뒤에는 같은 트랜잭션을 더 쓸 수 없다(SAVEPOINT로 되돌리면 이어 쓸 수 있다).
export async function withRollback<T>(
  fn: (client: Client) => Promise<T>,
  { role = 'owner' }: { role?: 'owner' | 'app' } = {},
): Promise<T> {
  const dbName = workerDbName(testWorkerId());
  const client = new Client({
    connectionString: role === 'app' ? appUrlFor(dbName) : ownerUrlFor(dbName),
  });
  await client.connect();
  try {
    await client.query('begin');
    return await fn(client);
  } finally {
    await client.query('rollback').catch(() => undefined);
    await client.end();
  }
}

// ---- 07 표 기호 정규화(순수 함수) ----

export interface ColumnTypeSpec {
  dataType: string;
  udtName: string;
  formatType: string;
}

const BUILTIN_TYPES: Readonly<Record<string, ColumnTypeSpec>> = {
  uuid: { dataType: 'uuid', udtName: 'uuid', formatType: 'uuid' },
  text: { dataType: 'text', udtName: 'text', formatType: 'text' },
  'text[]': { dataType: 'ARRAY', udtName: '_text', formatType: 'text[]' },
  smallint: { dataType: 'smallint', udtName: 'int2', formatType: 'smallint' },
  integer: { dataType: 'integer', udtName: 'int4', formatType: 'integer' },
  'integer[]': { dataType: 'ARRAY', udtName: '_int4', formatType: 'integer[]' },
  bigint: { dataType: 'bigint', udtName: 'int8', formatType: 'bigint' },
  boolean: { dataType: 'boolean', udtName: 'bool', formatType: 'boolean' },
  jsonb: { dataType: 'jsonb', udtName: 'jsonb', formatType: 'jsonb' },
  inet: { dataType: 'inet', udtName: 'inet', formatType: 'inet' },
  timestamptz: {
    dataType: 'timestamp with time zone',
    udtName: 'timestamptz',
    formatType: 'timestamp with time zone',
  },
};

const VECTOR = /^vector\(\d+\)$/;
const IDENTIFIER = /^[a-z][a-z0-9_]*$/;

const stripCode = (cell: string): string =>
  cell
    .trim()
    .replace(/^`(.*)`$/, '$1')
    .trim();

// 07 표 "타입" 칸 → information_schema 표현. 내장 타입이 아닌 식별자는 pgEnum으로 본다(07 4장).
export function normalizeSpecType(cell: string): ColumnTypeSpec {
  const type = stripCode(cell);
  const builtin = BUILTIN_TYPES[type];
  if (builtin !== undefined) return builtin;
  if (VECTOR.test(type)) return { dataType: 'USER-DEFINED', udtName: 'vector', formatType: type };
  if (IDENTIFIER.test(type)) return { dataType: 'USER-DEFINED', udtName: type, formatType: type };
  throw new Error(`[db-catalog] 알 수 없는 명세 타입: ${cell}`);
}

// 07 표 "NULL" 칸(Y/N) → information_schema.columns.is_nullable.
export function normalizeSpecNullable(cell: string): 'YES' | 'NO' {
  const value = stripCode(cell);
  if (value === 'Y') return 'YES';
  if (value === 'N') return 'NO';
  throw new Error(`[db-catalog] 알 수 없는 NULL 표기: ${cell}`);
}

// DB 기본값이 없는 표기. `(앱)`은 앱이 값을 만든다는 뜻이다(07 1.1).
const NO_DEFAULT = new Set(['', '(앱)', '—', '-', 'null']);
const NUMBER = /^-?\d+(\.\d+)?$/;
const QUOTED = /^'.*'$/s;

// PG jsonb 출력은 객체 키를 UTF-8 바이트 길이 → 바이트 순으로 정렬하고 `", "`·`": "`로 구분한다(D-549).
const compareJsonbKeys = (a: string, b: string): number => {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length - right.length || Buffer.compare(left, right);
};

const formatJsonb = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(formatJsonb).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => compareJsonbKeys(a, b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}: ${formatJsonb(item)}`).join(', ')}}`;
  }
  return JSON.stringify(value);
};

// `'{"a":1}'` 같은 SQL 따옴표 리터럴을 PG jsonb 출력 형식의 따옴표 리터럴로 바꾼다. 리터럴 안 `''`는 작은따옴표 하나다.
const toPgJsonbLiteral = (quoted: string): string => {
  const json: unknown = JSON.parse(quoted.slice(1, -1).replaceAll("''", "'"));
  return `'${formatJsonb(json).replaceAll("'", "''")}'`;
};

// 07 표 "기본값" 칸 → information_schema.columns.column_default. 타입 칸은 리터럴 캐스트를 정하는 데 쓴다.
export function normalizeSpecDefault(cell: string, typeCell: string): string | null {
  const value = stripCode(cell);
  if (NO_DEFAULT.has(value)) return null;
  if (value === 'now()' || value === 'true' || value === 'false' || NUMBER.test(value))
    return value;
  if (QUOTED.test(value)) {
    const { formatType } = normalizeSpecType(typeCell);
    if (formatType === 'jsonb') return `${toPgJsonbLiteral(value)}::jsonb`;
    return `${value}::${formatType}`;
  }
  throw new Error(`[db-catalog] 알 수 없는 기본값 표기: ${cell}`);
}

// 07 표 한 행을 카탈로그 컬럼과 비교할 수 있는 모양으로 바꾼다. 컬럼 이름은 호출자가 extractCodes로 펼친다.
export function specColumn(
  name: string,
  typeCell: string,
  nullableCell: string,
  defaultCell: string,
): CatalogColumn {
  return {
    name,
    ...normalizeSpecType(typeCell),
    isNullable: normalizeSpecNullable(nullableCell),
    columnDefault: normalizeSpecDefault(defaultCell, typeCell),
  };
}

export interface ParsedIndex {
  name: string;
  unique: boolean;
  method: string;
  // 괄호 안 그대로. 예 `normalized_name gin_trgm_ops`, `updated_at DESC`
  columns: string[];
  // `WITH (m='16', ef_construction='64')` 같은 저장 옵션. 없으면 null.
  with: string | null;
  // 부분 인덱스 조건을 normalizeCheckDef로 맞춘 값. 예 `status <> 'discarded'`. 없으면 null.
  where: string | null;
  // `INCLUDE (…)` 열. INCLUDE가 있을 때만 키가 생긴다(D-549).
  include?: string[];
}

const INDEX_DEF =
  /^CREATE (UNIQUE )?INDEX (\S+) ON (?:\S+) USING (\w+) \((.*?)\)(?: INCLUDE \((.*?)\))?(?: WITH \((.*?)\))?(?: WHERE (.*))?$/;

// pg_indexes.indexdef 한 줄을 이름·유일·방식·열·INCLUDE·옵션·부분 조건으로 나눈다. 식 인덱스(괄호 중첩)는 07 5.x에 없어 다루지 않는다.
export function parseIndexDef(definition: string): ParsedIndex {
  const match = INDEX_DEF.exec(definition);
  if (match === null) throw new Error(`[db-catalog] 인덱스 정의를 해석하지 못함: ${definition}`);
  const [, unique, name = '', method = '', columns = '', include, options, where] = match;
  const splitColumns = (list: string): string[] => list.split(',').map((column) => column.trim());
  return {
    name,
    unique: unique !== undefined,
    method,
    columns: splitColumns(columns),
    with: options ?? null,
    where: where === undefined ? null : normalizeCheckDef(where),
    ...(include === undefined ? {} : { include: splitColumns(include) }),
  };
}

// 따옴표 밖의 `::type`·`::type[]` 캐스트. enum 리터럴(`'approved'::document_status`)과 `'…'::text`를 지운다.
const CAST = /::[a-z_][a-z0-9_]*(\[\])?/g;

// pg_get_constraintdef() 결과와 기대 식을 비교할 수 있게 맞춘다(D-413).
// `CHECK` 접두어·괄호·캐스트를 지우고 공백을 하나로 줄인다(괄호가 빠지며 생긴 쉼표 앞 공백도 지운다). 문자열 리터럴 안은 건드리지 않는다.
export function normalizeCheckDef(definition: string): string {
  return definition
    .trim()
    .replace(/^CHECK\s*/, '')
    .split("'")
    .map((part, i) => (i % 2 === 1 ? part : part.replace(CAST, '').replace(/[()]/g, ' ')))
    .join("'")
    .replace(/\s+/g, ' ')
    .replace(/ ,/g, ',')
    .trim();
}
