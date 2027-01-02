import { readFileSync } from 'node:fs';
import { parseEnv as parseDotEnv } from 'node:util';

import { describe, expect, it, vi } from 'vitest';

import { envSchema, loadEnv, parseEnv, type EnvSource } from '@/server/config/env';

const ENV_EXAMPLE_PATH = new URL('../../../.env.example', import.meta.url);

const validSource = (): EnvSource => parseDotEnv(readFileSync(ENV_EXAMPLE_PATH, 'utf8'));

const createFakeIo = () => {
  let output = '';
  const exit = vi.fn<(code: number) => void>();
  return {
    io: {
      exit,
      stderr: {
        write: (text: string) => {
          output += text;
          return true;
        },
      },
    },
    exit,
    output: () => output,
  };
};

const failedNames = (source: EnvSource): string[] => {
  const result = parseEnv(source);
  if (result.ok) return [];
  return result.error.map((line) => line.split(':')[0] ?? '');
};

describe('env 로더(01 9장)', () => {
  it('NFR-404 T-003 .env.example 값은 검증을 통과한다', () => {
    expect(parseEnv(validSource()).ok).toBe(true);
  });

  it.each(['NODE_ENV', 'APP_BASE_URL', 'DATABASE_URL', 'REDIS_URL'])(
    'NFR-404 T-003① 필수 값 %s가 없으면 이름을 출력하고 종료 코드 1',
    (name) => {
      const fake = createFakeIo();

      expect(() => loadEnv({ ...validSource(), [name]: undefined }, fake.io)).toThrow();

      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(fake.output()).toContain('[env] 환경 변수 검증 실패');
      expect(fake.output()).toContain(`- ${name}: 필수 값이 없습니다`);
    },
  );

  it('NFR-404 T-003① 필수 값이 빈 문자열이어도 없는 값으로 보고 실패한다', () => {
    expect(failedNames({ ...validSource(), DATABASE_URL: '' })).toEqual(['DATABASE_URL']);
  });

  it('NFR-404 T-003① 형식 오류도 변수 이름을 출력하고 값은 출력하지 않는다', () => {
    const fake = createFakeIo();
    const source = {
      ...validSource(),
      REDIS_URL: 'http://sk-ant-SENTINEL@localhost:6379',
      WORKER_CONCURRENCY_CHECK: 'abc',
      LOG_LEVEL: 'sk-ant-SENTINEL',
    };

    expect(() => loadEnv(source, fake.io)).toThrow();

    expect(fake.exit).toHaveBeenCalledWith(1);
    expect(fake.output()).toContain('- REDIS_URL:');
    expect(fake.output()).toContain('- WORKER_CONCURRENCY_CHECK:');
    expect(fake.output()).toContain('- LOG_LEVEL:');
    expect(fake.output()).not.toContain('sk-ant-SENTINEL');
    expect(fake.output()).not.toContain('abc');
  });

  it('NFR-404 T-003① 검증에 성공하면 exit를 호출하지 않고 값을 돌려준다', () => {
    const fake = createFakeIo();

    const env = loadEnv(validSource(), fake.io);

    expect(fake.exit).not.toHaveBeenCalled();
    expect(fake.output()).toBe('');
    expect(env.DATABASE_URL).toBe('postgres://nowrite_app:nowrite_app@localhost:5432/nowrite');
  });

  it.each([
    ['20', '20'],
    ['50', '20'],
  ])('NFR-404 T-003② COPYRIGHT_TEXT_WARN_CHARS=%s ≥ BLOCK=%s이면 실패', (warn, block) => {
    const result = parseEnv({
      ...validSource(),
      COPYRIGHT_TEXT_WARN_CHARS: warn,
      COPYRIGHT_TEXT_BLOCK_CHARS: block,
    });

    expect(result).toEqual({
      ok: false,
      error: ['COPYRIGHT_TEXT_WARN_CHARS: COPYRIGHT_TEXT_BLOCK_CHARS보다 작아야 합니다'],
    });
  });

  it('NFR-404 T-003② COPYRIGHT_TEXT_WARN_CHARS < BLOCK이면 성공', () => {
    const result = parseEnv({
      ...validSource(),
      COPYRIGHT_TEXT_WARN_CHARS: '19',
      COPYRIGHT_TEXT_BLOCK_CHARS: '20',
    });

    expect(result.ok).toBe(true);
  });

  it('NFR-404 T-003③ .env.example 키 집합 = envSchema 키 집합', () => {
    const exampleKeys = Object.keys(validSource()).sort();
    const schemaKeys = Object.keys(envSchema.shape).sort();

    expect(exampleKeys).toEqual(schemaKeys);
    expect(schemaKeys).toHaveLength(39);
  });

  it('NFR-404 T-003 공급자를 모두 fake로 두면 API 키 없이 성공한다', () => {
    const result = parseEnv({
      ...validSource(),
      LLM_PROVIDER: 'fake',
      WEB_SEARCH_PROVIDER: 'fake',
      EMBEDDING_PROVIDER: 'fake',
      ANTHROPIC_API_KEY: '',
      VOYAGE_API_KEY: '',
    });

    expect(result.ok).toBe(true);
  });

  it.each([
    ['LLM_PROVIDER', 'anthropic', 'ANTHROPIC_API_KEY'],
    ['WEB_SEARCH_PROVIDER', 'claude', 'ANTHROPIC_API_KEY'],
    ['EMBEDDING_PROVIDER', 'voyage', 'VOYAGE_API_KEY'],
  ])('NFR-404 T-003 %s=%s이고 키가 없으면 %s로 실패한다', (name, value, keyName) => {
    expect(failedNames({ ...validSource(), [name]: value })).toEqual([keyName]);
  });

  it.each(['copyleaks', 'fake'])(
    'T-309 FR-492 PLAGIARISM_PROVIDER=%s(none 외 값)이면 시작 실패(종료 코드 1)',
    (value) => {
      const fake = createFakeIo();

      expect(failedNames({ ...validSource(), PLAGIARISM_PROVIDER: value })).toEqual([
        'PLAGIARISM_PROVIDER',
      ]);
      expect(() => loadEnv({ ...validSource(), PLAGIARISM_PROVIDER: value }, fake.io)).toThrow();
      expect(fake.exit).toHaveBeenCalledWith(1);
      expect(fake.output()).toContain('- PLAGIARISM_PROVIDER:');
    },
  );

  it('T-309 FR-492 PLAGIARISM_PROVIDER 미설정·빈 값은 기본값 none', () => {
    for (const value of [undefined, '']) {
      const result = parseEnv({ ...validSource(), PLAGIARISM_PROVIDER: value });
      expect(result.ok && result.value.PLAGIARISM_PROVIDER).toBe('none');
    }
  });

  it('NFR-404 T-003 실제 공급자에 키가 있으면 성공한다', () => {
    const result = parseEnv({
      ...validSource(),
      LLM_PROVIDER: 'anthropic',
      WEB_SEARCH_PROVIDER: 'claude',
      EMBEDDING_PROVIDER: 'voyage',
      ANTHROPIC_API_KEY: 'test-anthropic-key',
      VOYAGE_API_KEY: 'test-voyage-key',
    });

    expect(result.ok).toBe(true);
  });

  it('NFR-404 T-003 빈 문자열은 01 9장 기본값으로 채운다', () => {
    const result = parseEnv({
      ...validSource(),
      LLM_PROVIDER: 'fake',
      WEB_SEARCH_PROVIDER: 'fake',
      DATABASE_POOL_MAX: '',
      LOG_LEVEL: '',
      LLM_EFFORT_OVERRIDES: '',
      LLM_MONTHLY_BUDGET_USD: '',
      NFR_MEASURE: '',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.DATABASE_POOL_MAX).toBe(10);
    expect(result.value.LOG_LEVEL).toBe('info');
    expect(result.value.LLM_EFFORT_OVERRIDES).toEqual({});
    expect(result.value.LLM_MONTHLY_BUDGET_USD).toBe(200);
    expect(result.value.NFR_MEASURE).toBe(false);
  });

  it('NFR-404 T-003 문자열 값을 타입에 맞게 변환한다', () => {
    const result = parseEnv({
      ...validSource(),
      NFR_MEASURE: '1',
      LLM_MONTHLY_BUDGET_USD: '0',
      COST_ALERT_JOB_USD: '2.5',
      LLM_EFFORT_OVERRIDES: '{"episode.body":"max"}',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.NFR_MEASURE).toBe(true);
    expect(result.value.LLM_MONTHLY_BUDGET_USD).toBe(0);
    expect(result.value.COST_ALERT_JOB_USD).toBe(2.5);
    expect(result.value.LLM_EFFORT_OVERRIDES).toEqual({ 'episode.body': 'max' });
  });

  it.each([
    ['LLM_EFFORT_OVERRIDES', '{not json'],
    ['LLM_EFFORT_OVERRIDES', '{"episode.body":"extreme"}'],
    ['NFR_MEASURE', 'true'],
    ['DATABASE_POOL_MAX', '0'],
    ['COST_ALERT_JOB_USD', '0'],
    ['DATABASE_URL', 'mysql://localhost/nowrite'],
  ])('NFR-404 T-003 %s=%s이면 실패한다', (name, value) => {
    expect(failedNames({ ...validSource(), [name]: value })).toEqual([name]);
  });
});
