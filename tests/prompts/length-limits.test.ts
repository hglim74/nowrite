// 14 3.3④: 작업 지시 길이 상한(10 1.2-6). 문서 8,000자, 본문·재조정 5,000자. 4장르 × 전 템플릿 초과 0건.
// 글자 수는 String#length로 센다. 템플릿·고정 입력은 모두 BMP 문자다(D-595).
import { describe, expect, it } from 'vitest';

import { DOCUMENT_TYPES } from '@/db/schema/enums';
import {
  getGenreTemplate,
  PROMPT_REGISTRY,
  renderGenreDocumentGuidance,
  renderGenreEpisodeGuidance,
  renderProjectSettings,
} from '@/server/llm';

import {
  INSTRUCTION_LIMITS,
  projectSettingsFor,
  promptVarsFor,
  SNAPSHOT_GENRES,
} from './fixtures/prompt-vars';

const DOCUMENT_LIMIT = 8000;
const EPISODE_LIMIT = 5000;

describe.each(SNAPSHOT_GENRES)('14 3.3④ 작업 지시 길이 상한: 장르 %s', (genre) => {
  const template = getGenreTemplate(genre);
  const settings = projectSettingsFor(genre);

  it.each(DOCUMENT_TYPES)('14 3.3④: %s 장르 문서 지침 + 프로젝트 설정 ≤ 8,000자', (docType) => {
    const variant = docType === 'project_brief' ? 'document_brief' : 'document';
    const text = [
      renderProjectSettings(settings, variant),
      renderGenreDocumentGuidance(template, docType),
    ].join('\n\n');
    expect(text.length).toBeLessThanOrEqual(DOCUMENT_LIMIT);
  });

  it('14 3.3④: 장르 회차 지침 + 프로젝트 설정(episode) ≤ 5,000자', () => {
    const text = [
      renderProjectSettings(settings, 'episode'),
      renderGenreEpisodeGuidance(template),
    ].join('\n\n');
    expect(text.length).toBeLessThanOrEqual(EPISODE_LIMIT);
  });

  // 레지스트리 항목은 task에 따라 상한을 고른다. 상한이 없는 심사·경량 작업은 건너뛴다(D-602).
  it('14 3.3④: PROMPT_REGISTRY 전 항목 ≤ task별 상한', () => {
    const over: string[] = [];
    for (const [code, prompt] of PROMPT_REGISTRY) {
      const limit = INSTRUCTION_LIMITS[prompt.task];
      if (limit === undefined) continue;
      const length = prompt.render(prompt.varsSchema.parse(promptVarsFor(code, genre))).length;
      if (length > limit) over.push(`${code}: ${String(length)} > ${String(limit)}`);
    }
    expect(over).toEqual([]);
  });
});
