import 'server-only';

// 프롬프트 템플릿 계약(10 1.2 마지막 항목). 템플릿 모듈은 이 모양을 내보내고 PROMPT_REGISTRY에 등록한다.
import type { z } from 'zod';

import type { LlmTask } from '../client';

export type PromptOutputKind = 'text' | 'json';

export interface PromptTemplate<V = unknown, O = unknown> {
  // 프롬프트 ID(예: P-BEAT)
  id: string;
  // 코드 이름(예: episode.beats). 레지스트리 키다
  code: string;
  task: LlmTask;
  outputKind: PromptOutputKind;
  schema: z.ZodType<O>;
  varsSchema: z.ZodType<V>;
  render(vars: V): string;
}
