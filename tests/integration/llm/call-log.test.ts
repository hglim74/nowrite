// llm.call 로그 완전성(NFR-603, D-389). 성공·실패·재요청 호출 모두 1줄씩 남는지 fake 호출 수와 대조한다.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { LlmResult } from '@/server/llm/client';
import { generateValidated, type OutputParser } from '@/server/llm/structured';

import { createFakeLlmStack, llmRequest } from '../../helpers/fake-llm';

const SECRET_INPUT = '사용자 입력 원문: 등대지기의 비밀 일기장';
const SECRET_OUTPUT = '{"verdict":"block","reasons":["해적선 항로 표식"]}';

// 09 11.1 + 12-nfr 7.4 필드
const CALL_FIELDS = [
  'jobId',
  'task',
  'model',
  'effort',
  'attempt',
  'purpose',
  'promptVersion',
  'stopReason',
  'durationMs',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWrite5mTokens',
  'cacheWrite1hTokens',
  'webSearchRequests',
  'requestIdAnthropic',
  'ttfbMs',
];

const parseVerdict: OutputParser<unknown> = (result: LlmResult) =>
  typeof result.parsed === 'object' && result.parsed !== null && 'verdict' in result.parsed
    ? { ok: true, value: result.parsed }
    : { ok: false, error: [{ code: 'schema', path: 'verdict', message: 'verdict가 없습니다.' }] };

describe('llm.call 로그 수(NFR-603)', () => {
  it('NFR-603: fake 호출 수 = llm.call 로그 수(실패 호출 포함)', async () => {
    const { client, fake, clock, lines, raw } = createFakeLlmStack();
    const request = llmRequest({
      messages: [{ role: 'user', content: [{ text: SECRET_INPUT }] }],
      outputSchema: { name: 'input_filter', schema: z.unknown() },
    });

    // ① 일시 오류 1회 후 성공(2호출)
    fake.script('input_filter', [{ error: { status: 503 } }, { text: SECRET_OUTPUT }]);
    const first = client.generate(request);
    await clock.runAll();
    await first;

    // ② 비재시도 오류(1호출)
    fake.script('input_filter', [{ error: { status: 400 } }]);
    await expect(client.generate(request)).rejects.toMatchObject({ reason: 'http_400' });

    // ③ 출력 검증 실패 1회 후 재요청 성공(2호출)
    fake.script('input_filter', [{ text: '{"note":"형식 위반"}' }, { text: SECRET_OUTPUT }]);
    const validated = await generateValidated(client, request, parseVerdict);
    expect(validated.attempts).toBe(2);

    const calls = lines('llm.call');
    expect(fake.calls).toHaveLength(5);
    expect(calls).toHaveLength(fake.calls.length);
    expect(calls.map((line) => line.purpose)).toEqual([
      'initial',
      'retry_transient',
      'initial',
      'initial',
      'retry_output',
    ]);
    expect(calls.filter((line) => 'errorReason' in line).map((line) => line.errorReason)).toEqual([
      'http_503',
      'http_400',
    ]);
    for (const line of calls) {
      for (const field of CALL_FIELDS) expect(line, field).toHaveProperty(field);
    }

    // 원문(입력·응답)은 로그에 남기지 않는다(01 7.5, 12-nfr 7.3)
    expect(raw()).not.toContain('등대지기');
    expect(raw()).not.toContain('해적선');
  });
});
