import 'server-only';

// 고정 블록 A 문자열 출처(09 9.1, D-386, D-582). caching.ts#buildSystemA가 이 값만 읽어 블록을 만든다.
// 원문은 prompts/shared/*.ko.ts 한 곳에 있고, 여기서는 묶기만 한다. 테스트는 SystemBlockSources를 주입해 바꿀 수 있다.
// 원문을 바꾸는 커밋은 PROMPT_VERSION을 올린다(09 9.4). 시각·jobId·프로젝트 ID 같은 가변 값은 넣지 않는다(09 9.2-2).
import { COPYRIGHT_RULES_KO } from './prompts/shared/copyright-rules.ko';
import { LIGHT_RULES_KO } from './prompts/shared/light-rules.ko';
import { REVIEW_RULES_KO } from './prompts/shared/review-rules.ko';
import { WRITER_ROLE_KO } from './prompts/shared/writer-role.ko';

export interface SystemBlockSources {
  // 블록 A(생성): 저작권 고정 규칙 상수(06 FR-413)
  generationRules: string;
  // 블록 A(생성): 공통 작가 역할 문구(10 2.1.2)
  writerRole: string;
  // 블록 A_review: 심사 공통 규칙(10 2.2)
  reviewRules: string;
  // 블록 A_light: 추출 작업 공통 규칙(10 2.3)
  lightRules: string;
}

export const DEFAULT_SYSTEM_BLOCK_SOURCES: Readonly<SystemBlockSources> = Object.freeze({
  generationRules: COPYRIGHT_RULES_KO,
  writerRole: WRITER_ROLE_KO,
  reviewRules: REVIEW_RULES_KO,
  lightRules: LIGHT_RULES_KO,
});
