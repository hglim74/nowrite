import 'server-only';

// 장르 템플릿 4종과 아크 기본값 계산(10 8장).
import type { GenreTemplate } from '@/db/schema/enums';

import { PromptTemplateError } from '../prompts/render';
import { FANTASY } from './fantasy';
import { MODERN_FANTASY } from './modern-fantasy';
import { ROMANCE_FANTASY } from './romance-fantasy';
import type { GenreTemplateDef } from './types';
import { WUXIA } from './wuxia';

export const GENRE_TEMPLATE_DEFS: Readonly<Record<GenreTemplate, GenreTemplateDef>> = Object.freeze(
  {
    romance_fantasy: ROMANCE_FANTASY,
    modern_fantasy: MODERN_FANTASY,
    wuxia: WUXIA,
    fantasy: FANTASY,
  },
);

export function getGenreTemplate(id: GenreTemplate): GenreTemplateDef {
  return GENRE_TEMPLATE_DEFS[id];
}

export interface ArcRange {
  name: string;
  goal: string;
  from: number;
  to: number;
}

// 10 8.2(D-149). m = min(k, T), end_i = max(end_{i-1} + 1, round(T × 누적 % / 100)), 마지막 끝 = T.
// 반올림은 0.5 올림을 정수 연산으로 한다. 뒤 아크가 비지 않도록 end_i ≤ T − (m − i)로 묶는다(D-596).
export function arcDefaultsFor(
  template: Pick<GenreTemplateDef, 'arcDefaults'>,
  totalEpisodes: number,
): ArcRange[] {
  if (!Number.isInteger(totalEpisodes) || totalEpisodes < 1) {
    throw new PromptTemplateError(`총 회차는 1 이상의 정수여야 합니다: ${String(totalEpisodes)}`);
  }
  const total = template.arcDefaults.reduce((sum, arc) => sum + arc.percent, 0);
  if (total !== 100) {
    throw new PromptTemplateError(`arcDefaults percent 합이 100이 아닙니다: ${String(total)}`);
  }

  const arcs = template.arcDefaults.slice(0, Math.min(template.arcDefaults.length, totalEpisodes));
  const m = arcs.length;
  const ranges: ArcRange[] = [];
  let prevEnd = 0;
  let cumulative = 0;
  arcs.forEach((arc, index) => {
    cumulative += arc.percent;
    const i = index + 1;
    const rounded = Math.floor((2 * totalEpisodes * cumulative + 100) / 200);
    const end =
      i === m ? totalEpisodes : Math.min(Math.max(prevEnd + 1, rounded), totalEpisodes - (m - i));
    ranges.push({ name: arc.name, goal: arc.goal, from: prevEnd + 1, to: end });
    prevEnd = end;
  });
  return ranges;
}

export { renderGenreDocumentGuidance, renderGenreEpisodeGuidance } from './guidance';
export { type GenreTemplateDef, GenreTemplateSchema } from './types';
