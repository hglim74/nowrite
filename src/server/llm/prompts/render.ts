import 'server-only';

// 프롬프트 렌더러(10 1.3). 템플릿 치환·사용자 텍스트 격리·블록 머리표를 한 곳에서 만든다.
// 조건부 구간은 템플릿 문법 대신 호출부 TS 코드가 블록 배열을 골라 잇는다(10 1.3-1).

// 프로그래머 오류(10 1.2·1.3-1 `INTERNAL`). 도메인 에러가 아니므로 HTTP 봉투에서는 INTERNAL_ERROR가 된다.
export class PromptTemplateError extends Error {
  constructor(message: string) {
    super(`[prompt] ${message}`);
    this.name = 'PromptTemplateError';
  }
}

// 객체는 받지 않는다. 객체·배열은 호출부가 stableStringify나 10 2.4 목록 형식으로 문자열을 만들어 넘긴다(10 1.3-4).
export type TemplateValue = string | number;
export type TemplateVars = Readonly<Record<string, TemplateValue>>;

const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

// `{{name}}` 자리표시자만 치환한다. 템플릿에만 있거나 vars에만 있는 변수, 지원하지 않는 `{{…}}` 문법이면 throw.
// 값은 한 번에 치환하므로 값 안의 `{{…}}`는 다시 해석하지 않는다.
export function renderTemplate(tpl: string, vars: TemplateVars): string {
  const used = new Set<string>();
  for (const match of tpl.matchAll(PLACEHOLDER)) {
    const name = match[1] ?? '';
    if (!VAR_NAME.test(name)) {
      throw new PromptTemplateError(`지원하지 않는 자리표시자입니다: ${match[0]}`);
    }
    used.add(name);
  }

  const missing = [...used].filter((name) => !Object.hasOwn(vars, name));
  const unused = Object.keys(vars).filter((name) => !used.has(name));
  if (missing.length > 0 || unused.length > 0) {
    const parts = [
      missing.length > 0 ? `정의되지 않은 변수: ${missing.join(', ')}` : '',
      unused.length > 0 ? `쓰이지 않은 변수: ${unused.join(', ')}` : '',
    ].filter((part) => part !== '');
    throw new PromptTemplateError(`renderTemplate ${parts.join(' / ')}`);
  }

  for (const [name, value] of Object.entries(vars)) {
    if (typeof value !== 'string' && (typeof value !== 'number' || !Number.isFinite(value))) {
      throw new PromptTemplateError(`변수 ${name}는 문자열이나 유한한 숫자여야 합니다`);
    }
  }

  return tpl.replace(PLACEHOLDER, (_, name: string) => String(vars[name]));
}

const USER_INSTRUCTION_CLOSE = '</user_instruction>';

// 사용자 텍스트의 마커·닫는 태그 위조를 막는다(10 1.3-3, D-144). 결과에 다시 적용해도 같은 값이다.
export function sanitizeUserText(text: string): string {
  return text
    .replaceAll('<<<', '‹‹‹')
    .replaceAll('>>>', '›››')
    .replaceAll(USER_INSTRUCTION_CLOSE, '</user_instruction_>');
}

// 사용자 지시문·기획 메모를 격리 태그로 감싼다(10 1.3-3). 원문 저장은 호출부가 따로 한다.
export function wrapUserInstruction(text: string): string {
  return `<user_instruction>\n${sanitizeUserText(text)}\n${USER_INSTRUCTION_CLOSE}`;
}

// 맥락 블록 머리표 한 줄(10 1.3-2, 09 7.1-6). 예: header('프로젝트 설정', 'project@rev3')
export function header(label: string, source: string): string {
  return `### [${label} · ${source}]`;
}
