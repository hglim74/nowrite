import 'server-only';

// ② 세계관 설정(03 FR-112) 파싱·구조 검사.
import {
  duplicates,
  formatHeader,
  h3Entries,
  headerMatches,
  type StructureCollector,
} from './collector';
import { firstTable, listItems, proseText, splitCommaList, splitH3 } from './markdown';
import { GLOSSARY_CATEGORIES, type WorldbuildingParsed } from './parsed';

const S = {
  eraSetting: '시대·장소',
  socialStructure: '사회 구조',
  rulesSystem: '규칙 체계',
  glossary: '고유명사 사전',
  history: '역사·연표',
} as const;

const GLOSSARY_HEADER = ['용어', '분류', '설명', '별칭'] as const;
const GLOSSARY_HEADER_NO_ALIAS = ['용어', '분류', '설명'] as const;
const RULE_LIMIT_KEYWORD = /제약|대가/;

type GlossaryEntry = NonNullable<WorldbuildingParsed['glossary']>[number];

const isCategory = (value: string): value is GlossaryEntry['category'] =>
  (GLOSSARY_CATEGORIES as readonly string[]).includes(value);

const analyzeGlossary = (c: StructureCollector, body: string): GlossaryEntry[] => {
  const table = firstTable(body);
  if (!table) {
    c.warn(
      'format_invalid',
      S.glossary,
      `표가 없습니다. 헤더는 "${formatHeader(GLOSSARY_HEADER)}"입니다.`,
    );
    return [];
  }
  const hasAlias = headerMatches(table.header, GLOSSARY_HEADER);
  if (!hasAlias && !headerMatches(table.header, GLOSSARY_HEADER_NO_ALIAS)) {
    c.warn(
      'format_invalid',
      S.glossary,
      `표 헤더가 "${formatHeader(table.header)}"입니다. "${formatHeader(GLOSSARY_HEADER)}"여야 합니다.`,
    );
    return [];
  }

  const entries: GlossaryEntry[] = [];
  for (const { cells, row } of table.rows) {
    const [term = '', category = '', description = '', aliasCell = ''] = cells;
    const aliases = hasAlias ? splitCommaList(aliasCell) : [];
    if (term === '' || term.length > 100) {
      c.warn('format_invalid', S.glossary, `${String(row)}행: 용어는 1~100자여야 합니다.`);
    } else if (!isCategory(category)) {
      c.warn(
        'format_invalid',
        S.glossary,
        `${String(row)}행 "${term}": 분류 "${category}"는 ${GLOSSARY_CATEGORIES.join('·')} 중 하나가 아닙니다.`,
      );
    } else if (aliases.length > 20) {
      c.warn(
        'format_invalid',
        S.glossary,
        `${String(row)}행 "${term}": 별칭은 20개 이하여야 합니다.`,
      );
    } else {
      entries.push({ term, category, description, aliases, row });
    }
  }

  c.count(S.glossary, '데이터 행', table.rows.length, 5);
  for (const term of duplicates(entries.map((e) => e.term))) {
    c.warn('duplicate_entry', S.glossary, `용어 "${term}"이(가) 2번 이상 나옵니다.`);
  }
  return entries;
};

export const analyzeWorldbuilding = (c: StructureCollector): WorldbuildingParsed => {
  const data: WorldbuildingParsed = {
    eraSetting: null,
    socialStructure: null,
    rulesSystem: null,
    glossary: null,
    history: null,
  };

  const era = c.section(S.eraSetting);
  if (era !== null) {
    data.eraSetting = { text: proseText(era), regions: listItems(era) };
    c.count(S.eraSetting, '무대 지역', data.eraSetting.regions.length, 2);
  }

  const social = c.section(S.socialStructure);
  if (social !== null) {
    data.socialStructure = { text: proseText(social), factions: listItems(social) };
    c.count(S.socialStructure, '세력·조직', data.socialStructure.factions.length, 2);
  }

  const rules = c.section(S.rulesSystem);
  if (rules !== null) {
    const subsections = h3Entries(rules);
    data.rulesSystem = { text: proseText(splitH3(rules).preamble), subsections };
    // "제약" 또는 "대가"를 적은 항목: H3 제목·목록 항목·필드 이름 중 하나에 낱말이 있으면 센다(D-715)
    const limitItems = [...subsections.map((s) => s.title), ...listItems(rules)].filter((text) =>
      RULE_LIMIT_KEYWORD.test(text),
    );
    c.count(S.rulesSystem, '"제약" 또는 "대가"를 적은 항목', limitItems.length, 1);
  }

  const glossary = c.section(S.glossary);
  if (glossary !== null) data.glossary = analyzeGlossary(c, glossary);

  const history = c.section(S.history, { optional: true });
  if (history !== null) data.history = listItems(history);

  return data;
};
