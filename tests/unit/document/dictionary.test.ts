// 설정 사전 결정적 파싱(03 FR-160, D-52)과 검색 순위(03 FR-161). DB 없는 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import {
  extractDictionaryEntries,
  normalizeDictionaryKey,
} from '@/server/domain/document/dictionary';
import {
  decodeDictionaryCursor,
  dictionaryMatchRank,
  encodeDictionaryCursor,
} from '@/server/domain/document/dictionary-service';

const glossary = (rows: readonly string[], header = '| 용어 | 분류 | 설명 | 별칭 |') =>
  ['# 세계관 설정', '', '## 고유명사 사전', header, '|---|---|---|---|', ...rows].join('\n');

const mainCharacter = (name: string) =>
  [
    `### ${name}`,
    '- **역할**: 주인공',
    '- **나이**: 24',
    '- **외형**: 마른 체구',
    '- **성격**: 과묵하고 집요함',
    '- **목표**: 복수',
    '- **결핍**: 신뢰',
    '- **말투**: 짧게 끊음',
    '- **말투 예시**: "가자." "됐다."',
  ].join('\n');

describe('FR-160 설정 사전 추출', () => {
  it('AC-160-1 ② 고유명사 표 7행(지명 3·조직 2·능력 2) → 항목 7개, kind별 3·2·2', () => {
    const entries = extractDictionaryEntries(
      'worldbuilding',
      glossary([
        '| 낙양 | 지명 | 중원의 고도 | |',
        '| 개봉 | 지명 | 황도 | 변경 |',
        '| 천산 | 지명 | 서역의 산맥 | |',
        '| 천마신교 | 조직 | 서역의 거대 교단 | 마교, 신교 |',
        '| 무림맹 | 조직 | 정파 연합 | |',
        '| 천마신공 | 능력 | 교주 전승 무공 | |',
        '| 이형환위 | 능력 | 신법 | |',
      ]),
    );
    expect(entries).toHaveLength(7);
    const counts = Object.groupBy(entries, (entry) => entry.kind);
    expect(counts.place).toHaveLength(3);
    expect(counts.organization).toHaveLength(2);
    expect(counts.ability).toHaveLength(2);
    expect(entries[3]).toMatchObject({
      name: '천마신교',
      normalizedName: '천마신교',
      role: null,
      aliases: ['마교', '신교'],
      normalizedAliases: ['마교', '신교'],
      description: '서역의 거대 교단',
      sourceSection: '고유명사 사전',
    });
  });

  it('AC-160-4 분류가 "종족"인 행 → kind = other', () => {
    const [entry] = extractDictionaryEntries(
      'worldbuilding',
      glossary(['| 요족 | 종족 | 요괴 일족 | |']),
    );
    expect(entry?.kind).toBe('other');
  });

  it('FR-160 별칭 열이 없는 표도 읽고, 용어가 빈 행은 건너뛴다', () => {
    const entries = extractDictionaryEntries(
      'worldbuilding',
      glossary(['| 낙양 | 지명 | 고도 |', '|  | 조직 | 이름 없음 |'], '| 용어 | 분류 | 설명 |'),
    );
    expect(entries.map((entry) => entry.name)).toEqual(['낙양']);
    expect(entries[0]?.aliases).toEqual([]);
  });

  it('FR-160 헤더가 규칙과 다른 표는 항목을 만들지 않는다(승인은 막지 않음)', () => {
    expect(
      extractDictionaryEntries(
        'worldbuilding',
        glossary(['| 낙양 | 지명 | 고도 |'], '| 이름 | 종류 | 설명 |'),
      ),
    ).toEqual([]);
  });

  it('FR-160 설명 2,000자 초과분은 잘라 "…"로 끝낸다', () => {
    const [entry] = extractDictionaryEntries(
      'worldbuilding',
      glossary([`| 낙양 | 지명 | ${'가'.repeat(2_100)} | |`]),
    );
    expect(Array.from(entry?.description ?? '')).toHaveLength(2_000);
    expect(entry?.description.endsWith('…')).toBe(true);
  });

  it('FR-160 ③ 주연 H3는 role = main·필드 8개, 조연은 role = supporting, description = 성격', () => {
    const entries = extractDictionaryEntries(
      'characters',
      [
        '# 인물 설정',
        '## 주연',
        mainCharacter('이서준'),
        '## 조연',
        '### 한설',
        '- **역할**: 동료',
        '- **성격**: 쾌활함',
      ].join('\n'),
    );
    expect(entries.map((entry) => [entry.name, entry.role])).toEqual([
      ['이서준', 'main'],
      ['한설', 'supporting'],
    ]);
    expect(entries[0]).toMatchObject({
      kind: 'person',
      description: '과묵하고 집요함',
      sourceSection: '주연',
    });
    expect(Object.keys(entries[0]?.attributes ?? {})).toHaveLength(8);
    expect(entries[1]?.attributes).toEqual({ 역할: '동료', 성격: '쾌활함' });
  });

  it('FR-161 정규화는 NFC·소문자·공백 제거다', () => {
    expect(normalizeDictionaryKey('  Cheon Ma　신교 ')).toBe('cheonma신교');
    expect(normalizeDictionaryKey('가')).toBe('가');
  });
});

describe('FR-161 검색 순위', () => {
  const entry = (name: string, aliases: string[] = [], description = '') => ({
    normalizedName: normalizeDictionaryKey(name),
    normalizedAliases: aliases.map(normalizeDictionaryKey),
    description,
  });

  it('AC-161-1 별칭 "마교" 정확 일치 → 1순위', () => {
    expect(dictionaryMatchRank(entry('천마신교', ['마교']), '마교')).toBe(1);
  });

  it('FR-161 접두 2 → 부분 3 → 설명만 4 → 불일치 null', () => {
    expect(dictionaryMatchRank(entry('천마신교'), '천마')).toBe(2);
    expect(dictionaryMatchRank(entry('천마신교'), '신교')).toBe(3);
    expect(dictionaryMatchRank(entry('무림맹', [], '천마신교와 대립'), '천마신교')).toBe(4);
    expect(dictionaryMatchRank(entry('무림맹'), '낙양')).toBeNull();
  });

  it('FR-161 빈 검색어 커서는 재인코딩이 같아야 한다', () => {
    const cursor = encodeDictionaryCursor({
      name: '낙양',
      id: '01900000-0000-7000-8000-000000000000',
    });
    expect(decodeDictionaryCursor(cursor)).toEqual({
      name: '낙양',
      id: '01900000-0000-7000-8000-000000000000',
    });
    expect(decodeDictionaryCursor('not-a-cursor')).toBeNull();
  });
});
