import 'server-only';

// 프롬프트 버전과 레지스트리(10 1.1·1.2, 09 9.4). 템플릿·공통 블록·출력 스키마를 바꾸는 커밋은 PROMPT_VERSION을 올린다(10 10.1).
import { PromptTemplateError } from './render';
import type { PromptTemplate } from './types';

// 'YYYYMMDD.n'. 같은 날 두 번째 변경이면 n을 올린다(D-589).
export const PROMPT_VERSION = '20270101.1';

// 코드 이름 → 템플릿. 작업별 템플릿은 T-206 이후 작업이 등록한다(D-586).
export const PROMPT_REGISTRY: ReadonlyMap<string, PromptTemplate> = new Map<
  string,
  PromptTemplate
>();

// 등록되지 않은 코드면 프로그래머 오류(10 1.2 `INTERNAL`).
export function getPromptTemplate(code: string): PromptTemplate {
  const template = PROMPT_REGISTRY.get(code);
  if (template === undefined) {
    throw new PromptTemplateError(`등록되지 않은 프롬프트 템플릿입니다: ${code}`);
  }
  return template;
}

export {
  header,
  PromptTemplateError,
  renderTemplate,
  sanitizeUserText,
  type TemplateValue,
  type TemplateVars,
  wrapUserInstruction,
} from './render';
export type { PromptOutputKind, PromptTemplate } from './types';
export { COPYRIGHT_RULES_KO } from './shared/copyright-rules.ko';
export { LIGHT_RULES_KO } from './shared/light-rules.ko';
export { REVIEW_RULES_KO } from './shared/review-rules.ko';
export { WRITER_ROLE_KO } from './shared/writer-role.ko';
export {
  PROJECT_SETTINGS_VARIANTS,
  ProjectSettingsVars,
  type ProjectSettingsVariant,
  renderProjectSettings,
} from './shared/project-settings';
