import { describe, expect, it } from 'vitest';

import { DOCUMENT_TYPES, type DocumentType } from '@/db/schema/enums';
import type { StructureWarning } from '@/db/schema/json-types';
import {
  analyzeDocument,
  DocumentParsed,
  parseDocument,
  validateDocumentStructure,
} from '@/server/domain/document/structure';

import {
  ARC_STRUCTURE,
  CHARACTERS,
  EPISODE_OUTLINE,
  episodeOutline,
  PROJECT,
  PROJECT_BRIEF,
  sample,
  STYLE_GUIDE,
  styleGuide,
  WORLDBUILDING,
} from './fixtures';

const VALID: Record<DocumentType, string> = {
  project_brief: PROJECT_BRIEF,
  worldbuilding: WORLDBUILDING,
  characters: CHARACTERS,
  arc_structure: ARC_STRUCTURE,
  episode_outline: EPISODE_OUTLINE,
  style_guide: STYLE_GUIDE,
};

const check = (type: DocumentType, markdown: string, project = PROJECT): StructureWarning[] =>
  validateDocumentStructure(type, markdown, project);

const codes = (warnings: readonly StructureWarning[]) =>
  warnings.map((w) => `${w.code}:${w.section}`);

describe('구조 검사 공통(03 FR-110)', () => {
  it.each(DOCUMENT_TYPES)(
    'FR-110 형식에 맞는 %s 본문은 경고 0개이고 파싱 결과가 3.9 스키마를 통과한다',
    (type) => {
      expect(check(type, VALID[type])).toEqual([]);
      expect(DocumentParsed.parse(parseDocument(type, VALID[type])).type).toBe(type);
    },
  );

  it('AC-110-1 ② 고유명사 사전 섹션이 없으면 section_missing이고 glossary는 null이다', () => {
    const markdown = WORLDBUILDING.replace(/## 고유명사 사전[\s\S]*$/, '');
    const { parsed, warnings } = analyzeDocument('worldbuilding', markdown, PROJECT);
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: 'section_missing', section: '고유명사 사전' }),
    );
    expect(parsed.type === 'worldbuilding' && parsed.data.glossary).toBeNull();
  });

  it('FR-110 제목만 있고 내용이 없으면 section_empty다', () => {
    const markdown = PROJECT_BRIEF.replace(/## 타깃 독자\n[^\n]+\n/, '## 타깃 독자\n\n');
    expect(codes(check('project_brief', markdown))).toEqual(['section_empty:타깃 독자']);
  });

  it('FR-110-1 섹션 순서와 추가 H2 섹션은 검사하지 않고, 코드 펜스 안의 ## 줄은 제목이 아니다', () => {
    const [head = '', ...rest] = PROJECT_BRIEF.split('## 로그라인');
    const reordered = `## 로그라인${rest.join('## 로그라인')}\n## 메모\n\`\`\`\n## 제목 후보\n\`\`\`\n${head}`;
    expect(check('project_brief', reordered)).toEqual([]);
  });

  it('FR-110-7 필드 콜론이 굵게 안에 있어도 읽고 CRLF 줄바꿈도 읽는다', () => {
    const markdown = CHARACTERS.replace('- **역할**: 주인공', '- **역할:** 주인공').replace(
      /\n/g,
      '\r\n',
    );
    expect(check('characters', markdown)).toEqual([]);
  });

  it('D-138 parseDocument는 프로젝트 값이 필요한 검사(회차 범위·떡밥 ID)를 건너뛰고 값만 읽는다', () => {
    const parsed = parseDocument(
      'episode_outline',
      episodeOutline([1, 12], { 12: '- **심을 떡밥**: F-999\n' }),
    );
    expect(parsed).toMatchObject({
      type: 'episode_outline',
      data: { episodes: [{ episode: 1 }, { episode: 12, plant: ['F-999'] }] },
    });
  });
});

describe('① 작품 기획서(03 FR-111)', () => {
  it('AC-111-1 제목 후보 2개 → min_count', () => {
    const markdown = PROJECT_BRIEF.replace('- 잉크와 칼\n', '');
    expect(codes(check('project_brief', markdown))).toEqual(['min_count:제목 후보']);
  });

  it('FR-111 톤 6개·로그라인 301자·차별점 화살표 없음·시놉시스 299자 → 각 경고', () => {
    const markdown = PROJECT_BRIEF.replace(
      '- **설렘**: 느리게 쌓이는 관계.',
      '- a: 1\n- b: 2\n- c: 3\n- d: 4',
    )
      .replace(/## 로그라인\n[^\n]+/, `## 로그라인\n${sample(301)}`)
      .replace('- 관습: 황태자가 구원한다 → 이 작품: 서기관이 황태자를 구원한다', '- 화살표 없음')
      .concat(`\n## 시놉시스\n${sample(299)}\n`);
    expect(codes(check('project_brief', markdown))).toEqual([
      'max_count:로그라인',
      'max_count:톤',
      'format_invalid:차별점',
      'min_count:시놉시스',
    ]);
  });

  it('FR-111 파싱 결과는 장르·톤·차별점을 나눠 담는다', () => {
    expect(parseDocument('project_brief', PROJECT_BRIEF).data).toMatchObject({
      genre: { main: '로맨스판타지', subGenres: ['궁정물', '미스터리'] },
      tone: [{ keyword: '서늘함', description: '궁정의 긴장을 놓지 않는다.' }, {}, {}],
      differentiation: [
        { convention: '회귀로 미래를 안다', thisWork: '기록을 해독해 과거를 안다' },
        {},
      ],
      synopsis: null,
    });
  });
});

describe('② 세계관 설정(03 FR-112)', () => {
  it('AC-112-1 고유명사 4행 → min_count', () => {
    const markdown = WORLDBUILDING.replace('| 백야 사건 | 사건 | 금서가 사라진 밤 | |\n', '');
    expect(codes(check('worldbuilding', markdown))).toEqual(['min_count:고유명사 사전']);
  });

  it('FR-112 분류 7종 외 값은 format_invalid로 그 행을 빼고, 같은 용어 2회는 duplicate_entry', () => {
    const markdown = WORLDBUILDING.replace('| 베일 | 지명 |', '| 베일 | 도시 |').replace(
      '| 백야 사건 | 사건 |',
      '| 루멘 | 지명 |',
    );
    const { parsed, warnings } = analyzeDocument('worldbuilding', markdown, PROJECT);
    expect(codes(warnings)).toEqual([
      'format_invalid:고유명사 사전',
      'duplicate_entry:고유명사 사전',
    ]);
    expect(parsed.type === 'worldbuilding' && parsed.data.glossary?.map((g) => g.row)).toEqual([
      1, 3, 4, 5,
    ]);
  });

  it('FR-112 별칭 열은 생략할 수 있고 헤더가 다르면 format_invalid', () => {
    const noAlias = WORLDBUILDING.replace(
      '| 용어 | 분류 | 설명 | 별칭 |\n|---|---|---|---|',
      '| 용어 | 분류 | 설명 |\n|---|---|---|',
    );
    expect(check('worldbuilding', noAlias)).toEqual([]);
    const wrong = WORLDBUILDING.replace(
      '| 용어 | 분류 | 설명 | 별칭 |',
      '| 이름 | 분류 | 설명 | 별칭 |',
    );
    expect(codes(check('worldbuilding', wrong))).toEqual(['format_invalid:고유명사 사전']);
  });

  it('FR-112 무대 지역 1개·제약/대가 항목 없음 → min_count', () => {
    const markdown = WORLDBUILDING.replace('- 국경 도시 베일\n', '').replace(
      '### 제약과 대가',
      '### 등급',
    );
    expect(codes(check('worldbuilding', markdown))).toEqual([
      'min_count:시대·장소',
      'min_count:규칙 체계',
    ]);
  });

  it('FR-112 별칭은 쉼표로 나눠 읽는다', () => {
    const parsed = parseDocument('worldbuilding', WORLDBUILDING);
    expect(parsed.type === 'worldbuilding' && parsed.data.glossary?.[2]).toMatchObject({
      term: '서기관 길드',
      category: '조직',
      aliases: ['길드', '탑'],
    });
  });
});

describe('③ 인물 설정(03 FR-113)', () => {
  const fiveMains = ['A', 'B', 'C', 'D']
    .map(
      (name) =>
        `### ${name}\n- **역할**: x\n- **나이**: 1\n- **외형**: x\n- **성격**: x\n- **목표**: x\n- **결핍**: x\n- **말투**: x\n- **말투 예시**: "a" "b"\n`,
    )
    .join('\n');

  it('AC-113-1 주연 5명 → max_count', () => {
    const markdown = CHARACTERS.replace('## 조연', `${fiveMains}\n## 조연`);
    expect(codes(check('characters', markdown))).toContain('max_count:주연');
  });

  it('FR-113 필드 누락·말투 예시 대사 1개·조연 1명 → format_invalid·min_count', () => {
    const markdown = CHARACTERS.replace('- **결핍**: 신뢰\n', '')
      .replace('"그건 기록에 없어요." "다시 쓰면 됩니다."', '"그건 기록에 없어요."')
      .replace(/### 미라[\s\S]*?(?=## 관계도)/, '')
      .replace(/\| (?:하린|카엘) \| 미라 \|[^\n]*\n/g, '');
    expect(codes(check('characters', markdown))).toEqual([
      'format_invalid:주연',
      'min_count:주연',
      'min_count:조연',
      'min_count:관계도',
    ]);
  });

  it('FR-113 관계도의 모르는 이름은 format_invalid, 주연·조연 같은 이름은 duplicate_entry', () => {
    const markdown = CHARACTERS.replace('| 카엘 | 미라 |', '| 카엘 | 레온 |').replace(
      '### 미라',
      '### 하린',
    );
    expect(codes(check('characters', markdown))).toEqual(
      expect.arrayContaining(['duplicate_entry:조연', 'format_invalid:관계도']),
    );
  });

  it('FR-113 성장 곡선에 주연이 빠지면 min_count', () => {
    const markdown = CHARACTERS.replace('### 하린\n- **시작 상태**', '### 카엘\n- **시작 상태**');
    expect(codes(check('characters', markdown))).toEqual(['min_count:성장 곡선']);
  });
});

describe('④ 전체 구성(03 FR-114)', () => {
  const withArcs = (rows: string, total: number) =>
    check(
      'arc_structure',
      ARC_STRUCTURE.replace(/\| 1 \| 금서[\s\S]*?\| 2 \| 백야[^\n]*\n/, rows),
      { ...PROJECT, totalEpisodes: total },
    ).filter((w) => w.code === 'range_invalid' && w.section === '아크 분할');

  it('AC-114-1 범위 1-25, 27-100 → range_invalid에 26화 누락', () => {
    const warnings = withArcs('| 1 | 금서 | 1-25 | a |\n| 2 | 백야 | 27-100 | b |\n', 100);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toContain('26화 누락');
  });

  it('AC-114-2 total 100, 범위 1-30, 31-70, 71-100 → range_invalid 없음', () => {
    expect(
      withArcs('| 1 | 금서 | 1-30 | a |\n| 2 | 백야 | 31-70 | b |\n| 3 | 끝 | 71-100 | c |\n', 100),
    ).toEqual([]);
  });

  it('FR-114 겹침·초과·역순 범위는 range_invalid에 중복·초과 번호를 적는다', () => {
    const [warning] = withArcs('| 1 | 금서 | 1-6 | a |\n| 2 | 백야 | 5-12 | b |\n', 10);
    expect(warning?.message).toContain('5-6화 중복');
    expect(warning?.message).toContain('11-12화 총 회차(10화) 초과');
    expect(warning?.message).toContain('오름차순');
  });

  it('FR-114 아크 사건 2개·반전 위치 초과·결말 99자 → 각 경고', () => {
    const markdown = ARC_STRUCTURE.replace('- 첫 해독 (4화)\n', '')
      .replace('(8화)\n\n## 결말', '(11화)\n\n## 결말')
      .replace(/## 결말 방향\n[^\n]+/, `## 결말 방향\n${sample(99)}`);
    expect(codes(check('arc_structure', markdown))).toEqual([
      'min_count:주요 사건',
      'range_invalid:반전',
      'min_count:결말 방향',
    ]);
  });

  it('FR-114 떡밥: 심는 ≥ 회수는 range_invalid, ID 형식 위반은 format_invalid, ID 중복은 duplicate_entry', () => {
    const markdown = ARC_STRUCTURE.replace(
      '| F-001 | 잉크 얼룩 | 1 | 6 |',
      '| F-001 | 잉크 얼룩 | 6 | 6 |',
    )
      .replace('| F-002 |', '| F-1 |')
      .replace('| F-003 |', '| F-001 |');
    expect(codes(check('arc_structure', markdown))).toEqual([
      'range_invalid:떡밥 목록',
      'format_invalid:떡밥 목록',
      'duplicate_entry:떡밥 목록',
    ]);
  });

  it('FR-114 파싱: 미회수는 null, 사건 위치 표기를 나눠 담는다', () => {
    const parsed = parseDocument('arc_structure', ARC_STRUCTURE);
    expect(parsed.data).toMatchObject({
      arcs: [
        { arc: 1, name: '금서', from: 1, to: 5 },
        { arc: 2, from: 6, to: 10 },
      ],
      majorEvents: [
        {
          arcName: '금서',
          events: [{ text: '금서 발견', episode: 1, line: '금서 발견 (1화)' }, {}, {}],
        },
        {},
      ],
      foreshadowing: [{}, {}, { id: 'F-003', plantEpisode: 3, resolveEpisode: null }],
    });
  });
});

describe('⑤ 회차별 아웃라인(03 FR-115)', () => {
  const all = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  it('AC-115-1 37화 누락 → range_invalid 메시지에 37화 누락', () => {
    const numbers = Array.from({ length: 40 }, (_, i) => i + 1).filter((n) => n !== 37);
    const warnings = check('episode_outline', episodeOutline(numbers), {
      ...PROJECT,
      totalEpisodes: 40,
    });
    expect(codes(warnings)).toEqual(['range_invalid:회차별 아웃라인']);
    expect(warnings[0]?.message).toContain('37화 누락');
  });

  it('AC-115-2 ### 12화 2회 → range_invalid 메시지에 12화 중복', () => {
    const numbers = [...Array.from({ length: 12 }, (_, i) => i + 1), 12];
    const markdown = episodeOutline(numbers).replace(/### 12화: 12화 제목/g, '### 12화');
    const warnings = check('episode_outline', markdown, { ...PROJECT, totalEpisodes: 12 });
    expect(warnings.map((w) => w.message)).toEqual([expect.stringContaining('12화 중복')]);
  });

  it('FR-115 초과 번호는 range_invalid, 필드 누락은 format_invalid, 350자 초과는 max_count', () => {
    const markdown = episodeOutline([...all, 11], {
      2: `- **심을 떡밥**: ${sample(300)}\n`,
    }).replace('- **절단 신공**: 문이 열린다\n', '');
    expect(
      codes(check('episode_outline', markdown, { ...PROJECT, approvedForeshadowingIds: null })),
    ).toEqual([
      'format_invalid:회차별 아웃라인',
      'max_count:회차별 아웃라인',
      'range_invalid:회차별 아웃라인',
    ]);
  });

  it('FR-115 ④ 승인본에 없는 떡밥 ID는 format_invalid이고, ④ 승인본이 없으면 검사하지 않는다', () => {
    const markdown = episodeOutline(all, { 3: '- **심을 떡밥**: F-001, F-009\n' });
    expect(check('episode_outline', markdown).map((w) => w.message)).toEqual([
      expect.stringContaining('"F-009"'),
    ]);
    expect(
      check('episode_outline', markdown, { ...PROJECT, approvedForeshadowingIds: null }),
    ).toEqual([]);
  });

  it('FR-115 형식이 다른 H3는 format_invalid로 건너뛰고, 없음은 빈 배열·없는 선택 필드는 null로 읽는다', () => {
    const { parsed, warnings } = analyzeDocument(
      'episode_outline',
      `${EPISODE_OUTLINE}\n### 외전\n- **핵심 사건**: x\n`,
      PROJECT,
    );
    expect(codes(warnings)).toEqual(['format_invalid:회차별 아웃라인']);
    expect(parsed.type === 'episode_outline' && parsed.data.episodes?.[0]).toMatchObject({
      episode: 1,
      title: '1화 제목',
      characters: ['하린', '카엘'],
      resolve: [],
      plant: null,
    });
  });
});

describe('⑥ 문체 가이드(03 FR-116)', () => {
  it('AC-116-1 예시 1개 → min_count', () => {
    expect(codes(check('style_guide', styleGuide([sample(400)])))).toEqual(['min_count:예시 문단']);
  });

  it('FR-116 허용 목록 밖 시점·범위 없는 문장 길이·대사 비율 120% → format_invalid', () => {
    const markdown = STYLE_GUIDE.replace('3인칭 제한', '2인칭')
      .replace('20-40자', '적당히')
      .replace('2-5문장', '여러 문장')
      .replace('30-50%', '30-120%');
    expect(codes(check('style_guide', markdown))).toEqual([
      'format_invalid:시점·시제',
      'format_invalid:문장 길이',
      'format_invalid:대사 비율',
    ]);
  });

  it('FR-116 금지 표현 2개이고 프로젝트 금지 요소가 빠지면 min_count 2건', () => {
    const markdown = STYLE_GUIDE.replace('- 회귀 클리셰\n', '');
    expect(codes(check('style_guide', markdown))).toEqual([
      'min_count:금지 표현',
      'min_count:금지 표현',
    ]);
  });

  it('FR-116 예시 문단 299자·801자 → min_count·max_count', () => {
    expect(codes(check('style_guide', styleGuide([sample(299), sample(801)])))).toEqual([
      'min_count:예시 문단',
      'max_count:예시 문단',
    ]);
  });

  it('FR-116 파싱 결과는 시점·시제·범위를 값으로 담는다', () => {
    expect(parseDocument('style_guide', STYLE_GUIDE).data).toMatchObject({
      pov: '3인칭 제한',
      tense: '과거',
      sentenceLength: { min: 20, max: 40 },
      sentencesPerParagraph: { min: 2, max: 5 },
      dialogueRatio: { min: 30, max: 50 },
      samples: [{ title: '예시 1' }, { title: '예시 2' }],
    });
  });
});
