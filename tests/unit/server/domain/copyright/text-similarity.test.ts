// 텍스트 유사도 일치 계산·코퍼스 규칙(06 FR-440·FR-441, 14 8.1 CF-TX, T-305). 메모리 색인(U)으로 본다.
// SQL 경로(★ 행)·색인 대기(CF-TX-21)·설정 저장(CF-TX-18)은 T-305 B의 통합 테스트가 맡는다.
import { describe, expect, it } from 'vitest';

import type { CopyrightTargetType } from '@/db/schema/enums';
import {
  computeShingles,
  computeTextSimilarity,
  findRawMatches,
  isComparableSource,
  isMeaningfulMatch,
  judgeTextMatch,
  pickRepresentatives,
  SHINGLE_CHARS,
  type TextCorpus,
  type TextThresholds,
} from '@/server/domain/copyright/text-similarity';

import {
  createMemoryTextCorpus,
  type MemoryCorpusSource,
} from '../../../../helpers/memory-text-corpus';

// 공백·문장부호 없는 창작 문장 161자. 20자 창이 한 번씩만 나온다(대각선이 하나뿐).
const POOL = Array.from(
  '그날밤바람이거세게불어오자검은옷을입은사내가성문앞에멈춰서서오래된칼자루를천천히움켜쥐었다' +
    '하늘에는별하나보이지않았고멀리서종소리만희미하게울려퍼졌다사내는숨을고르며지난십년동안' +
    '잊으려애썼던얼굴들을하나씩떠올렸다스승의마지막당부와불타던마을의비명소리가아직도귓가에' +
    '선명했다그는이번에야말로모든빚을갚겠노라다짐하며성문을밀었다',
);
const common = (length: number, from = 0) => POOL.slice(from, from + length).join('');

// 앞뒤 글자가 서로 달라 일치가 정확히 가운데 부분에서 끝난다.
const targetText = (middle: string) => `어느날 ${middle} 라고했다`;
const sourceText = (middle: string) => `옛날옛적 ${middle} 였다`;

const DEFAULT: TextThresholds = { warn: 20, block: 50 };
const PROJECT = 'project-target';
const OTHER = 'project-other';

const otherEpisode = (middle: string, id = 'src-episode'): MemoryCorpusSource => ({
  sourceVersionId: id,
  projectId: OTHER,
  sourceType: 'episode',
  text: sourceText(middle),
});

const check = (
  corpus: TextCorpus,
  text: string,
  options: {
    targetType?: CopyrightTargetType;
    thresholds?: TextThresholds;
    exclude?: string[];
  } = {},
) =>
  computeTextSimilarity(
    {
      projectId: PROJECT,
      targetType: options.targetType ?? 'episode',
      text,
      excludeSourceVersionIds: options.exclude ?? ['target-version'],
      thresholds: options.thresholds ?? DEFAULT,
    },
    corpus,
  );

// 일치 L자를 다른 프로젝트 확정 회차와 만들고 판정을 본다.
const matchOf = async (length: number, thresholds: TextThresholds = DEFAULT) => {
  const corpus = createMemoryTextCorpus([otherEpisode(common(length))]);
  return check(corpus, targetText(common(length)), { thresholds });
};

describe('computeShingles', () => {
  it('FR-440 정규화 길이 n → n − 19개 창, 20자 미만 → 0개', () => {
    expect(computeShingles(POOL.slice(0, 19))).toEqual([]);
    const shingles = computeShingles(POOL.slice(0, 25));
    expect(shingles).toHaveLength(25 - SHINGLE_CHARS + 1);
    expect(shingles.map((s) => s.offset)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(new Set(shingles.map((s) => s.hash)).size).toBe(6);
  });
});

describe('CF-TX 경계(W=20, B=50)', () => {
  it('CF-TX-01 AC-441-2 R-TX-4 19자 일치 → finding 0, pass', async () => {
    expect((await matchOf(19)).matches).toEqual([]);
  });

  it.each([
    ['CF-TX-02', 20],
    ['CF-TX-03', 21],
    ['CF-TX-04 AC-441-2', 49],
  ])('%s R-TX-3 %i자 일치 → warn', async (_id, length) => {
    const { matches } = await matchOf(length);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ verdict: 'warn', rule: 'R-TX-3', matchLength: length });
  });

  it.each([
    ['CF-TX-05 AC-441-1', 50],
    ['CF-TX-06', 51],
  ])('%s R-TX-1 %i자 일치 → block, matchLength 그대로', async (_id, length) => {
    const { matches } = await matchOf(length);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      verdict: 'block',
      rule: 'R-TX-1',
      matchLength: length,
      sameProject: false,
      otherSources: 0,
    });
  });

  it('CF-TX-05 일치 구간 → 대상·출처 원문 span과 정규화 텍스트', async () => {
    const middle = common(50);
    const { matches } = await matchOf(50);
    const [match] = matches;
    const target = Array.from(targetText(middle));
    const source = Array.from(sourceText(middle));
    expect(target.slice(match?.span.start, match?.span.end).join('')).toBe(middle);
    expect(source.slice(match?.source.span.start, match?.source.span.end).join('')).toBe(middle);
    expect(match?.matchedText).toBe(middle);
    expect(match?.source).toMatchObject({ sourceVersionId: 'src-episode', projectId: OTHER });
  });

  it('CF-TX-07 R-TX-1 다른 프로젝트 승인 문서 ②(Markdown) 50자 → block', async () => {
    const corpus = createMemoryTextCorpus([
      {
        sourceVersionId: 'src-doc',
        projectId: OTHER,
        sourceType: 'document',
        text: `# 줄거리\n\n## 1막\n- 옛날옛적 **${common(25)}**${common(25, 25)} 였다`,
      },
    ]);
    const { matches } = await check(corpus, targetText(common(50)));
    expect(matches).toMatchObject([{ verdict: 'block', rule: 'R-TX-1', matchLength: 50 }]);
    expect(matches[0]?.source.sourceType).toBe('document');
  });

  it('CF-TX-08 AC-441-3 R-TX-2 같은 프로젝트 직전 확정 회차 120자 → warn, sameProject', async () => {
    const corpus = createMemoryTextCorpus([
      { ...otherEpisode(common(120)), projectId: PROJECT, sourceVersionId: 'prev-episode' },
    ]);
    const { matches } = await check(corpus, targetText(common(120)));
    expect(matches).toMatchObject([
      { verdict: 'warn', rule: 'R-TX-2', matchLength: 120, sameProject: true },
    ]);
  });

  it('CF-TX-08 R-TX-3 같은 프로젝트 회차와 30자 → warn(R-TX-3)', async () => {
    const corpus = createMemoryTextCorpus([
      { ...otherEpisode(common(30)), projectId: PROJECT, sourceVersionId: 'prev-episode' },
    ]);
    const { matches } = await check(corpus, targetText(common(30)));
    expect(matches).toMatchObject([{ verdict: 'warn', rule: 'R-TX-3', sameProject: true }]);
  });

  it('CF-TX-09 AC-440-3 회차 검사 ↔ 같은 프로젝트 ③ 승인본 60자 → finding 0(비교 제외)', async () => {
    const corpus = createMemoryTextCorpus([
      {
        sourceVersionId: 'own-doc',
        projectId: PROJECT,
        sourceType: 'document',
        text: sourceText(common(60)),
      },
    ]);
    const result = await check(corpus, targetText(common(60)));
    expect(result).toEqual({ matches: [], candidateSources: 0 });
  });

  it('CF-TX-10 FR-440 띄어쓰기·전각·곡선 따옴표만 다른 표기, 정규화 후 50자 → block', async () => {
    const corpus = createMemoryTextCorpus([otherEpisode(`"${common(23)}! ${common(24, 23)}"`)]);
    const target = targetText(`“${common(12)} ${common(11, 12)}！${common(24, 23)}”`);
    const { matches } = await check(corpus, target);
    expect(matches).toMatchObject([{ verdict: 'block', rule: 'R-TX-1', matchLength: 50 }]);
  });

  it('CF-TX-11 FR-440 원문 52자(공백 3자 포함), 정규화 후 49자 → warn', async () => {
    const spaced = `${common(10)} ${common(10, 10)} ${common(10, 20)} ${common(19, 30)}`;
    expect(Array.from(spaced)).toHaveLength(52);
    const corpus = createMemoryTextCorpus([otherEpisode(common(49))]);
    const { matches } = await check(corpus, targetText(spaced));
    expect(matches).toMatchObject([{ verdict: 'warn', rule: 'R-TX-3', matchLength: 49 }]);
  });

  it('CF-TX-12 AC-441-4 "……!!!" 반복 60자(서로 다른 문자 2종) → 버림, pass', async () => {
    const noise = '……!!!'.repeat(10);
    const corpus = createMemoryTextCorpus([otherEpisode(noise)]);
    const result = await check(corpus, targetText(noise));
    expect(result.matches).toEqual([]);
    expect(result.candidateSources).toBe(1);
  });

  it('CF-TX-13 FR-441-5 서로 다른 문자 정확히 5종 50자 → block, 4종 → 버림', async () => {
    const five = '검은옷사내'.repeat(10);
    const fiveCorpus = createMemoryTextCorpus([otherEpisode(five)]);
    const { matches } = await check(fiveCorpus, targetText(five));
    expect(matches).toMatchObject([{ verdict: 'block', matchLength: 50, otherSources: 0 }]);

    const four = '검은옷칼'.repeat(13);
    const fourCorpus = createMemoryTextCorpus([otherEpisode(four)]);
    expect((await check(fourCorpus, targetText(four))).matches).toEqual([]);
  });

  it('CF-TX-14 FR-441-6 출처 A 55자·B 52자가 같은 대상 구간 → finding 1건, otherSources 1', async () => {
    const corpus = createMemoryTextCorpus([
      { ...otherEpisode(common(55)), sourceVersionId: 'src-a', projectId: 'project-a' },
      { ...otherEpisode(common(52, 3)), sourceVersionId: 'src-b', projectId: 'project-b' },
    ]);
    const { matches } = await check(corpus, targetText(common(55)));
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({
      verdict: 'block',
      matchLength: 55,
      otherSources: 1,
      source: { sourceVersionId: 'src-a' },
    });
  });

  it('CF-TX-15 FR-441-4 해시 충돌 강제(문자가 다른데 해시 일치) → 구간 버림', async () => {
    const target = targetText(common(60));
    const other = sourceText(common(60, 80));
    // 대상이 묻는 해시마다 다른 문장 출처의 같은 오프셋이 맞았다고 돌려준다(대각선 0의 연속 run).
    const colliding: TextCorpus = {
      findHits: ({ hashes }) =>
        Promise.resolve(
          hashes.map((hash, i) => ({
            sourceVersionId: 'collide',
            projectId: OTHER,
            sourceType: 'episode' as const,
            normalizedOffset: i,
            hash,
          })),
        ),
      loadSources: () =>
        Promise.resolve([
          {
            sourceVersionId: 'collide',
            projectId: OTHER,
            sourceType: 'episode',
            text: other,
            projectTitle: '다른 작품',
            versionNo: 1,
            docType: null,
            episodeNumber: 1,
          },
        ]),
    };
    const result = await check(colliding, target);
    expect(result.matches).toEqual([]);
    expect(result.candidateSources).toBe(1);
  });

  it.each([
    [29, null],
    [30, 'warn'],
    [60, 'warn'],
    [79, 'warn'],
    [80, 'block'],
  ] as const)('CF-TX-16 AC-441-5 W=30, B=80 %i자 → %s', async (length, verdict) => {
    const { matches } = await matchOf(length, { warn: 30, block: 80 });
    expect(matches[0]?.verdict ?? null).toBe(verdict);
  });

  it.each([
    [20, 'warn'],
    [21, 'block'],
  ] as const)('CF-TX-17 W=20, B=21(최소 간격) %i자 → %s', async (length, verdict) => {
    const { matches } = await matchOf(length, { warn: 20, block: 21 });
    expect(matches[0]?.verdict).toBe(verdict);
  });
});

describe('코퍼스 규칙(06 FR-440 표)', () => {
  it.each([
    ['document', OTHER, 'document', true],
    ['document', OTHER, 'episode', true],
    ['document', PROJECT, 'document', false],
    ['document', PROJECT, 'episode', false],
    ['episode', OTHER, 'document', true],
    ['episode', OTHER, 'episode', true],
    ['episode', PROJECT, 'episode', true],
    ['episode', PROJECT, 'document', false],
  ] as const)('FR-440 %s 검사 ↔ %s %s → 비교 %s', (targetType, projectId, sourceType, expected) => {
    expect(isComparableSource({ projectId: PROJECT, targetType }, { projectId, sourceType })).toBe(
      expected,
    );
  });

  it('FR-440 문서 검사 ↔ 같은 프로젝트 확정 회차 60자 → finding 0', async () => {
    const corpus = createMemoryTextCorpus([{ ...otherEpisode(common(60)), projectId: PROJECT }]);
    const { matches } = await check(corpus, targetText(common(60)), { targetType: 'document' });
    expect(matches).toEqual([]);
  });

  it('FR-440 대상 자신(excludeSourceVersionIds) → 비교 제외, 조회에 제외 목록 전달', async () => {
    const corpus = createMemoryTextCorpus([
      { ...otherEpisode(common(60)), projectId: PROJECT, sourceVersionId: 'target-version' },
    ]);
    const { matches } = await check(corpus, targetText(common(60)));
    expect(matches).toEqual([]);
    expect(corpus.calls[0]?.excludeSourceVersionIds).toEqual(['target-version']);
  });

  it('FR-441 대상 정규화 길이 20자 미만 → 색인 조회 없이 pass', async () => {
    const corpus = createMemoryTextCorpus([otherEpisode(common(60))]);
    const result = await check(corpus, common(19));
    expect(result).toEqual({ matches: [], candidateSources: 0 });
    expect(corpus.calls).toEqual([]);
  });

  it('FR-441 일치가 떨어진 두 곳 → 구간마다 finding, 대상 위치 순', async () => {
    const corpus = createMemoryTextCorpus([
      otherEpisode(`${common(50)}중간에다른말${common(25, 100)}`),
    ]);
    const target = targetText(`${common(25, 100)}그리고${common(50)}`);
    const { matches } = await check(corpus, target);
    expect(matches.map((m) => [m.verdict, m.matchLength])).toEqual([
      ['warn', 25],
      ['block', 50],
    ]);
  });
});

describe('구성 함수', () => {
  it('FR-441-5 isMeaningfulMatch: 문장부호·숫자는 종류에 세지 않음', () => {
    expect(isMeaningfulMatch(Array.from('1234567890!?.,가나다라'))).toBe(false);
    expect(isMeaningfulMatch(Array.from('가나다라마'))).toBe(true);
    expect(isMeaningfulMatch(Array.from('ㅋㅋㅋㅋㅋㅋ'))).toBe(false);
  });

  it('FR-441-4 findRawMatches: 문자가 같으면 run 밖으로 앞뒤 확장', () => {
    const target = POOL.slice(0, 40);
    // 가운데 shingle 하나만 맞았다고 해도 문자 비교로 40자 전체로 넓힌다.
    const matches = findRawMatches(
      target,
      [{ sourceVersionId: 's', sourceOffset: 15, targetOffset: 10 }],
      new Map([['s', [...Array.from('앞앞앞앞앞'), ...target, '뒤']]]),
    );
    expect(matches).toEqual([
      { sourceVersionId: 's', targetStart: 0, targetEnd: 40, sourceStart: 5, sourceEnd: 45 },
    ]);
  });

  it('FR-441-4 findRawMatches: 출처 원문이 없거나 범위를 벗어난 hit → 버림', () => {
    const target = POOL.slice(0, 30);
    expect(
      findRawMatches(
        target,
        [{ sourceVersionId: 'x', sourceOffset: 0, targetOffset: 0 }],
        new Map(),
      ),
    ).toEqual([]);
    expect(
      findRawMatches(
        target,
        [{ sourceVersionId: 's', sourceOffset: 5, targetOffset: 0 }],
        new Map([['s', POOL.slice(0, 10)]]),
      ),
    ).toEqual([]);
  });

  it('FR-441-6 pickRepresentatives: 같은 출처끼리 겹침은 otherSources에 세지 않음', () => {
    const picked = pickRepresentatives([
      { sourceVersionId: 'a', targetStart: 0, targetEnd: 60, sourceStart: 0, sourceEnd: 60 },
      { sourceVersionId: 'a', targetStart: 5, targetEnd: 50, sourceStart: 0, sourceEnd: 45 },
      { sourceVersionId: 'b', targetStart: 10, targetEnd: 40, sourceStart: 0, sourceEnd: 30 },
      { sourceVersionId: 'c', targetStart: 100, targetEnd: 130, sourceStart: 0, sourceEnd: 30 },
    ]);
    expect(picked.map((p) => [p.sourceVersionId, p.length, p.otherSources])).toEqual([
      ['a', 60, 1],
      ['c', 30, 0],
    ]);
  });

  it('R-TX-1~4 judgeTextMatch 기준값 경계', () => {
    expect(judgeTextMatch(19, false, DEFAULT)).toBeNull();
    expect(judgeTextMatch(20, false, DEFAULT)).toEqual({ verdict: 'warn', rule: 'R-TX-3' });
    expect(judgeTextMatch(49, true, DEFAULT)).toEqual({ verdict: 'warn', rule: 'R-TX-3' });
    expect(judgeTextMatch(50, false, DEFAULT)).toEqual({ verdict: 'block', rule: 'R-TX-1' });
    expect(judgeTextMatch(50, true, DEFAULT)).toEqual({ verdict: 'warn', rule: 'R-TX-2' });
  });
});
