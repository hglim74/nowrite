// 테스트가 실제 LLM·웹 검색·임베딩·표절 검사 공급자를 부르지 못하게 막는다(14 1.1-1·9.3, D-179·D-300).
// Vitest(unit·integration)와 Playwright의 globalSetup으로 써서 테스트 파일을 실행하기 전에 실패시킨다.

type ProviderSource = Record<string, string | undefined>;

// env 스키마 기본값이 실제 공급자(anthropic·claude·local)라서 미설정도 위반으로 본다.
const FAKE_REQUIRED = ['LLM_PROVIDER', 'WEB_SEARCH_PROVIDER', 'EMBEDDING_PROVIDER'] as const;
// 표절 검사는 fake가 없고 `none`(미설정 기본값)이 호출하지 않는 값이다.
const PLAGIARISM_ALLOWED = new Set(['none', '']);

// 공급자 값은 비밀이 아니라 그대로 보여 준다. API 키 같은 다른 변수는 읽지도 출력하지도 않는다.
export const assertFakeProviders = (source: ProviderSource): void => {
  const violations: string[] = [];
  for (const name of FAKE_REQUIRED) {
    const value = source[name];
    if (value !== 'fake') violations.push(`${name}=${value ?? '(미설정)'}`);
  }
  const plagiarism = source.PLAGIARISM_PROVIDER;
  if (plagiarism !== undefined && !PLAGIARISM_ALLOWED.has(plagiarism)) {
    violations.push(`PLAGIARISM_PROVIDER=${plagiarism}`);
  }
  if (violations.length > 0) {
    throw new Error(`[assert-fake] fake가 아닌 공급자: ${violations.join(' ')}`);
  }
};

// Vitest globalSetup은 메인 프로세스에서 돌아 프로젝트 `test.env`가 process.env에 없으므로 인자로 받은 값을 덮어 본다.
// Playwright는 FullConfig를 넘기므로 `config.env`가 없고 process.env만 본다.
const projectEnv = (arg: unknown): ProviderSource => {
  if (typeof arg !== 'object' || arg === null || !('config' in arg)) return {};
  const { config } = arg;
  if (typeof config !== 'object' || config === null || !('env' in config)) return {};
  return (config.env ?? {}) as ProviderSource;
};

// Vitest globalSetup·Playwright globalSetup 공용 진입점.
export default function setup(arg?: unknown): void {
  assertFakeProviders({ ...process.env, ...projectEnv(arg) });
}
