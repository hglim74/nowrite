import 'server-only';

// ③ 인물 설정(03 FR-113) 파싱·구조 검사.
import {
  duplicates,
  formatHeader,
  h3Entries,
  headerMatches,
  type StructureCollector,
} from './collector';
import { firstTable } from './markdown';
import type { CharactersParsed, H3Entry } from './parsed';

const S = {
  main: '주연',
  supporting: '조연',
  relationships: '관계도',
  growthArcs: '성장 곡선',
} as const;

const MAIN_FIELDS = ['역할', '나이', '외형', '성격', '목표', '결핍', '말투', '말투 예시'] as const;
const SUPPORTING_FIELDS = ['역할', '나이', '성격', '목표', '주인공과의 관계', '말투 예시'] as const;
const GROWTH_FIELDS = ['시작 상태', '전환점', '도달 상태'] as const;
const RELATIONSHIP_HEADER = ['인물 A', '인물 B', '관계', '변화 방향'] as const;

// 따옴표로 묶은 대사 수(곧은·굽은 큰따옴표, 낫표).
const QUOTED = /"[^"\n]+"|“[^”\n]+”|「[^」\n]+」|『[^』\n]+』/g;
export const countQuotedLines = (text: string): number => text.match(QUOTED)?.length ?? 0;

type Relationship = NonNullable<CharactersParsed['relationships']>[number];

const analyzeRelationships = (
  c: StructureCollector,
  body: string,
  knownNames: ReadonlySet<string> | null,
): Relationship[] => {
  const table = firstTable(body);
  if (!table || !headerMatches(table.header, RELATIONSHIP_HEADER)) {
    c.warn(
      'format_invalid',
      S.relationships,
      `표 헤더는 "${formatHeader(RELATIONSHIP_HEADER)}"여야 합니다.`,
    );
    return [];
  }
  const rows: Relationship[] = [];
  for (const { cells, row } of table.rows) {
    const [a = '', b = '', relation = '', direction = ''] = cells;
    if (a === '' || b === '') {
      c.warn('format_invalid', S.relationships, `${String(row)}행: 인물 A·인물 B가 비어 있습니다.`);
      continue;
    }
    // 주연·조연이 하나도 읽히지 않았으면 이름 대조를 하지 않는다(그 섹션의 경고가 먼저다)
    const unknown = knownNames ? [a, b].filter((name) => !knownNames.has(name)) : [];
    if (unknown.length > 0) {
      c.warn(
        'format_invalid',
        S.relationships,
        `${String(row)}행: ${unknown.map((n) => `"${n}"`).join(', ')}은(는) 주연·조연에 없는 이름입니다.`,
      );
    }
    rows.push({ a, b, relation, direction });
  }
  c.count(S.relationships, '데이터 행', table.rows.length, 3);
  return rows;
};

export const analyzeCharacters = (c: StructureCollector): CharactersParsed => {
  const data: CharactersParsed = {
    main: null,
    supporting: null,
    relationships: null,
    growthArcs: null,
  };

  const main = c.section(S.main);
  if (main !== null) {
    data.main = h3Entries(main);
    c.count(S.main, '주연 인물', data.main.length, 1, 4);
    for (const entry of data.main) {
      c.requireFields(S.main, entry, MAIN_FIELDS);
      const sample = entry.fields['말투 예시'];
      if (sample && countQuotedLines(sample) < 2) {
        c.warn('min_count', S.main, `"${entry.title}"의 말투 예시 대사가 2개 미만입니다.`);
      }
    }
  }

  const supporting = c.section(S.supporting);
  if (supporting !== null) {
    data.supporting = h3Entries(supporting);
    c.count(S.supporting, '조연 인물', data.supporting.length, 2);
    for (const entry of data.supporting) c.requireFields(S.supporting, entry, SUPPORTING_FIELDS);
  }

  const people: H3Entry[] = [...(data.main ?? []), ...(data.supporting ?? [])];
  for (const name of duplicates(people.map((p) => p.title))) {
    const section =
      (data.main ?? []).filter((p) => p.title === name).length > 1 ? S.main : S.supporting;
    c.warn('duplicate_entry', section, `인물 "${name}"이(가) 주연·조연에 2번 이상 나옵니다.`);
  }

  const relationships = c.section(S.relationships);
  if (relationships !== null) {
    const known = people.length > 0 ? new Set(people.map((p) => p.title)) : null;
    data.relationships = analyzeRelationships(c, relationships, known);
  }

  const growth = c.section(S.growthArcs);
  if (growth !== null) {
    data.growthArcs = h3Entries(growth);
    for (const entry of data.growthArcs) c.requireFields(S.growthArcs, entry, GROWTH_FIELDS);
    const covered = new Set(data.growthArcs.map((g) => g.title));
    const missing = (data.main ?? []).map((m) => m.title).filter((name) => !covered.has(name));
    if (missing.length > 0) {
      c.warn(
        'min_count',
        S.growthArcs,
        `주연 ${missing.map((n) => `"${n}"`).join(', ')}의 성장 곡선이 없습니다.`,
      );
    }
  }

  return data;
};
