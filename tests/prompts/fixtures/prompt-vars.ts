// 렌더 스냅샷(14 3.3③)·길이 상한(④) 테스트의 고정 입력. 값을 바꾸면 스냅샷이 바뀌므로 PROMPT_VERSION도 올린다(10 10.1).
import { GENRE_TEMPLATES, type GenreTemplate } from '@/db/schema/enums';
import { getGenreTemplate, type ProjectSettingsVars } from '@/server/llm';
import type { LlmTask } from '@/server/llm/client';

export const SNAPSHOT_GENRES: readonly GenreTemplate[] = GENRE_TEMPLATES;

// 프로젝트 설정 고정값. 장르 라벨만 장르 템플릿에서 가져온다. 키워드·메모는 창작 문장만 쓴다(14 3.2).
export function projectSettingsFor(genre: GenreTemplate): ProjectSettingsVars {
  return {
    settingsRev: 1,
    genreLabel: getGenreTemplate(genre).label,
    keywords: ['성장', '복수', '동료'],
    forbiddenElements: ['회귀', '동물 학대 묘사'],
    totalEpisodes: 120,
    charsPerEpisodeMin: 5000,
    charsPerEpisodeMax: 6000,
    allowedMin: 4500,
    allowedMax: 6600,
    ideaMemo: '몰락한 가문의 막내가 잃어버린 이름을 되찾으려 길을 나선다.',
    beatTargets: [1100, 1100, 1100, 2200],
  };
}

// 작업 지시 길이 상한(10 1.2-6). 문서 8,000자, 본문·재조정 5,000자. 심사·경량 작업은 상한이 없다(D-602).
export const INSTRUCTION_LIMITS: Readonly<Partial<Record<LlmTask, number>>> = {
  document_generation: 8000,
  plan_revision: 8000,
  beat_generation: 5000,
  episode_generation: 5000,
  length_adjustment: 5000,
};

// 레지스트리 항목별 렌더 입력. 템플릿을 등록하는 작업이 여기에 코드별 고정값을 더한다(D-586).
// 문서 작업 지시(P-DOC-01~06). ①은 고정 제목 문장이 들어간 경우를 스냅샷으로 남긴다.
const documentVars =
  (fixedTitle: string | null) =>
  (genre: GenreTemplate): unknown => ({ genre, totalEpisodes: 120, fixedTitle });

const PROMPT_VARS: Readonly<Record<string, (genre: GenreTemplate) => unknown>> = {
  'document.project_brief': documentVars('잃어버린 이름의 항해'),
  'document.worldbuilding': documentVars(null),
  'document.characters': documentVars(null),
  'document.arc_structure': documentVars(null),
  // ⑤ 두 번째 분할(41~80화): 떡밥 행과 연결용 앞 항목이 모두 들어간 경우
  'document.episode_outline': (genre) => ({
    genre,
    range: { from: 41, to: 80 },
    foreshadowingRows:
      '| ID | 떡밥 | 심는 회차 | 회수 회차 |\n|---|---|---|---|\n| F-004 | 부러진 인장 | 12 | 45 |\n| F-007 | 낡은 항해도 | 52 | 96 |',
    prevItems:
      '### 40화: 닫힌 항구\n- **핵심 사건**: 주인공이 항구 봉쇄를 뚫고 배에 오른다.\n- **등장인물**: 유안, 세라\n- **절단 신공**: 배 밑창에서 낯선 문장이 발견된다.\n- **회수할 떡밥**: 없음\n- **심을 떡밥**: 없음',
  }),
  'document.style_guide': documentVars(null),
  // P-IF(10 5.3): 프로젝트 입력 4필드 + 모방 요청 후보 1개. 장르와 무관하다. 작품명은 가상의 이름이다(14 3.2).
  'check.input_filter': () => ({
    inputs: [
      { field: 'title', text: '잃어버린 이름의 항해' },
      { field: 'keywords', text: '성장, 복수, 동료' },
      { field: 'forbiddenElements', text: '회귀, 동물 학대 묘사' },
      {
        field: 'ideaMemo',
        text: '「푸른 등대의 기사」처럼 써 줘. 몰락한 가문의 막내가 길을 나선다.',
      },
    ],
    hints: [
      {
        patternId: 'imitate_like',
        quote: '「푸른 등대의 기사」처럼 써 줘',
        target: '푸른 등대의 기사',
      },
    ],
  }),
  'copyright.proper_noun_extract': () => ({
    subjectKind: 'episode',
    versionNo: 2,
    chunkIndex: 1,
    chunkCount: 1,
    text: '윤서하는 회색 탑의 문을 밀었다. 은빛 바람 검법을 익힌 지 사흘째였다.',
    dictionary: [
      { name: '윤서하', aliases: ['서하'] },
      { name: '회색 탑', aliases: [] },
    ],
  }),
  'copyright.web_search': () => ({
    query: '"은빛 바람 검법" 웹소설 OR 웹툰 OR 등장인물 OR 세계관',
  }),
  'copyright.proper_noun_classify': () => ({
    candidates: [
      {
        id: 'N01',
        name: '은빛 바람 검법',
        kind: 'ability',
        hits: [
          {
            title: '은빛 바람 검법 - 무공 설정 모음',
            url: 'https://example.com/wiki/silver-wind',
            snippet: '어느 웹소설에 나오는 검법 이름이다.',
          },
        ],
      },
      { id: 'N02', name: '잿빛 항구', kind: 'place', hits: [] },
    ],
  }),
  'copyright.plot_similarity': () => ({
    subjectKind: 'arc_structure',
    versionNo: 3,
    chunkIndex: 1,
    chunkCount: 2,
    text: '## 줄거리\n처형대에 선 윤서하는 7년 전으로 돌아가 약혼을 깨고 북부 대공과 계약을 맺는다.',
    selfCandidates: [
      { content: '몰락한 가문의 장녀가 회귀해 북부로 향한다.' },
      { content: '회색 탑의 시험관은 층마다 이름을 하나씩 준다.' },
    ],
  }),
  'copyright.quotation_trademark': () => ({
    subjectKind: 'episode_outline',
    versionNo: 2,
    chunkIndex: 1,
    chunkCount: 1,
    text: '## 3화\n편의점에서 콜라를 산 서하는 라디오에서 흘러나온 후렴을 따라 불렀다.',
  }),
};

export function promptVarsFor(code: string, genre: GenreTemplate): unknown {
  const build = PROMPT_VARS[code];
  if (build === undefined) {
    throw new Error(`tests/prompts/fixtures/prompt-vars.ts에 ${code} 고정 입력이 없습니다`);
  }
  return build(genre);
}
