import 'server-only';

// ④ 전체 구성(03 FR-114) 파싱·구조 검사.
import { duplicates, formatHeader, headerMatches, type StructureCollector } from './collector';
import { episodeMarker, firstTable, formatEpisodeNumbers, listItems, splitH3 } from './markdown';
import type { ArcStructureParsed } from './parsed';

const S = {
  arcs: '아크 분할',
  majorEvents: '주요 사건',
  twists: '반전',
  endingDirection: '결말 방향',
  foreshadowing: '떡밥 목록',
} as const;

const ARC_HEADER = ['아크', '이름', '회차 범위', '핵심 목표'] as const;
const FORESHADOWING_HEADER = ['ID', '떡밥', '심는 회차', '회수 회차'] as const;
const RANGE = /^(\d+)\s*[-~–]\s*(\d+)$/;
const FORESHADOWING_ID = /^F-\d{3,}$/;
const UNRESOLVED = '미회수';

type Arc = NonNullable<ArcStructureParsed['arcs']>[number];
type Foreshadowing = NonNullable<ArcStructureParsed['foreshadowing']>[number];
type PositionedItem = NonNullable<ArcStructureParsed['twists']>[number];

// 표 셀의 회차 번호("12" 또는 "12화"). 읽지 못하면 null.
export const parseEpisodeCell = (cell: string): number | null => {
  const match = /^(\d+)\s*화?$/.exec(cell.trim());
  return match ? Number(match[1]) : null;
};

// "(n화)" 위치 표기를 뺀 본문과 위치.
const positioned = (line: string): PositionedItem => ({
  text: line.replace(/\s*\(\d+\s*화\)/g, '').trim(),
  episode: episodeMarker(line),
  line,
});

const analyzeArcs = (c: StructureCollector, body: string): Arc[] => {
  const table = firstTable(body);
  if (!table || !headerMatches(table.header, ARC_HEADER)) {
    c.warn('format_invalid', S.arcs, `표 헤더는 "${formatHeader(ARC_HEADER)}"여야 합니다.`);
    return [];
  }
  const arcs: Arc[] = [];
  for (const { cells, row } of table.rows) {
    const [arcCell = '', name = '', rangeCell = '', goal = ''] = cells;
    const arc = /^\d+$/.test(arcCell) ? Number(arcCell) : 0;
    const range = RANGE.exec(rangeCell);
    if (arc < 1) {
      c.warn(
        'format_invalid',
        S.arcs,
        `${String(row)}행: 아크 번호 "${arcCell}"는 1 이상의 정수여야 합니다.`,
      );
    } else if (!range) {
      c.warn(
        'format_invalid',
        S.arcs,
        `${String(row)}행: 회차 범위 "${rangeCell}"는 "시작-끝" 형식이어야 합니다.`,
      );
    } else {
      arcs.push({ arc, name, from: Number(range[1]), to: Number(range[2]), goal });
    }
  }
  c.count(S.arcs, '아크', arcs.length, 1);
  return arcs;
};

// 범위들이 1~total을 빈틈·겹침 없이 오름차순으로 덮는지(03 FR-114).
export const checkArcCoverage = (
  c: StructureCollector,
  arcs: readonly Arc[],
  total: number,
): void => {
  const hits = new Map<number, number>();
  const problems: string[] = [];
  let prevTo = 0;
  for (const arc of arcs) {
    if (arc.from > arc.to)
      problems.push(
        `아크 ${String(arc.arc)}의 범위 ${String(arc.from)}-${String(arc.to)}는 시작이 끝보다 큽니다`,
      );
    else if (arc.from <= prevTo)
      problems.push(`아크 ${String(arc.arc)}의 범위가 오름차순이 아닙니다`);
    for (let n = arc.from; n <= arc.to; n += 1) hits.set(n, (hits.get(n) ?? 0) + 1);
    prevTo = Math.max(prevTo, arc.to);
  }
  const missing: number[] = [];
  for (let n = 1; n <= total; n += 1) if (!hits.has(n)) missing.push(n);
  const duplicated = [...hits].filter(([, k]) => k > 1).map(([n]) => n);
  const exceeding = [...hits.keys()].filter((n) => n < 1 || n > total);
  if (missing.length > 0) problems.push(`${formatEpisodeNumbers(missing)} 누락`);
  if (duplicated.length > 0) problems.push(`${formatEpisodeNumbers(duplicated)} 중복`);
  if (exceeding.length > 0)
    problems.push(`${formatEpisodeNumbers(exceeding)} 총 회차(${String(total)}화) 초과`);
  if (problems.length > 0) c.warn('range_invalid', S.arcs, `${problems.join(', ')}.`);
};

const analyzeForeshadowing = (c: StructureCollector, body: string): Foreshadowing[] => {
  const table = firstTable(body);
  if (!table || !headerMatches(table.header, FORESHADOWING_HEADER)) {
    c.warn(
      'format_invalid',
      S.foreshadowing,
      `표 헤더는 "${formatHeader(FORESHADOWING_HEADER)}"여야 합니다.`,
    );
    return [];
  }
  const total = c.project?.totalEpisodes ?? null;
  const entries: Foreshadowing[] = [];
  for (const { cells, row } of table.rows) {
    const [id = '', content = '', plantCell = '', resolveCell = ''] = cells;
    const plantEpisode = parseEpisodeCell(plantCell);
    const resolveEpisode = resolveCell === UNRESOLVED ? null : parseEpisodeCell(resolveCell);
    if (!FORESHADOWING_ID.test(id)) {
      c.warn(
        'format_invalid',
        S.foreshadowing,
        `${String(row)}행: ID "${id}"는 "F-001" 형식이어야 합니다.`,
      );
      continue;
    }
    if (plantEpisode === null || (resolveEpisode === null && resolveCell !== UNRESOLVED)) {
      c.warn(
        'format_invalid',
        S.foreshadowing,
        `${String(row)}행 ${id}: 심는·회수 회차는 회차 번호(회수는 "${UNRESOLVED}" 가능)여야 합니다.`,
      );
      continue;
    }
    if (resolveEpisode !== null && plantEpisode >= resolveEpisode) {
      c.warn(
        'range_invalid',
        S.foreshadowing,
        `${String(row)}행 ${id}: 심는 회차(${String(plantEpisode)}화)가 회수 회차(${String(resolveEpisode)}화)보다 앞서야 합니다.`,
      );
    }
    const last = Math.max(plantEpisode, resolveEpisode ?? 0);
    if (total !== null && last > total) {
      c.warn(
        'range_invalid',
        S.foreshadowing,
        `${String(row)}행 ${id}: ${String(last)}화는 총 회차(${String(total)}화)를 넘습니다.`,
      );
    }
    entries.push({ id, content, plantEpisode, resolveEpisode });
  }
  c.count(S.foreshadowing, '떡밥 행', table.rows.length, 3);
  for (const id of duplicates(entries.map((e) => e.id))) {
    c.warn('duplicate_entry', S.foreshadowing, `떡밥 ID "${id}"가 2번 이상 나옵니다.`);
  }
  return entries;
};

export const analyzeArcStructure = (c: StructureCollector): ArcStructureParsed => {
  const data: ArcStructureParsed = {
    arcs: null,
    majorEvents: null,
    twists: null,
    endingDirection: null,
    foreshadowing: null,
  };
  const total = c.project?.totalEpisodes ?? null;

  const arcs = c.section(S.arcs);
  if (arcs !== null) {
    data.arcs = analyzeArcs(c, arcs);
    if (total !== null && data.arcs.length > 0) checkArcCoverage(c, data.arcs, total);
  }

  const events = c.section(S.majorEvents);
  if (events !== null) {
    data.majorEvents = splitH3(events).items.map((item) => ({
      arcName: item.title,
      events: listItems(item.body).map(positioned),
    }));
    for (const group of data.majorEvents) {
      c.count(S.majorEvents, `아크 "${group.arcName}"의 사건`, group.events.length, 3);
    }
    const covered = new Set(data.majorEvents.map((g) => g.arcName));
    for (const arc of data.arcs ?? []) {
      if (!covered.has(arc.name))
        c.warn('min_count', S.majorEvents, `아크 "${arc.name}"의 사건이 없습니다.`);
    }
  }

  const twists = c.section(S.twists);
  if (twists !== null) {
    data.twists = listItems(twists).map(positioned);
    c.count(S.twists, '반전', data.twists.length, 1);
    for (const [i, twist] of data.twists.entries()) {
      if (twist.episode === null) {
        c.warn(
          'format_invalid',
          S.twists,
          `${String(i + 1)}번째 반전에 "(n화)" 위치 표기가 없습니다.`,
        );
      } else if (total !== null && twist.episode > total) {
        c.warn(
          'range_invalid',
          S.twists,
          `${String(i + 1)}번째 반전의 위치 ${String(twist.episode)}화는 총 회차(${String(total)}화)를 넘습니다.`,
        );
      }
    }
  }

  const ending = c.section(S.endingDirection);
  if (ending !== null) {
    data.endingDirection = ending;
    c.length(S.endingDirection, '결말 방향', ending, 100, 1_500);
  }

  const foreshadowing = c.section(S.foreshadowing);
  if (foreshadowing !== null) data.foreshadowing = analyzeForeshadowing(c, foreshadowing);

  return data;
};
