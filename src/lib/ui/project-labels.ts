// 프로젝트 목록 라벨(11 5.1·6.7). lib-pure 규칙 때문에 enum 코드 목록을 여기 둔다(labels.ts와 같은 방식, D-353).
export const GENRE_TEMPLATE_CODES = [
  'romance_fantasy',
  'modern_fantasy',
  'wuxia',
  'fantasy',
] as const;
export type GenreTemplateCode = (typeof GENRE_TEMPLATE_CODES)[number];

export const GENRE_TEMPLATE_LABELS: Record<GenreTemplateCode, string> = {
  romance_fantasy: '로맨스판타지',
  modern_fantasy: '현대판타지',
  wuxia: '무협',
  fantasy: '판타지',
};

export const genreTemplateLabel = (code: string): string =>
  (GENRE_TEMPLATE_LABELS as Record<string, string | undefined>)[code] ?? code;

export const GATE_LABEL_CODES = ['writable', 'planning', 'paused'] as const;
export type GateLabelCode = (typeof GATE_LABEL_CODES)[number];

// 11 5.1 `gateLabel`: writable 초록 ✓ / planning 회색 ◔ / paused 주황 ⏸
export const GATE_LABELS: Record<GateLabelCode, { text: string; symbol: string; tone: string }> = {
  writable: { text: '집필 가능', symbol: '✓', tone: 'text-green-700' },
  planning: { text: '기획 중', symbol: '◔', tone: 'text-muted-foreground' },
  paused: { text: '집필 일시 정지', symbol: '⏸', tone: 'text-orange-700' },
};
