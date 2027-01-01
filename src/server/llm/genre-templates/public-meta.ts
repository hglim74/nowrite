import 'server-only';

// 생성 마법사 장르 카드·추천 키워드용 공개 메타(11 5.2 `GenreTemplateCards`, D-92). 서버 컴포넌트가 props로
// 넘기므로 프롬프트 블록·관습 목록 등 나머지 템플릿 필드는 브라우저로 보내지 않는다.
// 추천 키워드는 화면 전용이라 프롬프트에 들어가지 않는다. 템플릿 `version`을 올리지 않는다(D-731).
import { GENRE_TEMPLATES, type GenreTemplate } from '@/db/schema/enums';

import { GENRE_TEMPLATE_DEFS } from './index';

// 03 FR-101 단계 2: 장르마다 클릭 추가용 추천 키워드 10개(각 30자 이하, 쉼표 없음).
export const RECOMMENDED_KEYWORDS: Readonly<Record<GenreTemplate, readonly string[]>> = {
  romance_fantasy: [
    '빙의',
    '회귀',
    '계약 결혼',
    '악녀',
    '황태자',
    '공작가',
    '집착남주',
    '육아물',
    '원작 파괴',
    '사교계',
  ],
  modern_fantasy: [
    '헌터',
    '게이트',
    '상태창',
    '레벨업',
    '회귀',
    '재벌',
    '던전',
    '각성',
    '아포칼립스',
    '전문가물',
  ],
  wuxia: ['회귀', '복수', '마교', '무림맹', '기연', '환골탈태', '세가', '검법', '객잔', '천하제일'],
  fantasy: [
    '마법',
    '용사',
    '마왕',
    '기사',
    '영지물',
    '드래곤',
    '아카데미',
    '마탑',
    '전쟁',
    '이세계',
  ],
};

export interface GenrePublicMeta {
  id: GenreTemplate;
  label: string;
  description: string;
  cardConventions: readonly string[];
  recommendedKeywords: readonly string[];
}

export const listGenrePublicMeta = (): GenrePublicMeta[] =>
  GENRE_TEMPLATES.map((id) => {
    const def = GENRE_TEMPLATE_DEFS[id];
    return {
      id,
      label: def.label,
      description: def.description,
      cardConventions: def.cardConventions,
      recommendedKeywords: RECOMMENDED_KEYWORDS[id],
    };
  });
