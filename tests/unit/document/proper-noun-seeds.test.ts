// 고유명사 후보 시드(06 FR-420 ①②③ 결정적 파싱, T-303 B). DB 없는 순수 함수만 본다.
import { describe, expect, it } from 'vitest';

import { properNounSeedsOf } from '@/server/domain/document/proper-noun-seeds';

const brief = (titles: readonly string[]) =>
  [
    '# 작품 기획서',
    '',
    '## 제목 후보',
    ...titles.map((t) => `- ${t}`),
    '',
    '## 로그라인',
    '몰락한 서기관이 금서를 지킨다.',
  ].join('\n');

const glossary = (rows: readonly string[]) =>
  [
    '# 세계관 설정',
    '',
    '## 고유명사 사전',
    '| 용어 | 분류 | 설명 | 별칭 |',
    '|---|---|---|---|',
    ...rows,
  ].join('\n');

describe('FR-420 ①②③ 후보 시드', () => {
  it('AC-420-3 제목 후보 4개 + 기본 제목 "제목 미정 2026-12-28" → 후보 4개(title, parsed)', () => {
    const seeds = properNounSeedsOf(
      'project_brief',
      brief(['검은 탑의 서기', '**서기관의 밤**', '잉크와 칼', '금서의 수호자']),
      '제목 미정 2026-12-28',
    );
    expect(seeds?.map((s) => s.name)).toEqual([
      '검은 탑의 서기',
      '서기관의 밤',
      '잉크와 칼',
      '금서의 수호자',
    ]);
    expect(seeds?.every((s) => s.kind === 'title' && s.source === 'parsed')).toBe(true);
  });

  it('FR-420 ① 프로젝트 제목이 기본값이 아니면 후보에 넣고, 제목 후보와 겹치면 한 번만 둔다', () => {
    const seeds = properNounSeedsOf(
      'project_brief',
      brief(['검은 탑의 서기', '잉크와 칼']),
      '붉은 인장',
    );
    expect(seeds?.map((s) => s.name)).toEqual(['검은 탑의 서기', '잉크와 칼', '붉은 인장']);
    const dup = properNounSeedsOf('project_brief', brief(['검은 탑의 서기']), '검은탑의 서기');
    expect(dup?.map((s) => s.name)).toEqual(['검은 탑의 서기']);
  });

  it('AC-420-1 ② 고유명사 표 7행(지명 3, 조직 2, 물품 2) → 후보 5개(물품 제외)', () => {
    const seeds = properNounSeedsOf(
      'worldbuilding',
      glossary([
        '| 잿빛 항구 | 지명 | 북쪽 항구 | |',
        '| 은하 협곡 | 지명 | 협곡 | |',
        '| 붉은 사막 | 지명 | 사막 | |',
        '| 청풍 상단 | 조직 | 상인 조합 | |',
        '| 밤까마귀 길드 | 조직 | 정보 길드 | |',
        '| 달빛 검 | 물품 | 검 | |',
        '| 은빛 나침반 | 물품 | 나침반 | |',
      ]),
      '붉은 인장',
    );
    expect(seeds).toHaveLength(5);
    expect(seeds?.map((s) => s.kind)).toEqual([
      'place',
      'place',
      'place',
      'organization',
      'organization',
    ]);
    expect(seeds?.[0]?.firstSpan).not.toBeNull();
  });

  it('FR-420 ② 별칭도 같은 종류 후보이고, ③ 주연·조연 H3 인물명은 person 후보다', () => {
    const world = properNounSeedsOf(
      'worldbuilding',
      glossary(['| 청풍 상단 | 조직 | 상인 조합 | 청풍단 |']),
      't',
    );
    expect(world?.map((s) => [s.name, s.kind])).toEqual([
      ['청풍 상단', 'organization'],
      ['청풍단', 'organization'],
    ]);
    const chars = properNounSeedsOf(
      'characters',
      [
        '# 인물 설정',
        '',
        '## 주연',
        '### 윤서하',
        '- **역할**: 주인공',
        '',
        '## 조연',
        '### 강도윤',
        '- **역할**: 동료',
      ].join('\n'),
      't',
    );
    expect(chars?.map((s) => [s.name, s.kind])).toEqual([
      ['윤서하', 'person'],
      ['강도윤', 'person'],
    ]);
  });

  it('FR-420 ④⑤⑥은 시드 없이 null(P-CR-PN-X 추출 경로)', () => {
    for (const type of ['arc_structure', 'episode_outline', 'style_guide'] as const) {
      expect(properNounSeedsOf(type, '# 문서', '붉은 인장')).toBeNull();
    }
  });
});
