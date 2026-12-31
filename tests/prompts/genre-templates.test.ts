import { describe, expect, it } from 'vitest';

import { DOCUMENT_TYPES, GENRE_TEMPLATES } from '@/db/schema/enums';
import {
  GENRE_TEMPLATE_DEFS,
  GenreTemplateSchema,
  getGenreTemplate,
  renderGenreDocumentGuidance,
  renderGenreEpisodeGuidance,
} from '@/server/llm';

import { readSpecSection } from '../helpers/spec-table';

const SPEC_10 = 'spec/design/10-prompts-templates.md';
const SECTIONS = {
  romance_fantasy: '### 8.3',
  modern_fantasy: '### 8.4',
  wuxia: '### 8.5',
  fantasy: '### 8.6',
} as const;

// 명세 표의 `| 항목 | 내용 |` 행을 키 → 값으로 읽는다.
const specRows = (section: string): Map<string, string> =>
  new Map(
    [...section.matchAll(/^\| ([A-Za-z_.]+) \| (.*) \|$/gm)].map((m) => [m[1] ?? '', m[2] ?? '']),
  );

describe.each(GENRE_TEMPLATES)('장르 템플릿 %s(14 3.3⑥, 10 8장)', (id) => {
  const template = getGenreTemplate(id);
  const section = readSpecSection(SPEC_10, SECTIONS[id]);
  const rows = specRows(section);

  it('14 3.3⑥: GenreTemplate.parse()를 통과하고 id·version이 맞다', () => {
    expect(() => GenreTemplateSchema.parse(template)).not.toThrow();
    expect(template.id).toBe(id);
    expect(template.version).toBe(`${id}@2`);
    expect(GENRE_TEMPLATE_DEFS[id]).toBe(template);
  });

  it('14 3.3⑥: arcDefaults percent 합이 100이다', () => {
    expect(template.arcDefaults.reduce((sum, arc) => sum + arc.percent, 0)).toBe(100);
  });

  it('14 3.3⑥: conventionalElements 이름 중복이 없고 개수가 명세와 같다', () => {
    const names = template.conventionalElements.map((el) => el.name);
    expect(new Set(names).size).toBe(names.length);
    const declared = /^conventionalElements\((\d+)\): (.*)$/m.exec(section);
    expect(names.length).toBe(Number(declared?.[1]));
    const specText = template.conventionalElements
      .map((el) => `${el.name} — ${el.description}`)
      .join(' / ');
    expect(specText).toBe(declared?.[2]);
  });

  it('14 3.3⑥: documentGuidance에 문서 6종 키가 모두 있고 명세 문구와 같다', () => {
    expect(Object.keys(template.documentGuidance).sort()).toEqual([...DOCUMENT_TYPES].sort());
    for (const docType of DOCUMENT_TYPES) {
      expect(template.documentGuidance[docType]).toBe(rows.get(`documentGuidance.${docType}`));
    }
    expect(template.episodeGuidance).toBe(rows.get('episodeGuidance'));
  });

  it('10 8.1: 표의 나머지 항목도 명세와 글자까지 같다', () => {
    expect(template.label).toBe(rows.get('label'));
    expect(template.description).toBe(rows.get('description'));
    expect(template.cardConventions.join(', ')).toBe(rows.get('cardConventions'));
    expect(template.conventionGuide.use.join(' / ')).toBe(rows.get('conventionGuide.use'));
    expect(template.conventionGuide.avoid.join(' / ')).toBe(rows.get('conventionGuide.avoid'));

    const circle = ['①', '②', '③', '④', '⑤', '⑥'];
    const required = template.requiredSettings
      .map((r) => `${circle[DOCUMENT_TYPES.indexOf(r.docType)] ?? '?'} ${r.section}: ${r.item}`)
      .join(' / ');
    expect(required).toBe(rows.get('requiredSettings'));

    const s = template.styleDefaults;
    expect(
      `${s.pov}, ${s.tense}, 문장 ${s.sentenceLength.join('-')}자, 문단 ${s.sentencesPerParagraph.join('-')}문장, 대사 ${s.dialogueRatio.join('-')}%`,
    ).toBe(rows.get('styleDefaults'));

    const arcs = template.arcDefaults
      .map((a, i) => `${String(i + 1)} ${a.name} ${String(a.percent)}% "${a.goal}"`)
      .join(' / ');
    expect(arcs).toBe(rows.get('arcDefaults'));
  });

  it('템플릿 객체는 중첩까지 얼어 있다', () => {
    expect(Object.isFrozen(template)).toBe(true);
    expect(Object.isFrozen(template.conventionalElements)).toBe(true);
    expect(Object.isFrozen(template.conventionalElements[0])).toBe(true);
    expect(Object.isFrozen(template.documentGuidance)).toBe(true);
  });
});

describe('장르 지침 렌더(10 8.1·8.7)', () => {
  const wuxia = getGenreTemplate('wuxia');

  it('10 8.7: 무협 ② 지침은 worldbuilding 필수 설정 4줄과 문서 지침만 담는다', () => {
    const text = renderGenreDocumentGuidance(wuxia, 'worldbuilding');
    const required = wuxia.requiredSettings.filter((r) => r.docType === 'worldbuilding');
    expect(required).toHaveLength(4);
    expect(text).toBe(
      [
        '[장르 필수 설정 — 반드시 다룬다]',
        ...required.map((r) => `- ${r.section}: ${r.item}`),
        '',
        '[장르 문서 지침 — 무협]',
        wuxia.documentGuidance.worldbuilding,
      ].join('\n'),
    );
    expect(text).not.toContain('[장르 관습');
  });

  it('10 8.1: 관습 가이드는 ①④⑤에만 붙는다', () => {
    for (const docType of DOCUMENT_TYPES) {
      const has = renderGenreDocumentGuidance(wuxia, docType).includes(
        '[장르 관습 — 쓸 것 / 피할 상투]',
      );
      expect(has).toBe(['project_brief', 'arc_structure', 'episode_outline'].includes(docType));
    }
  });

  it('10 8.1: 필수 설정 행이 없는 문서는 필수 설정 목록을 넣지 않는다', () => {
    const text = renderGenreDocumentGuidance(wuxia, 'episode_outline');
    expect(text).not.toContain('[장르 필수 설정');
    expect(text.startsWith('[장르 관습 — 쓸 것 / 피할 상투]\n쓸 것:\n- ')).toBe(true);
    expect(text.endsWith(wuxia.documentGuidance.episode_outline)).toBe(true);
  });

  it('10 8.1: 회차 지침은 episodeGuidance를 머리표와 함께 돌려준다', () => {
    for (const id of GENRE_TEMPLATES) {
      const t = getGenreTemplate(id);
      expect(renderGenreEpisodeGuidance(t)).toBe(
        `[장르 회차 지침 — ${t.label}]\n${t.episodeGuidance}`,
      );
    }
  });

  it('렌더 결과에 미치환 자리표시자가 없다', () => {
    for (const id of GENRE_TEMPLATES) {
      const t = getGenreTemplate(id);
      for (const docType of DOCUMENT_TYPES) {
        expect(renderGenreDocumentGuidance(t, docType)).not.toMatch(/\{\{|\}\}/);
      }
    }
  });
});
