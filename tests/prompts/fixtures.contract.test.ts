// 14 3.3②: 출력 스키마별 정상·위반 픽스처 계약(14 3.2 "스키마당 최소 개수", 10 1.4·1.5).
import { describe, expect, it } from 'vitest';

import {
  OUTPUT_SCHEMA_DEFS,
  OUTPUT_SCHEMAS,
  zodIssuesToViolations,
  BeatsOutput,
} from '@/server/llm/output-schemas';
import { PROMPT_VERSION } from '@/server/llm/prompts';

import {
  checkFixtureOutput,
  listContractFixtureDirs,
  loadContractFixtures,
} from '../helpers/contract-fixtures';

const fixtures = loadContractFixtures();
const valid = fixtures.filter((f) => f.kind === 'valid');
const invalid = fixtures.filter((f) => f.kind === 'invalid');
const label = (f: { promptCode: string; name: string }) => `${f.promptCode}/${f.name}`;

// 10 1.4.2 Notes 주석: 합계 300자 이하는 도메인 검증
const NOTES_TOTAL_MAX_CHARS = 300;
const notesOf = (value: unknown): string[] => {
  const notes = (value as { notes?: unknown } | null)?.notes;
  return Array.isArray(notes) ? (notes as string[]) : [];
};

const PROMPT_VERSION_FORMAT = /^(\d{8})\.(\d+)$/;
const versionKey = (v: string): [number, number] => {
  const m = PROMPT_VERSION_FORMAT.exec(v);
  return [Number(m?.[1]), Number(m?.[2])];
};

describe('출력 스키마 정상·위반 픽스처(14 3.3②, 14 3.2)', () => {
  it('14 3.3②: 픽스처 디렉터리 집합이 OUTPUT_SCHEMAS 프롬프트 코드 집합과 같다', () => {
    expect(listContractFixtureDirs()).toEqual(Object.keys(OUTPUT_SCHEMAS).sort());
  });

  it('14 3.3②: 프롬프트 코드마다 정상 1개 이상·위반 1개 이상이 있다', () => {
    const counts = Object.keys(OUTPUT_SCHEMAS).map((code) => ({
      code,
      valid: valid.filter((f) => f.promptCode === code).length,
      invalid: invalid.filter((f) => f.promptCode === code).length,
    }));
    for (const c of counts) {
      expect(c.valid, `${c.code} 정상`).toBeGreaterThanOrEqual(1);
      expect(c.invalid, `${c.code} 위반`).toBeGreaterThanOrEqual(1);
    }
  });

  it('14 3.3②: 출력 스키마 12종 모두 정상·위반 픽스처로 덮인다', () => {
    const covered = (kind: 'valid' | 'invalid') =>
      new Set(fixtures.filter((f) => f.kind === kind).map((f) => OUTPUT_SCHEMAS[f.promptCode]));
    const names = Object.keys(OUTPUT_SCHEMA_DEFS).sort();
    expect([...covered('valid')].sort()).toEqual(names);
    expect([...covered('invalid')].sort()).toEqual(names);
  });

  it('14 3.2: 정상 픽스처는 expectedError가 null이고 위반 픽스처는 값이 있다', () => {
    for (const f of valid) expect(f.fixture.expectedError, label(f)).toBeNull();
    for (const f of invalid) expect(f.fixture.expectedError, label(f)).not.toBeNull();
  });

  it('14 3.2: promptVersion은 PROMPT_VERSION 형식이고 현재 버전보다 크지 않다', () => {
    const current = versionKey(PROMPT_VERSION);
    for (const f of fixtures) {
      expect(f.fixture.promptVersion, label(f)).toMatch(PROMPT_VERSION_FORMAT);
      const [date, n] = versionKey(f.fixture.promptVersion);
      expect(date * 1_000 + n, label(f)).toBeLessThanOrEqual(current[0] * 1_000 + current[1]);
    }
  });

  it.each(valid.map((f) => [label(f), f] as const))(
    '14 3.3②: 정상 픽스처 %s가 스키마·도메인 검증을 통과한다',
    (_name, f) => {
      const schemaName = OUTPUT_SCHEMAS[f.promptCode];
      expect(schemaName).toBeDefined();
      if (schemaName === undefined) return;
      expect(f.fixture.stopReason).toBe('end_turn');

      const checked = checkFixtureOutput(schemaName, f.fixture);
      expect(checked.result).toMatchObject({ ok: true });
      expect(checked.preamble).toBe('');
      expect(checked.strayNoteLines).toEqual([]);
      if (!checked.result.ok) return;

      const notes = notesOf(checked.result.value);
      expect(notes.join('').length).toBeLessThanOrEqual(NOTES_TOTAL_MAX_CHARS);
      // JSON 출력은 parsed = text를 파싱한 값, 텍스트 출력은 parsed = null(14 3.2 형식)
      if (OUTPUT_SCHEMA_DEFS[schemaName].outputKind === 'json') {
        expect(f.fixture.parsed).toEqual(JSON.parse(f.fixture.text));
      } else {
        expect(f.fixture.parsed).toBeNull();
      }
    },
  );

  it.each(invalid.map((f) => [label(f), f] as const))(
    '14 3.3②: 위반 픽스처 %s가 expectedError와 같은 위반으로 실패한다',
    (_name, f) => {
      const schemaName = OUTPUT_SCHEMAS[f.promptCode];
      expect(schemaName).toBeDefined();
      if (schemaName === undefined) return;
      expect(f.fixture.parsed ?? null).toBeNull();

      const checked = checkFixtureOutput(schemaName, f.fixture);
      expect(checked.result.ok).toBe(false);
      if (checked.result.ok) return;
      const [first] = checked.result.error;
      expect({ code: first?.code, path: first?.path ?? null }).toEqual(f.fixture.expectedError);
    },
  );
});

describe('zodIssuesToViolations(10 1.5)', () => {
  it('14 3.3②: zod 위반을 점으로 이은 path와 path 접두 메시지의 schema 위반으로 바꾼다', () => {
    const parsed = BeatsOutput.safeParse({ beats: [], notes: ['메모'], extra: 1 });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const violations = zodIssuesToViolations(parsed.error.issues);
    expect(violations.every((v) => v.code === 'schema')).toBe(true);
    expect(violations.find((v) => v.path === 'beats')?.message).toMatch(/^beats: /);
    // 최상위 객체의 추가 필드는 path가 비어 path를 빼고 message만 남긴다
    const root = violations.find((v) => v.path === undefined);
    expect(root).toBeDefined();
    expect(root?.message).not.toMatch(/^: /);
  });
});
