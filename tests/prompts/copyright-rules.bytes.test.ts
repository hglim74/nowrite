import { describe, expect, it } from 'vitest';

import { COPYRIGHT_RULES_KO } from '@/server/llm';

import { readSpecSection } from '../helpers/spec-table';

// 절 안의 첫 ```text 코드 블록 본문(끝 줄바꿈 제외).
const firstTextBlock = (section: string): string => {
  const match = /```text\n([\s\S]*?)\n```/.exec(section);
  if (!match?.[1]) throw new Error('```text 블록을 찾지 못함');
  return match[1];
};

const bytes = (text: string): Buffer => Buffer.from(text, 'utf8');

describe('저작권 고정 규칙 원문(14 3.3⑤, FR-413)', () => {
  it('14 3.3⑤ FR-413: COPYRIGHT_RULES_KO가 06 FR-413 코드 블록과 바이트 단위로 같다', () => {
    const spec = firstTextBlock(
      readSpecSection('spec/requirements/06-fr-copyright.md', '### FR-413'),
    );
    expect(bytes(COPYRIGHT_RULES_KO).equals(bytes(spec))).toBe(true);
  });

  it('14 3.3⑤ FR-413: 10 2.1.1 코드 블록도 같은 바이트다', () => {
    const spec = firstTextBlock(
      readSpecSection('spec/design/10-prompts-templates.md', '#### 2.1.1'),
    );
    expect(bytes(COPYRIGHT_RULES_KO).equals(bytes(spec))).toBe(true);
  });

  it('14 3.3⑤ FR-413: 규칙 7개를 번호 순서대로 담고 끝 줄바꿈이 없다', () => {
    const numbered = COPYRIGHT_RULES_KO.split('\n')
      .slice(1)
      .map((line) => /^(\d+)\. /.exec(line)?.[1]);
    expect(numbered).toEqual(['1', '2', '3', '4', '5', '6', '7']);
    expect(COPYRIGHT_RULES_KO.endsWith('\n')).toBe(false);
  });
});
