import { describe, expect, it } from 'vitest';

import setup, { assertFakeProviders } from '../../helpers/assert-fake';

const fakeSource = () => ({
  LLM_PROVIDER: 'fake',
  WEB_SEARCH_PROVIDER: 'fake',
  EMBEDDING_PROVIDER: 'fake',
});

describe('assertFakeProviders', () => {
  it('D-179 공급자 3종 fake, PLAGIARISM_PROVIDER 미설정·none·빈 값 → 통과', () => {
    expect(() => {
      assertFakeProviders(fakeSource());
    }).not.toThrow();
    for (const value of ['none', '']) {
      expect(() => {
        assertFakeProviders({ ...fakeSource(), PLAGIARISM_PROVIDER: value });
      }).not.toThrow();
    }
  });

  it('T-007③ D-179 LLM_PROVIDER=anthropic → 공급자 이름을 담아 실패', () => {
    expect(() => {
      assertFakeProviders({ ...fakeSource(), LLM_PROVIDER: 'anthropic' });
    }).toThrow('[assert-fake] fake가 아닌 공급자: LLM_PROVIDER=anthropic');
  });

  it('T-007③ D-179 공급자 미설정 → 스키마 기본값이 실제 공급자라 실패', () => {
    expect(() => {
      assertFakeProviders({ LLM_PROVIDER: 'fake' });
    }).toThrow(/WEB_SEARCH_PROVIDER=\(미설정\) EMBEDDING_PROVIDER=\(미설정\)/);
  });

  it('T-007③ D-179 EMBEDDING_PROVIDER=local·PLAGIARISM_PROVIDER=copyleaks → 위반 전부 나열', () => {
    expect(() => {
      assertFakeProviders({
        ...fakeSource(),
        EMBEDDING_PROVIDER: 'local',
        PLAGIARISM_PROVIDER: 'copyleaks',
      });
    }).toThrow('EMBEDDING_PROVIDER=local PLAGIARISM_PROVIDER=copyleaks');
  });

  it('D-179 API 키 값은 오류 메시지에 넣지 않음', () => {
    const secret = 'sk-ant-secret-value';
    let message = '';
    try {
      assertFakeProviders({ LLM_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: secret });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain('LLM_PROVIDER=anthropic');
    expect(message).not.toContain(secret);
  });

  it('D-300 globalSetup 진입점은 process.env를 검사', () => {
    // unit 프로젝트 env는 공급자 fake이므로 통과한다.
    expect(() => {
      setup();
    }).not.toThrow();
  });
});
