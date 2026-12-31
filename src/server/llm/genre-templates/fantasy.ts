import 'server-only';

// 판타지 장르 템플릿(10 8.6). 명세 표를 글자 그대로 옮긴다. 내용을 바꾸면 version 정수를 올린다(10 10.1, D-146).
import { deepFreeze, type GenreTemplateDef, GenreTemplateSchema } from './types';

export const FANTASY: GenreTemplateDef = deepFreeze(
  GenreTemplateSchema.parse({
    id: 'fantasy',
    version: 'fantasy@2',
    label: '판타지',
    description:
      '마법과 이종족이 존재하는 이세계를 배경으로 모험·전쟁·영지 경영 등을 그리는 장르입니다. 세계의 비밀을 풀어 가는 탐험과 힘의 성장이 주된 재미입니다.',
    cardConventions: ['마법과 마나', '용사와 마왕', '기사와 오러'],
    requiredSettings: [
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '마법(또는 오러 등 힘) 체계의 원천·단계(최소 4단계)·대가',
      },
      { docType: 'worldbuilding', section: '시대·장소', item: '대륙·국가 구도와 이종족 분포' },
      {
        docType: 'worldbuilding',
        section: '사회 구조',
        item: '국가·종교·마법사 집단 중 주요 세력 3개 이상',
      },
      {
        docType: 'worldbuilding',
        section: '역사·연표',
        item: '현재 갈등의 원인이 된 과거 사건 1개 이상',
      },
      { docType: 'characters', section: '주연', item: '주인공의 힘의 출발점과 고유 제약' },
      { docType: 'arc_structure', section: '반전', item: '세계의 비밀과 관련된 반전 1개 이상' },
    ],
    conventionGuide: {
      use: [
        '세계의 비밀을 아크마다 한 겹씩 공개',
        '힘의 단계 상승에 대가·위험 부여',
        '이종족·국가 간 이해관계로 갈등 설계',
        '탐험 장소마다 고유 규칙 하나 제시',
        '회차 끝에 새 장소·위협·비밀 예고',
      ],
      avoid: [
        '설정 백과식 장문 해설',
        '이유 없는 절대 악 마왕',
        '이종족을 외형 차이로만 묘사',
        '매 회 같은 던전 공략 패턴',
        '마법 이름만 바꾼 반복 전투',
      ],
    },
    conventionalElements: [
      { name: '마탑', description: '마법사들의 탑·조직' },
      { name: '용사', description: '선택받은 영웅' },
      { name: '마왕', description: '마족의 왕' },
      { name: '엘프', description: '숲의 장수 종족' },
      { name: '드워프', description: '대장장이 종족' },
      { name: '드래곤', description: '고대 용' },
      { name: '마법 서클', description: '마법 단계 단위' },
      { name: '기사', description: '기사 계급' },
      { name: '오러', description: '기사의 기운' },
      { name: '소드 마스터', description: '검술 최상위' },
      { name: '마나', description: '마법의 원천' },
      { name: '정령술', description: '정령을 부리는 마법' },
      { name: '신성력', description: '신의 힘' },
      { name: '제국', description: '거대 국가' },
      { name: '왕국', description: '왕이 다스리는 나라' },
      { name: '용병', description: '돈을 받고 싸우는 무리' },
      { name: '모험가 길드', description: '의뢰 중개 조직' },
      { name: '던전', description: '탐험 공간' },
      { name: '마물', description: '괴물' },
      { name: '이세계 소환', description: '다른 세계로 불려 감' },
      { name: '영지물', description: '영지 경영' },
      { name: '귀족 작위', description: '신분 체계' },
      { name: '마법 아카데미', description: '마법 학교' },
      { name: '성검', description: '신성한 검' },
      { name: '마검', description: '저주받은 검' },
      { name: '고대 유적', description: '옛 문명의 흔적' },
      { name: '예언', description: '정해진 미래' },
      { name: '신탁', description: '신의 계시' },
      { name: '흑마법사', description: '금지된 마법 사용자' },
      { name: '언데드', description: '되살아난 시체' },
      { name: '리치', description: '불사의 마법사' },
      { name: '고블린·오크', description: '하급 이종족' },
      { name: '마족', description: '마계의 종족' },
      { name: '회귀', description: '과거로 돌아감' },
      { name: '빙의', description: '다른 사람 몸에 깨어남' },
    ],
    styleDefaults: {
      pov: '3인칭 제한',
      tense: '과거',
      sentenceLength: [20, 45],
      sentencesPerParagraph: [1, 3],
      dialogueRatio: [25, 45],
    },
    arcDefaults: [
      { name: '출발', percent: 15, goal: '일상을 떠나 모험·사명을 시작한다' },
      { name: '동료와 시험', percent: 30, goal: '동료를 모으고 힘을 키운다' },
      { name: '세계의 비밀', percent: 35, goal: '세계의 숨은 진실과 큰 적을 마주한다' },
      { name: '최후의 전투', percent: 20, goal: '최종 대결로 세계의 운명을 정한다' },
    ],
    documentGuidance: {
      project_brief: '차별점에 마법 체계·세계 구조·주인공 역할 중 1개 이상의 새로운 조합을 쓴다.',
      worldbuilding:
        '규칙 체계에 마법 단계(서클·계급 등 이 작품의 단위)와 단계별 가능한 일·대가를 표로 쓰고, 고유명사 사전에 국가·종족·주요 마법 이름을 새로 지어 등록한다.',
      characters:
        '이종족 인물은 종족 문화가 말투·가치관에 드러나게 쓴다. 동료 조연을 2명 이상 둔다.',
      arc_structure:
        '아크마다 새 무대(지역)와 그 지역의 핵심 갈등을 주요 사건에 넣는다. 떡밥에 세계의 기원·예언 중 1개 이상을 둔다.',
      episode_outline: '탐험·전투·관계 회차를 섞고 같은 유형이 3화 넘게 이어지지 않게 한다.',
      style_guide:
        '예시 문단 1에 낯선 장소 묘사를 감각 중심으로, 예시 문단 2에 동료 간 대화를 넣는다.',
    },
    episodeGuidance:
      '새 설정은 장면당 1개만 소개하고 인물의 행동·대사로 보여 준다. 마법 사용에는 마나 소모 등 대가를 보여 준다.',
  }),
);
