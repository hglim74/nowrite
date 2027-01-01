import 'server-only';

// ⑤ 회차별 아웃라인 분할 생성 규칙(09 7.2.3, 10 3.6, D-127·D-139). 분할 범위 계산, 분할 출력 범위 검사,
// 연결용 앞 항목·범위 떡밥 행·revise 현재 항목 추출, 분할 결과 병합을 순수 함수로 둔다. LLM은 모른다.
import type { StructureWarning } from '@/db/schema/json-types';

import {
  type ArcStructureParsed,
  type EpisodeOutlineParsed,
  parseDocument,
  validateDocumentStructure,
} from './structure';
import { charLength, normalizeNewlines } from './structure/markdown';

// 09 7.2.3-1·2 한 호출 최대 회차 수
export const OUTLINE_SPLIT_MAX_EPISODES = 40;
export const OUTLINE_SECTION_TITLE = '회차별 아웃라인';

export interface EpisodeRange {
  from: number;
  to: number;
}

type Foreshadowing = NonNullable<ArcStructureParsed['foreshadowing']>[number];
type OutlineEpisode = NonNullable<EpisodeOutlineParsed['episodes']>[number];

// ⑤ 맥락에 쓰는 ④ 승인본 파싱 결과. 표를 읽지 못하면 null이다.
export interface OutlineArcPlan {
  arcs: EpisodeRange[] | null;
  foreshadowing: Foreshadowing[] | null;
}

export function outlineArcPlanOf(arcContent: string): OutlineArcPlan {
  const parsed = parseDocument('arc_structure', arcContent);
  if (parsed.type !== 'arc_structure') return { arcs: null, foreshadowing: null };
  return {
    arcs: parsed.data.arcs?.map(({ from, to }) => ({ from, to })) ?? null,
    foreshadowing: parsed.data.foreshadowing,
  };
}

const chunk = ({ from, to }: EpisodeRange): EpisodeRange[] => {
  const out: EpisodeRange[] = [];
  for (let start = from; start <= to; start += OUTLINE_SPLIT_MAX_EPISODES) {
    out.push({ from: start, to: Math.min(to, start + OUTLINE_SPLIT_MAX_EPISODES - 1) });
  }
  return out;
};

// 09 7.2.3-1·2. 40화 이하면 1회, 넘으면 ④ 아크 시작 회차를 경계로 1~total을 나누고 40화 넘는 구간은 다시 나눈다.
// 아크 표가 빈틈·겹침·총 회차 밖 범위를 가져도 1~total을 빠짐없이 한 번씩 덮도록 시작 회차만 경계로 쓴다(D-728).
export function planOutlineSplits(
  arcs: readonly EpisodeRange[] | null,
  totalEpisodes: number,
): EpisodeRange[] {
  if (totalEpisodes <= OUTLINE_SPLIT_MAX_EPISODES) return [{ from: 1, to: totalEpisodes }];
  const starts = new Set<number>([1]);
  for (const arc of arcs ?? []) {
    if (arc.from > 1 && arc.from <= totalEpisodes) starts.add(arc.from);
  }
  const sorted = [...starts].sort((a, b) => a - b);
  return sorted.flatMap((from, index) =>
    chunk({ from, to: (sorted[index + 1] ?? totalEpisodes + 1) - 1 }),
  );
}

const withSection = (items: string) => `## ${OUTLINE_SECTION_TITLE}\n\n${items}`;

const episodesOf = (items: string): OutlineEpisode[] => {
  const parsed = parseDocument('episode_outline', withSection(items));
  return parsed.type === 'episode_outline' ? (parsed.data.episodes ?? []) : [];
};

const H2_LINE = /^ {0,3}## /m;

// 09 7.2.3-4 분할 출력 검사. H2 금지(D-139), from~to 번호 정확히 한 번씩 오름차순, 항목 형식(format_invalid)·
// ④ 떡밥 ID. 위반은 재요청 메시지로 쓴다. 회차 수 범위 검사(range_invalid)는 분할 범위 기준으로 여기서 한다.
export function checkOutlinePart(
  items: string,
  range: EpisodeRange,
  project: {
    forbiddenElements: readonly string[];
    approvedForeshadowingIds: readonly string[] | null;
  },
): StructureWarning[] {
  const section = OUTLINE_SECTION_TITLE;
  if (H2_LINE.test(items)) {
    return [
      {
        code: 'format_invalid',
        section,
        message: '"## " 제목을 쓰지 말고 "### n화: 회차 제목" 항목만 쓰세요.',
      },
    ];
  }
  const warnings = validateDocumentStructure('episode_outline', withSection(items), {
    totalEpisodes: range.to,
    forbiddenElements: project.forbiddenElements,
    approvedForeshadowingIds: project.approvedForeshadowingIds,
  }).filter((w) => w.code === 'section_missing' || w.code === 'format_invalid');

  const numbers = episodesOf(items).map((e) => e.episode);
  const expected = Array.from({ length: range.to - range.from + 1 }, (_, i) => range.from + i);
  if (numbers.join(',') !== expected.join(',')) {
    const seen = new Set(numbers);
    const missing = expected.filter((n) => !seen.has(n));
    const outside = [...seen].filter((n) => n < range.from || n > range.to);
    const problems = [
      missing.length > 0 ? `${missing.map(String).join(', ')}화 누락` : '',
      outside.length > 0 ? `${outside.map(String).join(', ')}화는 범위 밖` : '',
    ].filter((p) => p !== '');
    warnings.push({
      code: 'range_invalid',
      section,
      message: `${String(range.from)}~${String(range.to)}화 항목을 번호 오름차순으로 한 번씩만 쓰세요${
        problems.length > 0 ? `(${problems.join(', ')})` : '(중복 또는 순서 오류)'
      }.`,
    });
  }
  return warnings;
}

// 09 7.2.3-3 연결용 앞 항목: 직전 분할의 마지막 3개 항목, 합계 1,050자 이하(넘으면 앞 항목부터 뺀다).
export function lastOutlineItems(items: string, count: number, maxChars: number): string | null {
  const raws = episodesOf(items)
    .slice(-count)
    .map((e) => e.raw);
  while (raws.length > 1 && charLength(raws.join('\n\n')) > maxChars) raws.shift();
  const joined = raws.join('\n\n');
  if (joined === '') return null;
  return charLength(joined) > maxChars ? Array.from(joined).slice(-maxChars).join('') : joined;
}

// 10 3.6 foreshadowingRows: 심는·회수 회차가 범위 안인 ④ 떡밥 행. 없으면 "없음".
export function foreshadowingRowsFor(
  foreshadowing: readonly Foreshadowing[] | null,
  range: EpisodeRange,
): string {
  const inRange = (n: number | null) => n !== null && n >= range.from && n <= range.to;
  const rows = (foreshadowing ?? []).filter(
    (f) => inRange(f.plantEpisode) || inRange(f.resolveEpisode),
  );
  if (rows.length === 0) return '없음';
  return [
    '| ID | 떡밥 | 심는 회차 | 회수 회차 |',
    '|---|---|---|---|',
    ...rows.map(
      (f) =>
        `| ${f.id} | ${f.content} | ${String(f.plantEpisode)} | ${
          f.resolveEpisode === null ? '미회수' : String(f.resolveEpisode)
        } |`,
    ),
  ].join('\n');
}

// ⑤ revise 현재 버전 중 범위 항목(D-728). 항목을 읽지 못하면 현재 버전 전문을 그대로 쓴다.
export function outlineItemsInRange(content: string, range: EpisodeRange): string {
  const parsed = parseDocument('episode_outline', content);
  const episodes = parsed.type === 'episode_outline' ? (parsed.data.episodes ?? []) : [];
  if (episodes.length === 0) return content;
  const picked = episodes.filter((e) => e.episode >= range.from && e.episode <= range.to);
  return picked.length === 0 ? '(이 범위 항목 없음)' : picked.map((e) => e.raw).join('\n\n');
}

// 09 7.2.3-5 병합: 분할 결과를 번호순(분할 순서)으로 이어 붙이고 `## 회차별 아웃라인` 제목을 붙인다(D-139).
export const mergeOutlineParts = (parts: readonly string[]): string =>
  withSection(parts.map((part) => normalizeNewlines(part).trim()).join('\n\n'));
