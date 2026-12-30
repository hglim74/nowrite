// 고정 블록 A 문자열 출처(09 9.1, D-386). caching.ts#buildSystemA가 이 값만 읽어 블록을 만든다.
// 임시 기본값이다. T-202가 실제 원문(copyright-rules.ko.ts·prompts/shared/writer-role.ko.ts·심사/경량 공통 규칙)으로 교체하고,
// 원문을 바꾸는 커밋은 PROMPT_VERSION을 올린다(09 9.4). 시각·jobId·프로젝트 ID 같은 가변 값은 넣지 않는다(09 9.2-2).

export interface SystemBlockSources {
  // 블록 A(생성): 저작권 고정 규칙 상수(06 FR-413)
  generationRules: string;
  // 블록 A(생성): 공통 작가 역할 문구
  writerRole: string;
  // 블록 A_review: 심사 공통 규칙
  reviewRules: string;
  // 블록 A_light: 입력 필터·요약 공통 규칙
  lightRules: string;
}

export const DEFAULT_SYSTEM_BLOCK_SOURCES: Readonly<SystemBlockSources> = Object.freeze({
  generationRules: '[임시 저작권 고정 규칙] 기존 작품의 문장·고유 설정·고유 명칭을 옮기지 않는다.',
  writerRole:
    '[임시 작가 역할] 당신은 한국어 웹소설 작가다. 기획 문서를 따르고 지시된 형식으로만 답한다.',
  reviewRules: '[임시 심사 공통 규칙] 근거 문장을 인용하고 지정된 출력 스키마로만 답한다.',
  lightRules: '[임시 경량 공통 규칙] 입력을 요약·분류하고 지정된 출력 스키마로만 답한다.',
});
