import 'server-only';

// 무협 장르 템플릿(10 8.5). 명세 표를 글자 그대로 옮긴다. 내용을 바꾸면 version 정수를 올린다(10 10.1, D-146).
import { deepFreeze, type GenreTemplateDef, GenreTemplateSchema } from './types';

export const WUXIA: GenreTemplateDef = deepFreeze(
  GenreTemplateSchema.parse({
    id: 'wuxia',
    version: 'wuxia@1',
    label: '무협',
    description:
      '강호와 무림을 무대로 무공을 닦는 인물들의 성장·복수·대의를 그리는 장르입니다. 무공 경지의 상승과 문파·세력 간 다툼이 주된 재미입니다.',
    cardConventions: ['무공 경지와 내공', '정파·사파·마교', '기연과 복수'],
    requiredSettings: [
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '무공 경지 단계(최소 5단계)와 단계별 가능한 일',
      },
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '내공 수련 방식과 부작용(주화입마 등)의 대가',
      },
      {
        docType: 'worldbuilding',
        section: '사회 구조',
        item: '정파·사파·마교(또는 이에 해당하는 세력)의 구도와 주요 문파',
      },
      {
        docType: 'worldbuilding',
        section: '고유명사 사전',
        item: '주요 무공 이름은 분류 "능력"으로 등록',
      },
      { docType: 'characters', section: '주연', item: '주인공의 소속 문파·사승 관계' },
      { docType: 'arc_structure', section: '아크 분할', item: '아크마다 주인공 경지 도달 목표' },
    ],
    conventionGuide: {
      use: [
        '경지 상승은 수련·깨달음·대가를 거쳐 보여 줌',
        '문파 간 이해관계로 갈등 동기 부여',
        '무공 묘사는 초식 이름보다 움직임과 결과 중심',
        '강호 의리·은원 관계를 사건 동력으로 사용',
        '회차 끝에 강적 등장·은원 폭로 배치',
      ],
      avoid: [
        '초식 이름만 나열하는 전투',
        '근거 없는 경지 급상승',
        '실존 역사 인물을 무림 인물로 등장',
        '고어 한자어 남용으로 읽기 어렵게 함',
        '매 회 같은 비무 패턴 반복',
      ],
    },
    conventionalElements: [
      { name: '천마', description: '마교의 지존' },
      { name: '정사대전', description: '정파와 사파의 전쟁' },
      { name: '환골탈태', description: '몸이 새로 태어나는 변화' },
      { name: '무림맹', description: '정파 연합' },
      { name: '마교', description: '마도 세력' },
      { name: '구파일방', description: '정파 대문파 묶음' },
      { name: '오대세가', description: '무가 명문가 묶음' },
      { name: '사파', description: '정파에 맞서는 세력' },
      { name: '내공', description: '몸 안의 기운' },
      { name: '단전', description: '내공이 모이는 곳' },
      { name: '주화입마', description: '수련 부작용' },
      { name: '기연', description: '뜻밖의 큰 행운' },
      { name: '영약', description: '내공을 늘리는 약' },
      { name: '비급', description: '무공 비서' },
      { name: '검기', description: '검에 실린 기운' },
      { name: '검강', description: '형체를 가진 검의 기운' },
      { name: '이기어검', description: '기로 검을 다룸' },
      { name: '경공', description: '몸을 가볍게 하는 무공' },
      { name: '점혈', description: '혈도를 눌러 제압' },
      { name: '혈도', description: '기의 길목' },
      { name: '임독양맥 타통', description: '기맥을 뚫음' },
      { name: '회귀', description: '과거로 돌아감' },
      { name: '복수', description: '원수 갚기' },
      { name: '사부와 제자', description: '사승 관계' },
      { name: '문파 재건', description: '몰락한 문파를 일으킴' },
      { name: '비무대회', description: '무공 겨루기 대회' },
      { name: '표국', description: '호송 업체' },
      { name: '객잔', description: '숙박·주점' },
      { name: '개방', description: '거지 문파' },
      { name: '소림·무당', description: '대표 정파 문파' },
      { name: '화경', description: '높은 경지 이름' },
      { name: '현경', description: '화경 위 경지' },
      { name: '생사경', description: '최상위 경지' },
      { name: '독공', description: '독을 쓰는 무공' },
      { name: '혈교', description: '피를 쓰는 사교' },
      { name: '살수', description: '암살자' },
      { name: '무림 첩보 조직', description: '정보 단체' },
      { name: '금제', description: '무공을 봉인함' },
    ],
    styleDefaults: {
      pov: '3인칭 제한',
      tense: '과거',
      sentenceLength: [20, 40],
      sentencesPerParagraph: [1, 3],
      dialogueRatio: [30, 45],
    },
    arcDefaults: [
      { name: '입문과 기연', percent: 15, goal: '무공에 입문하고 첫 기연을 얻는다' },
      { name: '강호 출도', percent: 30, goal: '강호에 나가 은원을 맺고 이름을 알린다' },
      { name: '대전의 그림자', percent: 35, goal: '세력 간 대립과 음모에 휘말려 경지를 높인다' },
      { name: '결착', percent: 20, goal: '최대 숙적과 겨루어 은원을 끝맺는다' },
    ],
    documentGuidance: {
      project_brief: '로그라인에 주인공의 무공 출발점(약점·기연)과 은원 관계를 드러낸다.',
      worldbuilding:
        '규칙 체계 등급 H3에 이 작품의 경지 이름을 새로 정하거나 장르 관용 경지를 쓰되 단계별 내공·무공 수준을 표로 쓴다. 문파 이름은 새로 짓는다.',
      characters:
        '말투에 무림인 화법(하오체·하게체 등)과 신분별 존대를 인물마다 정한다. 사부 또는 스승 역 조연을 둔다.',
      arc_structure:
        '주요 사건에 경지 돌파 회차와 비무·대회·전쟁 같은 세력 사건을 넣는다. 떡밥에 무공 비급·출생 비밀 중 1개 이상을 둔다.',
      episode_outline: '전투 회차가 연속 3화를 넘지 않게 수련·정보·관계 회차를 섞는다.',
      style_guide:
        '예시 문단 1에 무공 대결 묘사(움직임·기세·결과)를, 예시 문단 2에 하오체 등 무림 화법 대화를 넣는다.',
    },
    episodeGuidance:
      '무공 장면은 초식 이름을 장면당 2개 이하로 쓰고 움직임과 결과로 묘사한다. 인물별 화법(하오체 등)을 인물 설정대로 지킨다.',
  }),
);
