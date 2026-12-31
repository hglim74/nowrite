// 14 3.3③: 장르 4종 × 렌더 결과 스냅샷(10 10.3-2). 스냅샷이 바뀌면 check-prompt-version이 PROMPT_VERSION 증가를 요구한다.
// 스냅샷 머리에 PROMPT_VERSION을 넣지 않는다. 버전만 올린 커밋은 스냅샷을 바꾸지 않는다(D-589).
import { describe, expect, it } from 'vitest';

import { DOCUMENT_TYPES } from '@/db/schema/enums';
import {
  buildSystemA,
  getGenreTemplate,
  PROJECT_SETTINGS_VARIANTS,
  PROMPT_REGISTRY,
  renderGenreDocumentGuidance,
  renderGenreEpisodeGuidance,
  renderProjectSettings,
} from '@/server/llm';

import { projectSettingsFor, promptVarsFor, SNAPSHOT_GENRES } from './fixtures/prompt-vars';

const snapshotPath = (...parts: string[]): string =>
  `./__snapshots__/render/${parts.join('/')}.txt`;

describe('14 3.3③ 렌더 스냅샷: 공통 시스템 블록(10 2.1~2.3)', () => {
  it('14 3.3③: 블록 A generation', async () => {
    await expect(buildSystemA('generation').text).toMatchFileSnapshot(
      snapshotPath('system-a', 'generation'),
    );
  });

  it('14 3.3③: 블록 A_light', async () => {
    await expect(buildSystemA('light').text).toMatchFileSnapshot(snapshotPath('system-a', 'light'));
  });

  it.each(SNAPSHOT_GENRES)('14 3.3③: 블록 A_review × %s', async (genre) => {
    await expect(buildSystemA('review', getGenreTemplate(genre)).text).toMatchFileSnapshot(
      snapshotPath('system-a', `review.${genre}`),
    );
  });
});

describe.each(SNAPSHOT_GENRES)('14 3.3③ 렌더 스냅샷: 장르 %s', (genre) => {
  const template = getGenreTemplate(genre);

  it.each(PROJECT_SETTINGS_VARIANTS)('14 3.3③: renderProjectSettings(%s)', async (variant) => {
    await expect(renderProjectSettings(projectSettingsFor(genre), variant)).toMatchFileSnapshot(
      snapshotPath(genre, `project-settings.${variant}`),
    );
  });

  it.each(DOCUMENT_TYPES)('14 3.3③: renderGenreDocumentGuidance(%s)', async (docType) => {
    await expect(renderGenreDocumentGuidance(template, docType)).toMatchFileSnapshot(
      snapshotPath(genre, `document-guidance.${docType}`),
    );
  });

  it('14 3.3③: renderGenreEpisodeGuidance', async () => {
    await expect(renderGenreEpisodeGuidance(template)).toMatchFileSnapshot(
      snapshotPath(genre, 'episode-guidance'),
    );
  });

  // 레지스트리는 T-206 이후 작업이 채운다(D-586). 등록되면 코드별 고정 입력으로 렌더해 스냅샷을 만든다.
  it('14 3.3③: PROMPT_REGISTRY 전 항목', async () => {
    for (const [code, prompt] of PROMPT_REGISTRY) {
      const vars = prompt.varsSchema.parse(promptVarsFor(code, genre));
      await expect(prompt.render(vars)).toMatchFileSnapshot(snapshotPath(genre, `prompt.${code}`));
    }
  });
});
