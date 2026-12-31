import 'server-only';

// 현대판타지 장르 템플릿(10 8.4). 명세 표를 글자 그대로 옮긴다. 내용을 바꾸면 version 정수를 올린다(10 10.1, D-146).
import { deepFreeze, type GenreTemplateDef, GenreTemplateSchema } from './types';

export const MODERN_FANTASY: GenreTemplateDef = deepFreeze(
  GenreTemplateSchema.parse({
    id: 'modern_fantasy',
    version: 'modern_fantasy@1',
    label: '현대판타지',
    description:
      '현대 한국 또는 현대 도시를 배경으로 초월적 능력·시스템·회귀가 더해진 장르입니다. 성장 수치가 눈에 보이는 상승감과 현실 사회의 반응이 주된 재미입니다.',
    cardConventions: ['헌터와 게이트', '상태창·레벨업', '회귀'],
    requiredSettings: [
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '능력 각성 조건과 등급 체계(최소 5단계)',
      },
      {
        docType: 'worldbuilding',
        section: '규칙 체계',
        item: '능력 성장 수단(레벨·스킬·아이템 등)과 그 제약',
      },
      {
        docType: 'worldbuilding',
        section: '사회 구조',
        item: '능력자를 관리하는 기관·길드와 일반 사회의 관계',
      },
      { docType: 'characters', section: '주연', item: '주인공의 각성 전 처지와 능력의 고유 제약' },
      {
        docType: 'arc_structure',
        section: '아크 분할',
        item: '아크마다 주인공 등급·지위의 도달 목표',
      },
      {
        docType: 'style_guide',
        section: '문장 길이',
        item: '시스템 메시지 표기 형식(괄호·대괄호 등) 1개를 정함',
      },
    ],
    conventionGuide: {
      use: [
        '아크마다 눈에 보이는 성장 단계 제시',
        '능력에 비용·제약을 두어 긴장 유지',
        '일반 사회·언론·기관의 반응으로 성취감 강화',
        '시스템 메시지는 짧게, 장면 흐름을 끊지 않게',
        '회차 끝에 새 위협·보상 예고',
      ],
      avoid: [
        '제약 없는 무한 성장',
        '시스템 메시지 나열로 회차 분량 채우기',
        '실존 기업·연예인을 등장인물로 쓰기',
        '매 회 같은 패턴의 사냥 반복',
        '숫자 스탯 표를 길게 나열',
      ],
    },
    conventionalElements: [
      { name: '회귀', description: '과거로 돌아가 다시 삶' },
      { name: '헌터', description: '괴물을 사냥하는 능력자' },
      { name: '게이트', description: '다른 공간과 이어진 문' },
      { name: '던전', description: '괴물이 있는 공략 공간' },
      { name: '상태창', description: '능력치를 보여 주는 창' },
      { name: '각성', description: '능력을 처음 얻음' },
      { name: '능력자 등급', description: 'S~F 같은 등급' },
      { name: '길드', description: '능력자 조직' },
      { name: '레벨업', description: '수치 성장' },
      { name: '스킬', description: '이름 붙은 능력' },
      { name: '시스템 메시지', description: '안내 문구' },
      { name: '퀘스트', description: '수행 과제와 보상' },
      { name: '탑 등반', description: '층을 오르는 시험' },
      { name: '재벌가', description: '대기업 가문' },
      { name: '회귀 투자', description: '미래 지식으로 투자' },
      { name: '연예계', description: '연예 산업 배경' },
      { name: '아포칼립스', description: '문명 붕괴 이후' },
      { name: '좀비', description: '감염된 괴물' },
      { name: '귀환자', description: '다른 세계에서 돌아온 인물' },
      { name: '마석', description: '괴물에게서 얻는 자원' },
      { name: '몬스터 웨이브', description: '괴물 대량 출현' },
      { name: '능력자 협회', description: '관리 기관' },
      { name: '랭킹', description: '능력자 순위' },
      { name: '히든 클래스', description: '숨은 직업' },
      { name: '스탯', description: '능력 수치' },
      { name: '인벤토리', description: '아이템 보관 공간' },
      { name: '튜토리얼', description: '초기 시험 단계' },
      { name: '후원자 시스템', description: '초월적 존재의 후원' },
      { name: '재능 감정', description: '능력 판별' },
      { name: '전문가물', description: '의사·변호사 등 직업 성공' },
      { name: '스포츠 회귀', description: '운동선수 재도전' },
      { name: '빙의', description: '다른 사람 몸에 깨어남' },
      { name: '게임 현실화', description: '게임이 현실이 됨' },
      { name: '아이템 강화', description: '장비 성능 향상' },
    ],
    styleDefaults: {
      pov: '1인칭 주인공',
      tense: '과거',
      sentenceLength: [15, 35],
      sentencesPerParagraph: [1, 3],
      dialogueRatio: [30, 50],
    },
    arcDefaults: [
      { name: '각성', percent: 10, goal: '능력을 얻고 첫 성공을 거둔다' },
      { name: '성장', percent: 25, goal: '등급을 올리고 조력자를 얻는다' },
      { name: '확장', percent: 25, goal: '조직·사회에서 지위를 얻고 경쟁자와 맞선다' },
      { name: '위기', percent: 25, goal: '큰 재앙이나 거대 세력과 충돌한다' },
      { name: '정점', percent: 15, goal: '최종 위협을 넘고 새 질서를 세운다' },
    ],
    documentGuidance: {
      project_brief:
        '차별점에 능력 체계 또는 소재 결합(예: 직업·스포츠·경영 등)의 새로움을 1개 이상 쓴다.',
      worldbuilding:
        '규칙 체계에 등급별로 가능한 일과 사회적 대우를 표로 쓰고, 능력 발현이 현대 사회에 들어온 시점과 변화를 시대·장소에 쓴다. 실존 기업·기관 이름 대신 가상 이름을 쓴다.',
      characters:
        '주인공 결핍을 각성 전 현실 문제(빚·가족·직장 등)로 구체화한다. 경쟁자 조연 1명 이상을 둔다.',
      arc_structure:
        '아크 핵심 목표에 등급·순위 등 수치로 확인 가능한 도달점을 쓴다. 반전에 시스템·능력의 숨은 정체를 1개 이상 둔다.',
      episode_outline:
        '회차마다 성장·보상·위협 중 하나를 핵심 사건에 넣는다. 같은 유형의 사냥·전투 회차가 3화 넘게 이어지지 않게 한다.',
      style_guide:
        '시스템 메시지 표기 규칙(예: 대괄호 한 줄)을 금지 표현 또는 예시 문단에 보여 준다.',
    },
    episodeGuidance:
      '시스템 메시지는 한 장면에 3줄 이하로 쓴다. 능력 사용에는 대가나 제약을 한 번 이상 보여 준다.',
  }),
);
