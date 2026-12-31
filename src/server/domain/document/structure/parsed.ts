import 'server-only';

// 10 3.9 문서 파싱 스키마(D-138). parseDocument() 결과 모양이고, 섹션이 없거나 비어 있으면 해당 필드는 null이다.
// 01 3.3 domain-no-llm 때문에 llm/output-schemas가 아니라 document 모듈에 둔다(D-715).
import { z } from 'zod';

export const GLOSSARY_CATEGORIES = [
  '인물',
  '지명',
  '조직',
  '능력',
  '물품',
  '사건',
  '기타',
] as const;
export const POV_VALUES = ['1인칭 주인공', '1인칭 관찰자', '3인칭 제한', '3인칭 전지'] as const;
export const TENSE_VALUES = ['과거', '현재'] as const;

const Item = z.string().min(1);
// "- **필드명**: 값" → { 필드명: 값 }
const Field = z.record(z.string(), z.string());
const H3 = z.object({ title: z.string(), fields: Field, body: z.string() });
export type H3Entry = z.infer<typeof H3>;

export const ProjectBriefParsed = z.object({
  titleCandidates: z.array(Item).nullable(),
  logline: z.string().nullable(),
  genre: z.object({ main: z.string(), subGenres: z.array(z.string()) }).nullable(),
  targetReaders: z.string().nullable(),
  tone: z.array(z.object({ keyword: z.string(), description: z.string() })).nullable(),
  coreAppeal: z.array(Item).nullable(),
  differentiation: z.array(z.object({ convention: z.string(), thisWork: z.string() })).nullable(),
  synopsis: z.string().nullable(),
});
export type ProjectBriefParsed = z.infer<typeof ProjectBriefParsed>;

export const WorldbuildingParsed = z.object({
  eraSetting: z.object({ text: z.string(), regions: z.array(Item) }).nullable(),
  socialStructure: z.object({ text: z.string(), factions: z.array(Item) }).nullable(),
  rulesSystem: z.object({ text: z.string(), subsections: z.array(H3) }).nullable(),
  glossary: z
    .array(
      z.object({
        term: z.string().min(1).max(100),
        category: z.enum(GLOSSARY_CATEGORIES),
        description: z.string(),
        aliases: z.array(z.string()).max(20),
        row: z.number().int(),
      }),
    )
    .nullable(),
  history: z.array(Item).nullable(),
});
export type WorldbuildingParsed = z.infer<typeof WorldbuildingParsed>;

export const CharactersParsed = z.object({
  // fields: 역할·나이·외형·성격·목표·결핍·말투·말투 예시
  main: z.array(H3).nullable(),
  // fields: 역할·나이·성격·목표·주인공과의 관계·말투 예시
  supporting: z.array(H3).nullable(),
  relationships: z
    .array(z.object({ a: z.string(), b: z.string(), relation: z.string(), direction: z.string() }))
    .nullable(),
  // fields: 시작 상태·전환점·도달 상태
  growthArcs: z.array(H3).nullable(),
});
export type CharactersParsed = z.infer<typeof CharactersParsed>;

const PositionedItem = z.object({
  text: z.string(),
  episode: z.number().int().nullable(),
  line: z.string(),
});

export const ArcStructureParsed = z.object({
  arcs: z
    .array(
      z.object({
        arc: z.number().int().min(1),
        name: z.string(),
        from: z.number().int(),
        to: z.number().int(),
        goal: z.string(),
      }),
    )
    .nullable(),
  majorEvents: z
    .array(z.object({ arcName: z.string(), events: z.array(PositionedItem) }))
    .nullable(),
  twists: z.array(PositionedItem).nullable(),
  endingDirection: z.string().nullable(),
  foreshadowing: z
    .array(
      z.object({
        id: z.string().regex(/^F-\d{3,}$/),
        content: z.string(),
        plantEpisode: z.number().int(),
        // "미회수" → null
        resolveEpisode: z.number().int().nullable(),
      }),
    )
    .nullable(),
});
export type ArcStructureParsed = z.infer<typeof ArcStructureParsed>;

export const EpisodeOutlineParsed = z.object({
  episodes: z
    .array(
      z.object({
        episode: z.number().int().min(1),
        title: z.string(),
        coreEvent: z.string().nullable(),
        characters: z.array(z.string()).nullable(),
        cliffhanger: z.string().nullable(),
        // "없음" → []
        resolve: z.array(z.string()).nullable(),
        plant: z.array(z.string()).nullable(),
        // 항목 원문(⑤ 병합·보존 비교용)
        raw: z.string(),
      }),
    )
    .nullable(),
});
export type EpisodeOutlineParsed = z.infer<typeof EpisodeOutlineParsed>;

const IntRange = z.object({ min: z.number().int(), max: z.number().int() });

export const StyleGuideParsed = z.object({
  pov: z.enum(POV_VALUES).nullable(),
  tense: z.enum(TENSE_VALUES).nullable(),
  sentenceLength: IntRange.nullable(),
  sentencesPerParagraph: IntRange.nullable(),
  dialogueRatio: z
    .object({ min: z.number().int().min(0).max(100), max: z.number().int().min(0).max(100) })
    .nullable(),
  forbiddenExpressions: z.array(Item).nullable(),
  samples: z.array(z.object({ title: z.string(), text: z.string() })).nullable(),
});
export type StyleGuideParsed = z.infer<typeof StyleGuideParsed>;

export const DocumentParsed = z.discriminatedUnion('type', [
  z.object({ type: z.literal('project_brief'), data: ProjectBriefParsed }),
  z.object({ type: z.literal('worldbuilding'), data: WorldbuildingParsed }),
  z.object({ type: z.literal('characters'), data: CharactersParsed }),
  z.object({ type: z.literal('arc_structure'), data: ArcStructureParsed }),
  z.object({ type: z.literal('episode_outline'), data: EpisodeOutlineParsed }),
  z.object({ type: z.literal('style_guide'), data: StyleGuideParsed }),
]);
export type DocumentParsed = z.infer<typeof DocumentParsed>;
