import 'server-only';

// 프로젝트 설정 블록(10 2.4). 모든 생성 작업의 messages[0]에 들어간다(09 7.2.1 항목 4, 7.4.1 항목 2).
// 도메인 타입은 import하지 않는다(01 3.3-7). 허용 범위는 호출부가 03 FR-102 계산식으로 구해 넘긴다.
import { z } from 'zod';

import {
  header,
  PromptTemplateError,
  renderTemplate,
  sanitizeUserText,
  wrapUserInstruction,
} from '../render';

const count = z.number().int().nonnegative();

// 입력 범위(03 FR-102)는 프로젝트 저장 때 검증한다. 렌더러는 블록을 만들 수 있는 최소 조건만 본다.
export const ProjectSettingsVars = z
  .strictObject({
    settingsRev: count,
    genreLabel: z.string().min(1),
    keywords: z.array(z.string()),
    forbiddenElements: z.array(z.string()),
    totalEpisodes: z.number().int().positive(),
    charsPerEpisodeMin: z.number().int().positive(),
    charsPerEpisodeMax: z.number().int().positive(),
    allowedMin: count,
    allowedMax: count,
    ideaMemo: z.string(),
    beatTargets: z.array(z.number().int().positive()).nullable(), // 본문 생성(episode variant)만, 그 밖은 null
  })
  .refine(
    (v) => v.charsPerEpisodeMin <= v.charsPerEpisodeMax,
    'charsPerEpisodeMin ≤ charsPerEpisodeMax',
  )
  .refine((v) => v.allowedMin <= v.allowedMax, 'allowedMin ≤ allowedMax');
export type ProjectSettingsVars = z.infer<typeof ProjectSettingsVars>;

// document_brief = ① 작품 기획서(기획 메모 포함), document = ②~⑥(D-598).
export const PROJECT_SETTINGS_VARIANTS = ['document_brief', 'document', 'episode', 'plan'] as const;
export type ProjectSettingsVariant = (typeof PROJECT_SETTINGS_VARIANTS)[number];

const GENRE_LINE = '- 장르: {{genreLabel}}';
const KEYWORDS_LINE = '- 키워드: {{keywords}}';
const FORBIDDEN_LINE = '- 금지 요소: {{forbiddenElements}}';
const TOTAL_LINE = '- 총 회차: {{totalEpisodes}}화';
const LENGTH_LINE =
  '- 1회 분량: 목표 {{min}}~{{max}}자, 허용 {{allowedMin}}~{{allowedMax}}자(공백 포함, 줄바꿈 제외)';
const BEAT_TARGETS_LINE = '- 비트별 목표 분량: {{beatTargets}}자';
const IDEA_MEMO_TPL = '[기획 메모]\n{{ideaMemo}}';

// 천 단위 쉼표(10 2.4 예 `1,100 / 2,200자`). 런타임 로캘에 기대지 않는다.
const formatCount = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

// 키워드·금지 요소도 사용자 입력이라 마커 위조만 막는다. 항목은 줄이거나 빼지 않는다(09 7.4.2).
const joinItems = (items: readonly string[]): string => items.map(sanitizeUserText).join(', ');

export function renderProjectSettings(
  settings: ProjectSettingsVars,
  variant: ProjectSettingsVariant,
): string {
  const parsed = ProjectSettingsVars.safeParse(settings);
  if (!parsed.success) {
    throw new PromptTemplateError(`renderProjectSettings 입력 오류: ${parsed.error.message}`);
  }
  const v = parsed.data;

  const genre = renderTemplate(GENRE_LINE, { genreLabel: v.genreLabel });
  const keywords = renderTemplate(KEYWORDS_LINE, { keywords: joinItems(v.keywords) });
  const forbidden = renderTemplate(FORBIDDEN_LINE, {
    forbiddenElements: v.forbiddenElements.length > 0 ? joinItems(v.forbiddenElements) : '없음',
  });
  const total = renderTemplate(TOTAL_LINE, { totalEpisodes: formatCount(v.totalEpisodes) });
  const length = renderTemplate(LENGTH_LINE, {
    min: formatCount(v.charsPerEpisodeMin),
    max: formatCount(v.charsPerEpisodeMax),
    allowedMin: formatCount(v.allowedMin),
    allowedMax: formatCount(v.allowedMax),
  });

  const lines = [header('프로젝트 설정', `project@rev${String(v.settingsRev)}`)];
  switch (variant) {
    case 'document_brief':
    case 'document':
      lines.push(genre, keywords, forbidden, total, length);
      if (variant === 'document_brief' && v.ideaMemo.trim() !== '') {
        lines.push(wrapUserInstruction(renderTemplate(IDEA_MEMO_TPL, { ideaMemo: v.ideaMemo })));
      }
      break;
    case 'episode':
      lines.push(genre, keywords, forbidden, length);
      if (v.beatTargets !== null && v.beatTargets.length > 0) {
        lines.push(
          renderTemplate(BEAT_TARGETS_LINE, {
            beatTargets: v.beatTargets.map(formatCount).join(' / '),
          }),
        );
      }
      break;
    case 'plan':
      lines.push(genre, forbidden, total);
      break;
  }
  return lines.join('\n');
}
