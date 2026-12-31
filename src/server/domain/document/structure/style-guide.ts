import 'server-only';

// ⑥ 문체 가이드(03 FR-116) 파싱·구조 검사.
import type { StructureCollector } from './collector';
import { listItems, parseFields, splitH3 } from './markdown';
import { POV_VALUES, TENSE_VALUES, type StyleGuideParsed } from './parsed';

const S = {
  povTense: '시점·시제',
  sentenceLength: '문장 길이',
  dialogueRatio: '대사 비율',
  forbiddenExpressions: '금지 표현',
  samples: '예시 문단',
} as const;

const RANGE = /(\d+)\s*[-~–]\s*(\d+)/;
const SAMPLE_TITLE = /^예시\s*\d+/;

interface IntRange {
  min: number;
  max: number;
}

// "20-40자", "30~50%" → { min, max }. 정수 범위가 없거나 min > max면 null.
export const parseIntRange = (value: string | undefined): IntRange | null => {
  const match = value === undefined ? null : RANGE.exec(value);
  if (!match) return null;
  const range = { min: Number(match[1]), max: Number(match[2]) };
  return range.min <= range.max ? range : null;
};

const isOneOf = <T extends string>(values: readonly T[], value: string | undefined): value is T =>
  value !== undefined && (values as readonly string[]).includes(value);

const normalize = (text: string): string => text.normalize('NFC').toLowerCase();

export const analyzeStyleGuide = (c: StructureCollector): StyleGuideParsed => {
  const data: StyleGuideParsed = {
    pov: null,
    tense: null,
    sentenceLength: null,
    sentencesPerParagraph: null,
    dialogueRatio: null,
    forbiddenExpressions: null,
    samples: null,
  };

  const povTense = c.section(S.povTense);
  if (povTense !== null) {
    const fields = parseFields(povTense);
    const pov = fields['시점'];
    const tense = fields['시제'];
    if (isOneOf(POV_VALUES, pov)) data.pov = pov;
    else
      c.warn(
        'format_invalid',
        S.povTense,
        `필드 "시점"은 ${POV_VALUES.join('·')} 중 하나여야 합니다.`,
      );
    if (isOneOf(TENSE_VALUES, tense)) data.tense = tense;
    else
      c.warn(
        'format_invalid',
        S.povTense,
        `필드 "시제"는 ${TENSE_VALUES.join('·')} 중 하나여야 합니다.`,
      );
  }

  const sentence = c.section(S.sentenceLength);
  if (sentence !== null) {
    const fields = parseFields(sentence);
    data.sentenceLength = parseIntRange(fields['평균 문장 길이']);
    data.sentencesPerParagraph = parseIntRange(fields['문단당 문장 수']);
    if (data.sentenceLength === null && data.sentencesPerParagraph === null) {
      c.warn(
        'format_invalid',
        S.sentenceLength,
        '"- **평균 문장 길이**: 20-40자" 형식의 정수 범위가 없습니다.',
      );
    }
  }

  const dialogue = c.section(S.dialogueRatio);
  if (dialogue !== null) {
    const range = parseIntRange(parseFields(dialogue)['대사 비율']);
    if (range === null || range.max > 100) {
      c.warn(
        'format_invalid',
        S.dialogueRatio,
        '"- **대사 비율**: 30-50%" 형식의 0~100 범위가 아닙니다.',
      );
    } else {
      data.dialogueRatio = range;
    }
  }

  const forbidden = c.section(S.forbiddenExpressions);
  if (forbidden !== null) {
    data.forbiddenExpressions = listItems(forbidden);
    c.count(S.forbiddenExpressions, '금지 표현', data.forbiddenExpressions.length, 3);
    const items = data.forbiddenExpressions.map(normalize);
    const missing = (c.project?.forbiddenElements ?? []).filter(
      (element) => !items.some((item) => item.includes(normalize(element))),
    );
    if (missing.length > 0) {
      c.warn(
        'min_count',
        S.forbiddenExpressions,
        `프로젝트 금지 요소 ${missing.map((m) => `"${m}"`).join(', ')}이(가) 목록에 없습니다.`,
      );
    }
  }

  const samples = c.section(S.samples);
  if (samples !== null) {
    data.samples = [];
    for (const item of splitH3(samples).items) {
      if (!SAMPLE_TITLE.test(item.title)) {
        c.warn(
          'format_invalid',
          S.samples,
          `"### ${item.title}"은(는) "### 예시 n" 형식이 아닙니다.`,
        );
        continue;
      }
      data.samples.push({ title: item.title, text: item.body });
      c.length(S.samples, `"${item.title}"`, item.body, 300, 800);
    }
    c.count(S.samples, '예시 문단', data.samples.length, 2);
  }

  return data;
};
