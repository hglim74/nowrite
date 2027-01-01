import 'server-only';

// 설정 사전 항목 추출(03 FR-160, D-52). ② 고유명사 표와 ③ 주연·조연 H3를 LLM 없이 결정적으로 읽는 순수 함수다.
// 형식이 맞지 않는 행·항목은 건너뛴다(그 내용은 버전의 구조 경고로 이미 보인다, FR-110).
// ② 분류는 구조 검사와 달리 7종 밖의 값도 `other`로 받는다(AC-160-4)라 parseDocument 결과 대신 표를 직접 읽는다.
import type { DictionaryEntryKind, DocumentType } from '@/db/schema/enums';
import type { DictionaryAttributes } from '@/db/schema/json-types';

import { h3Entries, headerMatches } from './structure/collector';
import { charLength, firstTable, splitCommaList, splitH2 } from './structure/markdown';

export const DICTIONARY_SOURCE_TYPES = ['worldbuilding', 'characters'] as const;
export type DictionarySourceType = (typeof DICTIONARY_SOURCE_TYPES)[number];

export const isDictionarySource = (type: DocumentType): type is DictionarySourceType =>
  (DICTIONARY_SOURCE_TYPES as readonly string[]).includes(type);

// 07 5.8 CHECK와 같은 값
export const DICTIONARY_NAME_MAX = 100;
export const DICTIONARY_DESCRIPTION_MAX = 2_000;
export const DICTIONARY_ALIASES_MAX = 20;

export interface ExtractedDictionaryEntry {
  name: string;
  normalizedName: string;
  kind: DictionaryEntryKind;
  role: 'main' | 'supporting' | null;
  aliases: string[];
  normalizedAliases: string[];
  description: string;
  attributes: DictionaryAttributes;
  sourceSection: string;
}

const KIND_OF_CATEGORY: Record<string, DictionaryEntryKind> = {
  인물: 'person',
  지명: 'place',
  조직: 'organization',
  능력: 'ability',
  물품: 'item',
  사건: 'event',
  기타: 'other',
};

const GLOSSARY = '고유명사 사전';
const MAIN = '주연';
const SUPPORTING = '조연';
const GLOSSARY_HEADER = ['용어', '분류', '설명', '별칭'] as const;
const GLOSSARY_HEADER_NO_ALIAS = ['용어', '분류', '설명'] as const;
const MAIN_FIELDS = ['역할', '나이', '외형', '성격', '목표', '결핍', '말투', '말투 예시'] as const;
const SUPPORTING_FIELDS = ['역할', '나이', '성격', '목표', '주인공과의 관계', '말투 예시'] as const;

// FR-161 정규화: NFC → 소문자 → 공백 제거. 이름·별칭·검색어에 같은 규칙을 쓴다.
export const normalizeDictionaryKey = (value: string): string =>
  value.normalize('NFC').toLowerCase().replace(/\s+/gu, '');

// 2,000자(코드 포인트) 초과분은 잘라 "…"로 끝낸다(FR-160).
const clipDescription = (value: string): string => {
  const chars = Array.from(value.normalize('NFC').trim());
  return chars.length <= DICTIONARY_DESCRIPTION_MAX
    ? chars.join('')
    : `${chars.slice(0, DICTIONARY_DESCRIPTION_MAX - 1).join('')}…`;
};

const validName = (name: string): boolean => {
  const n = charLength(name);
  return n >= 1 && n <= DICTIONARY_NAME_MAX && normalizeDictionaryKey(name) !== '';
};

// 같은 제목 H2가 여러 번이면 첫 섹션(구조 검사와 같은 규칙)
const sectionBody = (markdown: string, title: string): string | null =>
  splitH2(markdown).find((section) => section.title === title)?.body ?? null;

const extractGlossary = (markdown: string): ExtractedDictionaryEntry[] => {
  const body = sectionBody(markdown, GLOSSARY);
  const table = body === null ? null : firstTable(body);
  if (table === null) return [];
  const hasAlias = headerMatches(table.header, GLOSSARY_HEADER);
  if (!hasAlias && !headerMatches(table.header, GLOSSARY_HEADER_NO_ALIAS)) return [];

  const entries: ExtractedDictionaryEntry[] = [];
  for (const { cells } of table.rows) {
    const [rawTerm = '', category = '', description = '', aliasCell = ''] = cells;
    const name = rawTerm.normalize('NFC');
    const aliases = hasAlias ? splitCommaList(aliasCell.normalize('NFC')).filter(validName) : [];
    if (!validName(name) || aliases.length > DICTIONARY_ALIASES_MAX) continue;
    entries.push({
      name,
      normalizedName: normalizeDictionaryKey(name),
      kind: KIND_OF_CATEGORY[category] ?? 'other',
      role: null,
      aliases,
      normalizedAliases: aliases.map(normalizeDictionaryKey),
      description: clipDescription(description),
      attributes: {},
      sourceSection: GLOSSARY,
    });
  }
  return entries;
};

const extractPeople = (
  markdown: string,
  section: typeof MAIN | typeof SUPPORTING,
): ExtractedDictionaryEntry[] => {
  const body = sectionBody(markdown, section);
  if (body === null) return [];
  const fieldNames = section === MAIN ? MAIN_FIELDS : SUPPORTING_FIELDS;
  return h3Entries(body).flatMap((entry) => {
    const name = entry.title.normalize('NFC');
    if (!validName(name)) return [];
    const attributes: DictionaryAttributes = {};
    for (const field of fieldNames) {
      const value = entry.fields[field];
      if (value !== undefined && value !== '') attributes[field] = value;
    }
    return [
      {
        name,
        normalizedName: normalizeDictionaryKey(name),
        kind: 'person' as const,
        role: section === MAIN ? ('main' as const) : ('supporting' as const),
        aliases: [],
        normalizedAliases: [],
        description: clipDescription(entry.fields['성격'] ?? ''),
        attributes,
        sourceSection: section,
      },
    ];
  });
};

// ②는 고유명사 표 행, ③은 주연·조연 H3 항목. 문서 안 순서를 유지한다.
export const extractDictionaryEntries = (
  type: DictionarySourceType,
  markdown: string,
): ExtractedDictionaryEntry[] =>
  type === 'worldbuilding'
    ? extractGlossary(markdown)
    : [...extractPeople(markdown, MAIN), ...extractPeople(markdown, SUPPORTING)];
