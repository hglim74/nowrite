import { describe, expect, it } from 'vitest';

import { COPYRIGHT_RULES_KO, LIGHT_RULES_KO, REVIEW_RULES_KO, WRITER_ROLE_KO } from '@/server/llm';

import { readSpecSection } from '../helpers/spec-table';

const SPEC_10 = 'spec/design/10-prompts-templates.md';

const firstTextBlock = (section: string): string => {
  const match = /```text\n([\s\S]*?)\n```/.exec(section);
  if (!match?.[1]) throw new Error('```text 블록을 찾지 못함');
  return match[1];
};

const specBlock = (headingPrefix: string): string =>
  firstTextBlock(readSpecSection(SPEC_10, headingPrefix));

const GENRE_HEADER = '\n\n[장르 관용 요소 · ';

describe('공통 시스템 블록 원문(14 3.3⑤, 10 2.1~2.3)', () => {
  it('14 3.3⑤: WRITER_ROLE_KO가 10 2.1.2 코드 블록과 같다', () => {
    expect(WRITER_ROLE_KO).toBe(specBlock('#### 2.1.2'));
  });

  it('14 3.3⑤: REVIEW_RULES_KO가 10 2.2 코드 블록의 장르 머리표 앞부분과 같다', () => {
    const block = specBlock('### 2.2');
    const cut = block.indexOf(GENRE_HEADER);
    expect(cut).toBeGreaterThan(0);
    expect(REVIEW_RULES_KO).toBe(block.slice(0, cut));
    expect(REVIEW_RULES_KO).not.toContain('[장르 관용 요소');
  });

  it('14 3.3⑤: LIGHT_RULES_KO가 10 2.3 코드 블록과 같다', () => {
    expect(LIGHT_RULES_KO).toBe(specBlock('### 2.3'));
  });

  it('14 3.3⑤: 상수는 끝 줄바꿈이 없고 자리표시자·가변 값을 담지 않는다(09 9.2-2)', () => {
    for (const text of [COPYRIGHT_RULES_KO, WRITER_ROLE_KO, REVIEW_RULES_KO, LIGHT_RULES_KO]) {
      expect(text.endsWith('\n')).toBe(false);
      expect(text).not.toMatch(/\{\{|\}\}/);
    }
  });

  it('14 3.3⑤ FR-413: 블록 A(생성) 원문은 2,400자 이하다(10 2.1, D-590)', () => {
    expect(`${COPYRIGHT_RULES_KO}\n\n${WRITER_ROLE_KO}`.length).toBeLessThanOrEqual(2400);
  });
});
