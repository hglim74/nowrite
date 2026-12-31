import 'server-only';

// 로맨스판타지 장르 템플릿(10 8.3). 명세 표를 글자 그대로 옮긴다. 내용을 바꾸면 version 정수를 올린다(10 10.1, D-146).
import { deepFreeze, type GenreTemplateDef, GenreTemplateSchema } from './types';

export const ROMANCE_FANTASY: GenreTemplateDef = deepFreeze(
  GenreTemplateSchema.parse({
    id: 'romance_fantasy',
    version: 'romance_fantasy@2',
    label: '로맨스판타지',
    description:
      '중세·근대풍 서양식 귀족 사회를 배경으로 주인공의 운명 개척과 로맨스를 함께 그리는 장르입니다. 빙의·회귀로 바뀐 삶, 신분과 계약으로 얽힌 관계가 주된 재미입니다.',
    cardConventions: ['빙의·회귀', '계약 결혼', '귀족 사교계'],
    requiredSettings: [
      {
        docType: 'project_brief',
        section: '핵심 재미 요소',
        item: '로맨스 관계의 핵심 긴장(신분차·계약·적대 등)',
      },
      { docType: 'worldbuilding', section: '사회 구조', item: '작위 서열과 가문 세력 구도' },
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '마법·신성력 등 능력의 유무와 귀족 사회에서의 위상',
      },
      {
        docType: 'characters',
        section: '주연',
        item: '여주인공과 남주인공(또는 주요 상대역)을 모두 포함',
      },
      { docType: 'characters', section: '관계도', item: '주인공과 상대역의 관계 변화 방향' },
      {
        docType: 'arc_structure',
        section: '아크 분할',
        item: '로맨스 관계 전환 회차(오해·고백·위기·결합)를 사건 위치로 표시',
      },
    ],
    conventionGuide: {
      use: [
        '주인공의 선택이 운명을 바꾸는 구조',
        '상대역과의 감정선을 매 아크마다 한 단계씩 진전',
        '사교 행사(무도회·연회)를 갈등 무대로 활용',
        '가문·작위 이해관계로 인물 동기 설명',
        '회차 끝에 관계 긴장 장면 배치',
      ],
      avoid: [
        '설명 없는 일방적 집착을 로맨스로 미화',
        '이유 없이 주인공만 사랑받는 전개',
        '악역의 동기 없는 악행',
        '여러 회차 동안 감정선 정체',
        '원작 소설 내용을 길게 요약하는 서술',
      ],
    },
    conventionalElements: [
      { name: '빙의', description: '다른 사람의 몸에 깨어남' },
      { name: '회귀', description: '과거 시점으로 돌아감' },
      { name: '환생', description: '다른 인물로 다시 태어남' },
      { name: '악역 영애', description: '악역으로 정해진 귀족 영애' },
      { name: '원작 속 엑스트라', description: '소설 속 조연으로 들어감' },
      { name: '원작 여주인공', description: '정해진 원작의 주인공' },
      { name: '계약 결혼', description: '조건을 정한 결혼' },
      { name: '정략결혼', description: '가문 이익을 위한 결혼' },
      { name: '파혼·약혼 파기', description: '약혼 관계 해소' },
      { name: '북부 대공', description: '변방을 다스리는 강한 대귀족' },
      { name: '황태자', description: '황위 계승자' },
      { name: '황녀', description: '황실의 딸' },
      { name: '공작가', description: '최상위 귀족 가문' },
      { name: '몰락 귀족', description: '가세가 기운 가문' },
      { name: '사교계 데뷔', description: '귀족 사회 첫 등장' },
      { name: '무도회', description: '귀족 연회' },
      { name: '시한부', description: '정해진 죽음을 앞둔 인물' },
      { name: '집착 남주', description: '주인공에게 집착하는 상대역' },
      { name: '역하렘', description: '여러 남성 인물의 호감' },
      { name: '육아물', description: '아이를 돌보는 이야기' },
      { name: '입양', description: '새 가문에 들어감' },
      { name: '성녀', description: '신성력을 가진 여성' },
      { name: '가짜 성녀', description: '성녀를 사칭하는 인물' },
      { name: '신전', description: '종교 세력' },
      { name: '계모와 이복 자매', description: '가족 내 대립' },
      { name: '복수', description: '배신자에게 되갚음' },
      { name: '마탑주', description: '마법사 집단의 수장' },
      { name: '기사단장', description: '기사단의 지휘관' },
      { name: '하녀·시녀', description: '귀족을 모시는 신분' },
      { name: '황실 암투', description: '황위 다툼' },
      { name: '저주', description: '마법적 저주와 해제' },
      { name: '마력 폭주', description: '통제 못 한 마력' },
      { name: '계약 연애', description: '조건을 정한 연애' },
      { name: '사생아', description: '혼외 자녀' },
      { name: '남장', description: '신분을 숨긴 남장' },
      { name: '독살 음모', description: '독을 이용한 암살 시도' },
    ],
    styleDefaults: {
      pov: '3인칭 제한',
      tense: '과거',
      sentenceLength: [15, 35],
      sentencesPerParagraph: [1, 3],
      dialogueRatio: [40, 60],
    },
    arcDefaults: [
      { name: '각성과 결심', percent: 20, goal: '새 삶을 받아들이고 목표를 정한다' },
      { name: '관계의 시작', percent: 30, goal: '상대역과 계약·동맹을 맺고 첫 위기를 넘는다' },
      { name: '음모와 시련', percent: 30, goal: '가문·황실 음모로 관계와 목표가 흔들린다' },
      { name: '결실', percent: 20, goal: '음모를 해결하고 관계를 완성한다' },
    ],
    documentGuidance: {
      project_brief:
        '로그라인에 주인공이 처한 신분·운명과 로맨스 상대를 함께 드러낸다. 톤 키워드에 감정선 온도(달달·피폐·코믹 등)를 1개 포함한다.',
      worldbuilding:
        '규칙 체계는 마법·신성력·저주 중 이 작품이 쓰는 것을 등급·대가와 함께 쓰고, 사회 구조에 작위 서열(황실·공작·후작·백작·자작·남작 등 이 작품의 서열)을 쓴다.',
      characters:
        '상대역 말투 예시에 신분에 맞는 존대·하대 차이를 드러낸다. 조연에 주인공 편 조력자 1명과 대립 인물 1명 이상을 둔다.',
      arc_structure:
        '주요 사건에 감정선 전환점(첫 만남·오해·고백·위기·결합)을 회차 위치와 함께 넣는다. 떡밥에 주인공 정체·과거 비밀을 1개 이상 둔다.',
      episode_outline:
        '회차마다 사건 진행과 감정선 진행 중 최소 하나를 핵심 사건에 쓴다. 절단 신공은 관계 긴장 또는 정체 발각 위기로 맺는다.',
      style_guide:
        '감정 묘사는 표정·행동·짧은 속마음으로 쓰고, 예시 문단 2에 상대역과의 대화를 넣는다.',
    },
    episodeGuidance:
      '장면마다 인물의 감정 변화를 행동·대사로 한 번 이상 보여 준다. 귀족 호칭과 존대 체계를 인물 설정대로 지킨다.',
  }),
);
