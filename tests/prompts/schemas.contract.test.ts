import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { DOCUMENT_TYPES } from '@/db/schema/enums';
import {
  JSON_OUTPUT_SCHEMA_NAMES,
  OUTPUT_SCHEMA_DEFS,
  OUTPUT_SCHEMA_NAMES,
  OUTPUT_SCHEMAS,
} from '@/server/llm';
import * as outputSchemas from '@/server/llm/output-schemas';

import { parseMarkdownTable, readSpecSection } from '../helpers/spec-table';

const SPEC = 'spec/design/10-prompts-templates.md';
const SCHEMA_DIR = fileURLToPath(new URL('../../src/server/llm/output-schemas/', import.meta.url));

type JsonSchema = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonSchema =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// $defs까지 포함해 JSON Schema 안의 모든 객체 스키마를 경로와 함께 모은다
const collectObjectSchemas = (
  node: unknown,
  path = '#',
): { path: string; schema: JsonSchema }[] => {
  if (Array.isArray(node))
    return node.flatMap((item, i) => collectObjectSchemas(item, `${path}/${String(i)}`));
  if (!isRecord(node)) return [];
  const self = node.type === 'object' ? [{ path, schema: node }] : [];
  return [
    ...self,
    ...Object.entries(node).flatMap(([key, child]) =>
      collectObjectSchemas(child, `${path}/${key}`),
    ),
  ];
};

const expectClosedObjects = (jsonSchema: JsonSchema) => {
  const objects = collectObjectSchemas(jsonSchema);
  expect(objects.length).toBeGreaterThan(0);
  for (const { path, schema } of objects) {
    const keys = Object.keys(isRecord(schema.properties) ? schema.properties : {});
    expect(schema.additionalProperties, `${path} additionalProperties`).toBe(false);
    expect(
      [...((schema.required as string[] | undefined) ?? [])].sort(),
      `${path} required`,
    ).toEqual([...keys].sort());
  }
};

const lastPropertyKey = (jsonSchema: JsonSchema): string | undefined =>
  Object.keys(isRecord(jsonSchema.properties) ? jsonSchema.properties : {}).at(-1);

// 10 1.2 표의 코드 이름 칸(`a` / `b`)과 출력 스키마 칸의 첫 스키마 이름. "같음"은 윗행 스키마다
const catalogRows = () => {
  let previous: string | null = null;
  return parseMarkdownTable(readSpecSection(SPEC, '### 1.2')).map((cells) => {
    const cell = cells[6] ?? '';
    const schema = cell === '같음' ? previous : (/`([A-Za-z]+Output)`/.exec(cell)?.[1] ?? null);
    previous = schema;
    return { codes: [...(cells[1] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''), schema };
  });
};

describe('출력 스키마 계약(14 3.3①, 10 1.4.2)', () => {
  it('14 3.3①: 10장 zod 블록의 출력 스키마 12종을 모두 내보낸다', () => {
    const spec = readFileSync(fileURLToPath(new URL(`../../${SPEC}`, import.meta.url)), 'utf8');
    const specNames = new Set(
      [...spec.matchAll(/export const (\w+Output) = z\.object/g)].map((m) => m[1]),
    );
    expect([...specNames].sort()).toEqual([...OUTPUT_SCHEMA_NAMES].sort());
    for (const name of OUTPUT_SCHEMA_NAMES) {
      expect(outputSchemas[name]).toBe(OUTPUT_SCHEMA_DEFS[name].schema);
    }
  });

  it('14 3.3①: 프롬프트 코드 → 스키마 표가 10 1.2 카탈로그와 같다(P-CR-WS 제외)', () => {
    const expected: Record<string, string> = {};
    for (const { codes, schema } of catalogRows()) {
      if (schema === null) {
        expect(codes).toEqual(['copyright.web_search']);
        continue;
      }
      for (const code of codes) {
        if (code === 'document.{docType}') {
          for (const docType of DOCUMENT_TYPES) expected[`document.${docType}`] = schema;
        } else {
          expected[code] = schema;
        }
      }
    }
    expect({ ...OUTPUT_SCHEMAS }).toEqual(expected);
  });

  it('14 3.3①: 출력 종류가 10 1.2의 T/J와 같고 JSON 스키마는 10종이다', () => {
    expect(JSON_OUTPUT_SCHEMA_NAMES).toHaveLength(10);
    const textSchemas = OUTPUT_SCHEMA_NAMES.filter(
      (n) => OUTPUT_SCHEMA_DEFS[n].outputKind === 'text',
    );
    expect(textSchemas.sort()).toEqual(['BodyTextOutput', 'DocumentTextOutput']);
  });

  it.each(JSON_OUTPUT_SCHEMA_NAMES)(
    '14 3.3①: %s는 zodOutputFormat 변환에 성공하고 모든 객체가 닫혀 있으며 필드가 전부 required다',
    (name) => {
      const format = zodOutputFormat(OUTPUT_SCHEMA_DEFS[name].schema as never);
      expect(format.type).toBe('json_schema');
      expectClosedObjects(format.schema);
    },
  );

  it.each(OUTPUT_SCHEMA_NAMES)('10 1.4.2: %s의 마지막 필드는 notes다', (name) => {
    expect(lastPropertyKey(z.toJSONSchema(OUTPUT_SCHEMA_DEFS[name].schema))).toBe('notes');
  });

  it.each(OUTPUT_SCHEMA_NAMES)('D-140: %s는 zod 단계에서 strict라 추가 필드를 거부한다', (name) => {
    expectClosedObjects(z.toJSONSchema(OUTPUT_SCHEMA_DEFS[name].schema));
  });

  it('D-140: output-schemas 소스에 .optional()·느슨한 z.object가 0건이다', () => {
    const files = readdirSync(SCHEMA_DIR).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThanOrEqual(8);
    for (const file of files) {
      const source = readFileSync(`${SCHEMA_DIR}${file}`, 'utf8');
      expect(source, file).not.toMatch(
        /\.optional\(|\.partial\(|z\.object\(|\.passthrough\(|\.loose\(/,
      );
    }
  });

  it('14 3.3①: 범위 제약은 API 스키마에서 빠져도 클라이언트 safeParse가 잡는다', () => {
    const { schema } = OUTPUT_SCHEMA_DEFS.BeatsOutput;
    const beat = {
      title: '',
      purpose: '재회',
      characters: ['서하'],
      summary: '두 사람이 다시 만난다.',
      location: '',
      timeHint: '',
      targetChars: 299,
      foreshadowing: { plant: [], resolve: [] },
    };
    const result = schema.safeParse({ beats: [beat, beat, beat], notes: [] });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['beats', 0, 'targetChars']);
  });
});
