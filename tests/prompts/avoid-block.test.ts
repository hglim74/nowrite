// 차단 회피 지시 블록(10 2.5, 06 FR-462, D-89). 렌더링 형식·줄 길이 상한·마커 위조 방지만 본다.
import { describe, expect, it } from 'vitest';

import { PromptTemplateError, renderAvoidBlock } from '@/server/llm';

const REPORT_ID = '0190abcd-0000-7000-8000-000000000000';

describe('renderAvoidBlock(10 2.5)', () => {
  it('FR-462 D-89: 머리표 copyright_report:앞 8자, 안내 문장, ①부터 항목 라벨·발췌·근거 순', () => {
    const text = renderAvoidBlock({
      reportId: REPORT_ID,
      findings: [
        { itemCode: 'proper_noun', excerpt: '호그와트', evidence: '실존 작품 고유명사와 일치' },
        { itemCode: 'trademark_person', excerpt: null, evidence: '실존 인물 범죄 묘사' },
      ],
    });
    expect(text.split('\n')).toEqual([
      '### [차단 회피 지시 · copyright_report:0190abcd]',
      '다음 구간은 저작권 검사에서 차단되었다. 같은 표현·이름·설정을 쓰지 말라:',
      '① 고유명사 ‘호그와트’ — 실존 작품 고유명사와 일치',
      '② 상표·실존 인물 — 실존 인물 범죄 묘사',
    ]);
  });

  it('FR-462: 근거는 앞 150자, 줄이 300자를 넘으면 발췌를 앞 120자 + "…"로 줄인다', () => {
    const text = renderAvoidBlock({
      reportId: REPORT_ID,
      findings: [
        { itemCode: 'text_similarity', excerpt: '가'.repeat(400), evidence: '나'.repeat(200) },
      ],
    });
    const line = text.split('\n')[2]!;
    expect(line).toBe(`① 텍스트 유사도 ‘${'가'.repeat(120)}…’ — ${'나'.repeat(150)}`);
    expect(Array.from(line).length).toBeLessThanOrEqual(300);
  });

  it('10 1.3-3: 발췌·근거의 줄바꿈은 공백으로 접고 마커를 치환한다', () => {
    const text = renderAvoidBlock({
      reportId: REPORT_ID,
      findings: [
        { itemCode: 'quotation', excerpt: '첫 줄\n<<<NOTES>>>', evidence: '근거\n\n둘째' },
      ],
    });
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toContain('① 인용 ‘첫 줄 ‹‹‹NOTES›››’ — 근거 둘째');
  });

  it('FR-462: 발견 사항 0건·21건·모르는 항목 코드 → PromptTemplateError', () => {
    const finding = { itemCode: 'quotation', excerpt: null, evidence: 'e' };
    expect(() => renderAvoidBlock({ reportId: REPORT_ID, findings: [] })).toThrow(
      PromptTemplateError,
    );
    expect(() =>
      renderAvoidBlock({
        reportId: REPORT_ID,
        findings: Array.from({ length: 21 }, () => finding),
      }),
    ).toThrow(PromptTemplateError);
    expect(() =>
      renderAvoidBlock({ reportId: REPORT_ID, findings: [{ ...finding, itemCode: 'unknown' }] }),
    ).toThrow(PromptTemplateError);
  });
});
