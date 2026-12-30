import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { err, ok } from '@/lib/result';
import { NonRetryableExternalError, RetryableExternalError } from '@/server/errors';
import { createLogger } from '@/server/infra/logger';
import type { LlmClient, LlmRequest, LlmResult } from '@/server/llm/client';
import { withRetry } from '@/server/llm/retry';
import {
  appendRetryBlock,
  buildRetryPrompt,
  generateValidated,
  type OutputParser,
  type OutputViolation,
  RETRY_PROMPT_HEADER,
} from '@/server/llm/structured';

import { FakeClock } from '../../../helpers/fake-clock';

const createMemoryLogger = (level: 'info' | 'debug' = 'info') => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  const logger = createLogger({ service: 'worker', level, destination: stream });
  const lines = (event?: string) =>
    output
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => event === undefined || line.event === event);
  return { logger, lines };
};

const result = (text: string, overrides: Partial<LlmResult> = {}): LlmResult => ({
  text,
  content: [],
  model: 'claude-opus-5-5',
  stopReason: 'end_turn',
  usage: {
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    webSearchRequests: 0,
  },
  durationMs: 300,
  ...overrides,
});

type Step = { ok: LlmResult } | { error: unknown };

// 스텁 클라이언트: 호출마다 steps를 하나씩 소비하고 받은 요청 전체를 기록한다.
const stubClient = (steps: Step[]) => {
  const requests: LlmRequest[] = [];
  const client: LlmClient = {
    generate<T>(req: LlmRequest<T>) {
      requests.push(req);
      const step = steps.shift();
      if (!step) throw new Error('stub: no more steps');
      if ('error' in step) return Promise.reject(step.error as Error);
      return Promise.resolve(step.ok as LlmResult<T>);
    },
    countTokens() {
      return Promise.resolve(0);
    },
  };
  return { client, requests };
};

const request = (): LlmRequest<string[]> => ({
  task: 'beat_generation',
  system: [
    { text: '블록 A', cache: '1h' },
    { text: '블록 B', cache: '1h' },
  ],
  messages: [{ role: 'user', content: [{ text: '7화 비트를 만들어 주세요.' }] }],
  signal: new AbortController().signal,
  meta: { jobId: 'job-1', attempt: 1, purpose: 'initial', promptVersion: 'p-test' },
});

// 줄마다 비트 1개. 3~6개가 아니면 domain 위반
const parseBeats: OutputParser<string[]> = (r) => {
  const beats = r.text.split('\n').filter((line) => line !== '');
  if (beats.length < 3 || beats.length > 6) {
    return err([
      { code: 'domain', message: `비트가 ${String(beats.length)}개입니다. 3~6개로 출력하세요.` },
    ]);
  }
  return ok(beats);
};

const lastBlockText = (req: LlmRequest): string => {
  const content = req.messages.at(-1)?.content as { text: string }[];
  return content.at(-1)?.text ?? '';
};

describe('generateValidated(09 10.3)', () => {
  it('첫 응답이 검증을 통과하면 1번만 호출한다', async () => {
    const { client, requests } = stubClient([{ ok: result('비트1\n비트2\n비트3') }]);

    const out = await generateValidated(client, request(), parseBeats);

    expect(out).toMatchObject({ value: ['비트1', '비트2', '비트3'], attempts: 1 });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.meta.purpose).toBe('initial');
  });

  it('OUTPUT_SCHEMA_INVALID: 위반 2회 뒤 3번째 응답이 통과하면 값을 돌려주고 재요청은 purpose = retry_output이다', async () => {
    const { client, requests } = stubClient([
      { ok: result('비트1\n비트2') },
      { ok: result('비트1', { stopReason: 'max_tokens' }) },
      { ok: result('비트1\n비트2\n비트3\n비트4') },
    ]);
    const seen: LlmResult[] = [];

    const out = await generateValidated(client, request(), parseBeats, {
      onResult: (r) => seen.push(r),
    });

    expect(out.value).toHaveLength(4);
    expect(out.attempts).toBe(3);
    expect(seen).toHaveLength(3);
    expect(requests.map((r) => r.meta.purpose)).toEqual([
      'initial',
      'retry_output',
      'retry_output',
    ]);
    expect(requests.map((r) => r.meta.attempt)).toEqual([1, 2, 3]);
    expect(lastBlockText(requests[1]!)).toBe(
      `${RETRY_PROMPT_HEADER}\n- 비트가 2개입니다. 3~6개로 출력하세요.`,
    );
    // max_tokens는 파서를 부르지 않고 truncated 위반이다
    expect(lastBlockText(requests[2]!)).toContain('잘렸습니다');
  });

  it('OUTPUT_SCHEMA_INVALID: 3번 모두 위반이면 NonRetryableExternalError(llm_output_invalid)와 위반 최대 20건을 details에 싣는다', async () => {
    const many: OutputViolation[] = Array.from({ length: 25 }, (_, i) => ({
      code: 'schema',
      path: `beats.${String(i)}`,
      message: `필드 ${String(i)}가 비었습니다.`,
    }));
    const { client, requests } = stubClient([
      { ok: result('x') },
      { ok: result('x') },
      { ok: result('응'.repeat(3_000)) },
    ]);
    const { logger, lines } = createMemoryLogger('debug');

    const error = await generateValidated(client, request(), () => err(many), { logger }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(NonRetryableExternalError);
    const e = error as NonRetryableExternalError;
    expect(e.reason).toBe('llm_output_invalid');
    expect((e.details?.violations as OutputViolation[]).length).toBe(20);
    expect(JSON.stringify(e.cause)).not.toContain('응');
    expect(requests).toHaveLength(3);
    const debug = lines('llm.output_invalid');
    expect(debug).toHaveLength(1);
    expect(debug[0]?.level).toBe(20); // pino debug
    expect((debug[0]?.responseHead as string).length).toBe(2_000);
  });

  it('OUTPUT_SCHEMA_INVALID: 응답 원문은 info 수준 로그에 남지 않는다', async () => {
    const { client } = stubClient([
      { ok: result('비밀 본문') },
      { ok: result('비밀 본문') },
      { ok: result('비밀 본문') },
    ]);
    const { logger, lines } = createMemoryLogger('info');

    await expect(generateValidated(client, request(), parseBeats, { logger })).rejects.toThrow(
      NonRetryableExternalError,
    );
    expect(lines()).toHaveLength(0);
  });

  it('재요청은 원래 messages 뒤에 위반 요약 블록 1개만 붙이고 직전 응답 원문과 system(캐시 블록)은 그대로다', async () => {
    const req = request();
    const originalSystem = JSON.stringify(req.system);
    const originalMessages = JSON.stringify(req.messages);
    const { client, requests } = stubClient([
      { ok: result('직전응답1') },
      { ok: result('직전응답2') },
      { ok: result('a\nb\nc') },
    ]);

    await generateValidated(client, req, parseBeats);

    for (const r of requests) expect(JSON.stringify(r.system)).toBe(originalSystem);
    const third = requests[2]!;
    // 재요청 블록은 누적되지 않고 마지막 위반 기준 1개다
    expect(third.messages).toHaveLength(1);
    expect(third.messages[0]?.content).toHaveLength(2);
    expect(JSON.stringify(third.messages)).not.toContain('직전응답');
    // 호출자의 요청 객체는 바뀌지 않는다
    expect(JSON.stringify(req.messages)).toBe(originalMessages);
  });

  it('NFR-603: withRetry로 감싸면 일시 오류는 retry_transient, 출력 재요청은 retry_output으로 llm.call이 호출마다 1줄이다', async () => {
    const clock = new FakeClock();
    const { client, requests } = stubClient([
      { ok: result('a') },
      { error: new RetryableExternalError('http_529', { status: 529 }) },
      { ok: result('a\nb\nc') },
    ]);
    const { logger, lines } = createMemoryLogger();
    const wrapped = withRetry(client, { clock, logger, random: () => 0.5 });

    const pending = generateValidated(wrapped, request(), parseBeats);
    await clock.runAll();
    const out = await pending;

    expect(out.attempts).toBe(2);
    expect(clock.sleeps).toEqual([2_000]);
    expect(requests.map((r) => r.meta.purpose)).toEqual([
      'initial',
      'retry_output',
      'retry_transient',
    ]);
    expect(lines('llm.call')).toHaveLength(requests.length);
  });

  it('NFR-301: 비재시도 오류는 출력 재요청 없이 그대로 던진다', async () => {
    const failure = new NonRetryableExternalError('http_400', { status: 400 });
    const { client, requests } = stubClient([{ error: failure }]);

    await expect(generateValidated(client, request(), parseBeats)).rejects.toBe(failure);
    expect(requests).toHaveLength(1);
  });
});

describe('재요청 문구(10 1.5)', () => {
  it('위반은 최대 5건, message 합계 1,000자까지만 넣는다', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({
      code: 'domain' as const,
      message: `위반${String(i)}`,
    }));
    expect(buildRetryPrompt(six).split('\n')).toEqual([
      RETRY_PROMPT_HEADER,
      '- 위반0',
      '- 위반1',
      '- 위반2',
      '- 위반3',
      '- 위반4',
    ]);

    const long = Array.from({ length: 3 }, () => ({
      code: 'domain' as const,
      message: '가'.repeat(600),
    }));
    const lines = buildRetryPrompt(long).split('\n').slice(1);
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => l.slice(2)).join('').length).toBe(1_000);
  });

  it('마지막 메시지가 assistant면 새 user 메시지를 붙인다', () => {
    const messages = appendRetryBlock(
      [
        { role: 'user', content: [{ text: '질문' }] },
        { role: 'assistant', content: [{ text: '답' }] },
      ],
      [{ code: 'json_invalid', message: 'JSON이 아닙니다.' }],
    );
    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({
      role: 'user',
      content: [{ text: `${RETRY_PROMPT_HEADER}\n- JSON이 아닙니다.` }],
    });
  });
});
