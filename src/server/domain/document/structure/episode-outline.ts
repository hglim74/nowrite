import 'server-only';

// ⑤ 회차별 아웃라인(03 FR-115) 파싱·구조 검사.
import type { StructureCollector } from './collector';
import { charLength, formatEpisodeNumbers, parseFields, splitCommaList, splitH3 } from './markdown';
import type { EpisodeOutlineParsed } from './parsed';

const S = { episodes: '회차별 아웃라인' } as const;

const REQUIRED_FIELDS = ['핵심 사건', '등장인물', '절단 신공', '회수할 떡밥'] as const;
const MAX_ITEM_CHARS = 350;
const NONE = '없음';
// "12화: 제목", "12화 - 제목", "12화"
const EPISODE_TITLE = /^(\d+)\s*화\s*(?:[:：\-–—]\s*(.*))?$/;

type Episode = NonNullable<EpisodeOutlineParsed['episodes']>[number];

// 떡밥 ID 목록 필드. "없음" → [], 필드가 없으면 null.
const idList = (value: string | undefined): string[] | null => {
  if (value === undefined) return null;
  return value === NONE ? [] : splitCommaList(value);
};

const optional = (value: string | undefined): string | null =>
  value === undefined || value === '' ? null : value;

// 1~total 번호가 정확히 1번씩인지. 메시지 예 "37화 누락, 12화 중복".
const checkEpisodeNumbers = (
  c: StructureCollector,
  numbers: readonly number[],
  total: number,
): void => {
  const seen = new Map<number, number>();
  for (const n of numbers) seen.set(n, (seen.get(n) ?? 0) + 1);
  const missing: number[] = [];
  for (let n = 1; n <= total; n += 1) if (!seen.has(n)) missing.push(n);
  const duplicated = [...seen].filter(([, k]) => k > 1).map(([n]) => n);
  const exceeding = [...seen.keys()].filter((n) => n > total);
  const problems: string[] = [];
  if (missing.length > 0) problems.push(`${formatEpisodeNumbers(missing)} 누락`);
  if (duplicated.length > 0) problems.push(`${formatEpisodeNumbers(duplicated)} 중복`);
  if (exceeding.length > 0)
    problems.push(`${formatEpisodeNumbers(exceeding)} 총 회차(${String(total)}화) 초과`);
  if (problems.length > 0) c.warn('range_invalid', S.episodes, `${problems.join(', ')}.`);
};

export const analyzeEpisodeOutline = (c: StructureCollector): EpisodeOutlineParsed => {
  const body = c.section(S.episodes);
  if (body === null) return { episodes: null };

  const episodes: Episode[] = [];
  for (const item of splitH3(body).items) {
    const match = EPISODE_TITLE.exec(item.title);
    const episode = match ? Number(match[1]) : 0;
    if (episode < 1) {
      c.warn(
        'format_invalid',
        S.episodes,
        `"### ${item.title}"은(는) "### n화: 회차 제목" 형식이 아닙니다.`,
      );
      continue;
    }
    const raw = `### ${item.title}\n${item.body}`.trim();
    const fields = parseFields(item.body);
    const entry: Episode = {
      episode,
      title: (match?.[2] ?? '').trim(),
      coreEvent: optional(fields['핵심 사건']),
      characters: fields['등장인물'] === undefined ? null : splitCommaList(fields['등장인물']),
      cliffhanger: optional(fields['절단 신공']),
      resolve: idList(fields['회수할 떡밥']),
      plant: idList(fields['심을 떡밥']),
      raw,
    };
    episodes.push(entry);

    c.requireFields(S.episodes, { title: item.title, fields, body: item.body }, REQUIRED_FIELDS);
    const chars = charLength(raw);
    if (chars > MAX_ITEM_CHARS) {
      c.warn(
        'max_count',
        S.episodes,
        `${String(episode)}화 항목이 ${String(chars)}자입니다. ${String(MAX_ITEM_CHARS)}자 이하여야 합니다.`,
      );
    }
    const approved = c.project?.approvedForeshadowingIds ?? null;
    if (approved !== null) {
      const known = new Set(approved);
      const unknown = [...(entry.resolve ?? []), ...(entry.plant ?? [])].filter(
        (id) => !known.has(id),
      );
      if (unknown.length > 0) {
        c.warn(
          'format_invalid',
          S.episodes,
          `${String(episode)}화: 떡밥 ID ${unknown.map((id) => `"${id}"`).join(', ')}가 ④ 승인본 떡밥 목록에 없습니다.`,
        );
      }
    }
  }

  const total = c.project?.totalEpisodes ?? null;
  if (total !== null)
    checkEpisodeNumbers(
      c,
      episodes.map((e) => e.episode),
      total,
    );
  return { episodes };
};
