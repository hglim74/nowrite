import { createHash } from 'node:crypto';
import { Writable } from 'node:stream';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createLogger, LOG_EVENTS, REDACT_CENSOR, textFingerprint } from '@/server/infra/logger';
import { APP_VERSION, formatVersion } from '@/server/infra/version';

const createMemoryDestination = () => {
  let output = '';
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output += chunk.toString('utf8');
      callback();
    },
  });
  return { stream, output: () => output };
};

const parseLines = (output: string): unknown[] =>
  output
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as unknown);

// 12-nfr 7.1 공통 필수 필드
const logLineSchema = z.object({
  time: z.number().int().positive(),
  level: z.number().int(),
  msg: z.string(),
  event: z.enum(LOG_EVENTS),
  service: z.enum(['web', 'worker', 'script']),
  version: z.string().min(1),
});

describe('구조화 로거(12-nfr 7.1~7.3)', () => {
  it('NFR-601 로그는 JSON 한 줄이고 time·level·msg·event·service·version을 포함', () => {
    const { stream, output } = createMemoryDestination();
    const logger = createLogger({ service: 'web', level: 'info', destination: stream });

    logger.info({ event: 'http.request' }, '요청 처리');

    const text = output();
    expect(text.endsWith('\n')).toBe(true);
    expect(text.split('\n')).toHaveLength(2);
    const line = logLineSchema.parse(JSON.parse(text));
    expect(line).toMatchObject({ event: 'http.request', service: 'web', version: APP_VERSION });
    expect(line.level).toBe(30);
    expect(Math.abs(line.time - Date.now())).toBeLessThan(60_000);
  });

  it('NFR-601 requestId·durationMs 필드 유지', () => {
    const { stream, output } = createMemoryDestination();
    const logger = createLogger({ service: 'web', level: 'info', destination: stream });
    const requestId = '01890a5d-ac96-774b-bcce-b302099a8057';

    logger.child({ requestId }).info({ event: 'http.request', durationMs: 12 }, '요청 처리');

    expect(parseLines(output())[0]).toMatchObject({ requestId, durationMs: 12 });
  });

  it('NFR-601 version은 package.json version과 git 짧은 해시로 만든다', () => {
    expect(formatVersion('0.1.0', 'abc1234')).toBe('0.1.0+abc1234');
    expect(formatVersion('0.1.0', undefined)).toBe('0.1.0');
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+(\+[0-9a-f]+)?$/);
  });

  it('NFR-601 LOG_LEVEL보다 낮은 레벨은 남기지 않는다', () => {
    const { stream, output } = createMemoryDestination();
    const logger = createLogger({ service: 'worker', level: 'warn', destination: stream });

    logger.info({ event: 'job.started' }, '작업 시작');
    logger.warn({ event: 'llm.retry' }, '재시도');

    expect(parseLines(output())).toEqual([expect.objectContaining({ event: 'llm.retry' })]);
  });

  it('NFR-602 redact: password·apiKey·token·webhookUrl·ANTHROPIC_API_KEY·VOYAGE_API_KEY·req.headers.cookie/authorization이 [REDACTED]', () => {
    const { stream, output } = createMemoryDestination();
    const logger = createLogger({ service: 'script', level: 'info', destination: stream });
    const secrets = {
      password: 'pw-top-1111',
      apiKey: 'ak-top-2222',
      token: 'tk-top-3333',
      webhookUrl: 'https://hooks.example.com/top-4444',
      ANTHROPIC_API_KEY: 'sk-ant-top-5555',
      VOYAGE_API_KEY: 'pa-top-6666',
    };
    const nested = {
      password: 'pw-nested-1111',
      apiKey: 'ak-nested-2222',
      token: 'tk-nested-3333',
      webhookUrl: 'https://hooks.example.com/nested-4444',
      ANTHROPIC_API_KEY: 'sk-ant-nested-5555',
      VOYAGE_API_KEY: 'pa-nested-6666',
    };
    const req = { headers: { cookie: 'nowrite_session=ck-7777', authorization: 'Bearer au-8888' } };

    logger.info({ event: 'auth.login_failed', ...secrets, config: nested, req }, '비밀값 포함');

    const text = output();
    const line = parseLines(text)[0] as Record<string, unknown>;
    for (const key of Object.keys(secrets)) expect(line[key]).toBe(REDACT_CENSOR);
    expect(line.config).toEqual(
      Object.fromEntries(Object.keys(nested).map((key) => [key, REDACT_CENSOR])),
    );
    expect(line.req).toEqual({ headers: { cookie: REDACT_CENSOR, authorization: REDACT_CENSOR } });
    for (const value of [
      ...Object.values(secrets),
      ...Object.values(nested),
      'ck-7777',
      'au-8888',
    ]) {
      expect(text).not.toContain(value);
    }
  });

  it('NFR-602 textFingerprint는 원문 대신 길이·해시 12자리', () => {
    const text = '원고 본문 NWSENTINEL7Q';
    const fingerprint = textFingerprint(text);

    expect(fingerprint).toEqual({
      textLength: 18,
      textSha256: createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12),
    });
    expect(fingerprint.textSha256).toMatch(/^[0-9a-f]{12}$/);
    expect(JSON.stringify(fingerprint)).not.toContain('NWSENTINEL7Q');
  });
});
