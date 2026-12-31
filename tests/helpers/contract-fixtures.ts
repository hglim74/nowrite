// 출력 스키마 계약 픽스처(14 3.2·3.3②) 로더와 검증기. 파일 읽기만 하므로 unit 프로젝트(no-io)에서도 쓸 수 있다.
// 형식은 FakeLlmClient 픽스처(llmFixtureSchema)에 expectedError(정상이면 null)를 더한 것이다.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import type { Result } from '@/lib/result';
import { llmFixtureSchema } from '@/server/llm/fake-client';
import {
  OUTPUT_SCHEMA_DEFS,
  type OutputSchemaName,
  zodIssuesToViolations,
} from '@/server/llm/output-schemas';
import { toBodyTextOutput, toDocumentTextOutput } from '@/server/llm/parse/markers';
import { type OutputViolation, TRUNCATED_VIOLATION } from '@/server/llm/structured';

export const CONTRACT_FIXTURES_ROOT = fileURLToPath(
  new URL('../fixtures/llm/contract/', import.meta.url),
);

export const contractFixtureSchema = llmFixtureSchema.extend({
  expectedError: z
    .strictObject({
      code: z.enum(['schema', 'json_invalid', 'truncated']),
      path: z.string().min(1).nullable(),
    })
    .nullable(),
});
export type ContractFixture = z.infer<typeof contractFixtureSchema>;

export interface LoadedContractFixture {
  promptCode: string;
  // 파일 이름에서 .json을 뺀 것(valid-1, invalid-2 …)
  name: string;
  kind: 'valid' | 'invalid';
  fixture: ContractFixture;
}

const FIXTURE_FILE = /^(valid|invalid)-\d+\.json$/;

export function listContractFixtureDirs(): string[] {
  return readdirSync(CONTRACT_FIXTURES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

// 이름 규칙(valid-n / invalid-n)을 어긴 파일이나 형식이 틀린 픽스처는 바로 throw한다.
export function loadContractFixtures(): LoadedContractFixture[] {
  return listContractFixtureDirs().flatMap((promptCode) =>
    readdirSync(path.join(CONTRACT_FIXTURES_ROOT, promptCode))
      .sort()
      .map((file) => {
        const match = FIXTURE_FILE.exec(file);
        if (!match) throw new Error(`[contract] 픽스처 이름 규칙 위반: ${promptCode}/${file}`);
        const raw: unknown = JSON.parse(
          readFileSync(path.join(CONTRACT_FIXTURES_ROOT, promptCode, file), 'utf8'),
        );
        const parsed = contractFixtureSchema.safeParse(raw);
        if (!parsed.success) {
          throw new Error(
            `[contract] 픽스처 형식 오류 ${promptCode}/${file}: ${z.prettifyError(parsed.error)}`,
          );
        }
        return {
          promptCode,
          name: file.replace(/\.json$/, ''),
          kind: match[1] as 'valid' | 'invalid',
          fixture: parsed.data,
        };
      }),
  );
}

export interface CheckedOutput {
  result: Result<unknown, OutputViolation[]>;
  // 텍스트 출력에서 버린 서두와 NOTES 형식 밖 줄(정상 픽스처는 둘 다 비어 있어야 한다)
  preamble: string;
  strayNoteLines: string[];
}

const fromSafeParse = (
  parsed: z.ZodSafeParseResult<unknown>,
): Result<unknown, OutputViolation[]> =>
  parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, error: zodIssuesToViolations(parsed.error.issues) };

// generateValidated 앞단과 같은 순서로 검증한다: 잘림 → (텍스트) 마커 파서 / (JSON) JSON.parse → 스키마.
export function checkFixtureOutput(
  schemaName: OutputSchemaName,
  fixture: Pick<ContractFixture, 'stopReason' | 'text'>,
): CheckedOutput {
  const none = { preamble: '', strayNoteLines: [] };
  if (fixture.stopReason === 'max_tokens') {
    return { result: { ok: false, error: [TRUNCATED_VIOLATION] }, ...none };
  }

  const def = OUTPUT_SCHEMA_DEFS[schemaName];
  if (def.outputKind === 'text') {
    const parsed =
      schemaName === 'BodyTextOutput'
        ? toBodyTextOutput(fixture.text)
        : toDocumentTextOutput(fixture.text);
    return {
      result: fromSafeParse(parsed.result),
      preamble: parsed.preamble,
      strayNoteLines: parsed.strayNoteLines,
    };
  }

  let value: unknown;
  try {
    value = JSON.parse(fixture.text);
  } catch (e) {
    const message = `JSON 파싱 실패: ${(e as Error).message}`;
    return { result: { ok: false, error: [{ code: 'json_invalid', message }] }, ...none };
  }
  return { result: fromSafeParse(def.schema.safeParse(value)), ...none };
}
