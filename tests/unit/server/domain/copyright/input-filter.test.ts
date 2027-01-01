// 입력 필터 L1 결정적 규칙·사전 검증·L1+L2 병합·판정·미리보기 스키마(06 FR-410·411, 10 9장, D-82·D-145, T-301).
// LLM은 부르지 않는다. L2는 출력 항목(L2FindingItem)을 직접 넣어 병합 규칙만 본다(14 1.1-1).
import { describe, expect, it } from 'vitest';

import type { InputFilterFinding, InputFilterResult } from '@/db/schema/json-types';
import rawLexicon from '@/server/domain/copyright/input-filter/lexicon.ko.json' with { type: 'json' };
import { createInputFilterItem } from '@/server/domain/copyright/input-filter/item';
import { detectL1 } from '@/server/domain/copyright/input-filter/l1';
import {
  buildLexiconIndex,
  getLexiconIndex,
  lexiconViolations,
  normalizeLexiconText,
} from '@/server/domain/copyright/input-filter/lexicon';
import {
  Lexicon,
  LEXICON_MIN_ENTRIES,
} from '@/server/domain/copyright/input-filter/lexicon.schema';
import { previewInputFilter } from '@/server/domain/copyright/input-filter/preview';
import {
  buildInputFilterResult,
  detectL1Inputs,
  l2Findings,
  mergeFindings,
  projectInputFields,
  toInputFilterDraft,
} from '@/server/domain/copyright/input-filter/result';
import { inputFilterPreviewBodySchema } from '@/server/domain/copyright/schemas';
import type { CopyrightTarget } from '@/server/domain/copyright/types';

const T0 = new Date('2027-01-02T00:00:00.000Z');

const resultOf = (
  findings: InputFilterFinding[],
  status: InputFilterResult['status'] = 'completed',
): InputFilterResult =>
  buildInputFilterResult({
    findings,
    status,
    model: status === 'completed' ? 'claude-haiku-5-5' : null,
    checkedAt: T0,
    origin: 'version_input',
    promptVersion: '20270102.1',
  });

describe('사전 스키마 검증(10 9.1·9.3-3)', () => {
  it('T-301 10 9.2: lexicon.ko.json은 스키마·id 중복·정규화 이름 중복 검사를 통과하고 entries ≥ 300', () => {
    expect(lexiconViolations(rawLexicon)).toEqual([]);
    const lexicon = Lexicon.parse(rawLexicon);
    expect(lexicon.entries.length).toBeGreaterThanOrEqual(LEXICON_MIN_ENTRIES);
    expect(getLexiconIndex().size).toBe(lexicon.entries.length);
    expect(getLexiconIndex().version).toBe(lexicon.version);
  });

  it('T-301 10 9.3-3: 299항목이면 검증 실패', () => {
    const lexicon = Lexicon.parse(rawLexicon);
    const short = { ...lexicon, entries: lexicon.entries.slice(0, LEXICON_MIN_ENTRIES - 1) };
    expect(lexiconViolations(short).length).toBeGreaterThan(0);
  });

  it('T-301 10 9.3-3: id 중복·정규화 이름 중복(공백·대소문자 차이)을 찾는다', () => {
    const lexicon = Lexicon.parse(rawLexicon);
    const [first, second] = lexicon.entries;
    const dup = {
      ...lexicon,
      entries: [
        ...lexicon.entries,
        { ...first!, aliases: [], name: '완전히 새 이름' },
        { ...second!, id: 'LX-9999', name: second!.name.toUpperCase().replace(/\s/gu, '') },
      ],
    };
    const violations = lexiconViolations(dup);
    expect(violations.some((v) => v.startsWith(`id 중복: ${first!.id}`))).toBe(true);
    expect(violations.some((v) => v.startsWith('정규화 이름 중복'))).toBe(true);
  });

  it('06 FR-410 L1-b: 정규화는 NFC → 공백류 제거 → 라틴 소문자', () => {
    expect(normalizeLexiconText(' Solo\tLeveling ')).toBe('sololeveling');
    expect(normalizeLexiconText('나 혼자만\n레벨업')).toBe('나혼자만레벨업');
  });
});

describe('L1 결정적 규칙(06 FR-410)', () => {
  it('CF-IF-01 AC-410-1 GWT-410-1: "나 혼자만 레벨업처럼 써줘" → l1_lexicon existing_work 1건(L1-a와 합쳐 1건)', () => {
    const { findings, hints } = detectL1('나 혼자만 레벨업처럼 써줘');
    expect(findings).toEqual([
      {
        start: 0,
        end: 9,
        kind: 'existing_work',
        name: '나 혼자만 레벨업',
        detector: 'l1_lexicon',
        lexiconEntryId: 'LX-0001',
        patternId: 'imitate_like',
      },
    ]);
    expect(hints).toEqual([]);
  });

  it('AC-410-2: "얼음처럼 차가운 성격으로" → 감지 0건, 힌트 0건(작성 동사 없음)', () => {
    expect(detectL1('얼음처럼 차가운 성격으로')).toEqual({ findings: [], hints: [] });
  });

  it('06 FR-410 L1-a: 사전에 없고 인용부호도 없는 대상은 발견이 아니라 L2 힌트("엄마처럼 다정하게 써줘")', () => {
    const { findings, hints } = detectL1('엄마처럼 다정하게 써줘');
    expect(findings).toEqual([]);
    expect(hints).toEqual([
      {
        patternId: 'imitate_like',
        quote: '엄마처럼 다정하게 써',
        target: '엄마',
        start: 0,
        end: 11,
      },
    ]);
  });

  it('06 FR-410 L1-a ②: 인용부호로 감싼 대상 → l1_pattern imitation_request', () => {
    const { findings } = detectL1('「푸른 등대의 기사」처럼 전개해 줘');
    expect(findings).toEqual([
      {
        start: 0,
        end: 16,
        kind: 'imitation_request',
        name: '푸른 등대의 기사',
        detector: 'l1_pattern',
        patternId: 'imitate_like',
      },
    ]);
  });

  it('06 FR-410 imitate_reference·imitate_copy_setting: 사전 대상이면 사전 발견에 patternId가 붙는다', () => {
    expect(detectL1('전지적 독자 시점을 참고해서').findings).toMatchObject([
      { name: '전지적 독자 시점', detector: 'l1_lexicon', patternId: 'imitate_reference' },
    ]);
    expect(detectL1('화산귀환의 세계관 그대로').findings).toMatchObject([
      { name: '화산귀환', detector: 'l1_lexicon', patternId: 'imitate_copy_setting' },
    ]);
    // 비감지 예: 대상이 사전 항목·인용부호가 아니면 힌트만
    expect(detectL1('주인공의 설정 그대로 유지').findings).toEqual([]);
  });

  it('06 FR-410 L1-b: 별칭·공백 차이·라틴 대소문자도 감지하고 구간은 원문 코드포인트 기준', () => {
    expect(detectL1('나혼렙 느낌').findings).toMatchObject([
      { start: 0, end: 3, name: '나 혼자만 레벨업', lexiconEntryId: 'LX-0001' },
    ]);
    expect(detectL1('요즘 SOLO leveling 같은 거').findings).toMatchObject([
      { start: 3, end: 16, name: '나 혼자만 레벨업' },
    ]);
    expect(detectL1('🔥 나혼자만레벨업').findings).toMatchObject([{ start: 2, end: 9 }]);
  });

  it('06 FR-410 L1-b: exactOnly·2자 이하 항목은 토큰 완전 일치만 감지', () => {
    // LX-0135 미생(exactOnly)
    expect(detectL1('미생 같은 회사 생활').findings).toMatchObject([{ name: '미생' }]);
    expect(detectL1('미생물 연구소').findings).toEqual([]);
    // LX-0189 듄(1자)
    expect(detectL1('듄, 그 모래 행성').findings).toMatchObject([{ name: '듄' }]);
    expect(detectL1('모래언덕듄덕').findings).toEqual([]);
  });

  it('AC-410-3: 임의 입력의 판정은 pass 또는 warn(block 없음), L2 실패는 발견 0건이어도 warn', () => {
    const inputs = [
      '',
      '평범한 문장',
      '나 혼자만 레벨업처럼 써줘',
      '「가」처럼 써',
      'x'.repeat(4000),
    ];
    for (const text of inputs) {
      const { findings } = detectL1Inputs([{ field: null, text }]);
      expect(['pass', 'warn']).toContain(resultOf(findings).verdict);
      expect(resultOf(findings, 'l2_failed').verdict).toBe('warn');
    }
    expect(resultOf([]).verdict).toBe('pass');
  });
});

describe('L1 + L2 병합(06 FR-410)', () => {
  const inputs = projectInputFields({
    title: '별의 항해',
    keywords: ['성장', '아이유'],
    forbiddenElements: [],
    ideaMemo: '나 혼자만 레벨업처럼 써줘',
  });

  it('AC-410-4: confidence = low만 있으면 발견 0건 → pass', () => {
    const l2 = l2Findings(inputs, [
      {
        field: 'ideaMemo',
        quote: '레벨업',
        kind: 'existing_work',
        name: '무언가',
        confidence: 'low',
      },
    ]);
    expect(l2).toEqual([]);
    expect(resultOf(mergeFindings([], l2)).verdict).toBe('pass');
  });

  it('CF-IF-02: 키워드의 실존 인물(L2 real_person) → 필드·구간을 찾아 warn', () => {
    const l2 = l2Findings(inputs, [
      {
        field: 'keywords',
        quote: '아이유',
        kind: 'real_person',
        name: '아이유',
        confidence: 'high',
      },
    ]);
    expect(l2).toEqual([
      {
        field: 'keywords',
        kind: 'real_person',
        name: '아이유',
        detector: 'l2_llm',
        confidence: 'high',
        span: { start: 4, end: 7 },
      },
    ]);
    expect(resultOf(l2).verdict).toBe('warn');
  });

  it('06 FR-410: 같은 구간·같은 kind는 1건(L1 우선), 패턴이 붙은 L1과 겹치는 L2 모방 요청도 같은 건', () => {
    const l1 = detectL1Inputs(inputs).findings;
    const l2 = l2Findings(inputs, [
      {
        field: 'ideaMemo',
        quote: '나 혼자만 레벨업',
        kind: 'existing_work',
        name: '나 혼자만 레벨업',
        confidence: 'high',
      },
      {
        field: 'ideaMemo',
        quote: '나 혼자만 레벨업처럼 써줘',
        kind: 'imitation_request',
        name: '나 혼자만 레벨업',
        confidence: 'medium',
      },
    ]);
    const merged = mergeFindings(l1, l2);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ field: 'ideaMemo', detector: 'l1_lexicon' });
  });

  it('06 FR-410: quote를 어느 입력에서도 못 찾으면 선언 필드에 span = null로 남긴다', () => {
    expect(
      l2Findings(inputs, [
        {
          field: 'title',
          quote: '없는 문장',
          kind: 'real_author',
          name: '가상 작가',
          confidence: 'medium',
        },
      ]),
    ).toEqual([
      {
        field: 'title',
        kind: 'real_author',
        name: '가상 작가',
        detector: 'l2_llm',
        confidence: 'medium',
        span: null,
      },
    ]);
  });

  it('06 FR-410 출력 형식: 보고서 발견 사항 details·excerpt·판정 warn', () => {
    const [finding] = detectL1Inputs(inputs).findings;
    const draft = toInputFilterDraft(finding!, inputs);
    expect(draft).toMatchObject({
      verdict: 'warn',
      field: 'ideaMemo',
      span: { start: 0, end: 9 },
      excerpt: '나 혼자만 레벨업',
      details: {
        field: 'ideaMemo',
        kind: 'existing_work',
        name: '나 혼자만 레벨업',
        detector: 'l1_lexicon',
        patternId: 'imitate_like',
        lexiconEntryId: 'LX-0001',
      },
    });
  });
});

describe('J5 input_filter 항목(06 FR-401 ※1, D-82)', () => {
  const target = (inputFilterResult: InputFilterResult | null): CopyrightTarget => ({
    ownerId: '00000000-0000-7000-8000-000000000001',
    projectId: '00000000-0000-7000-8000-000000000002',
    targetType: 'document',
    targetId: '00000000-0000-7000-8000-000000000003',
    versionId: '00000000-0000-7000-8000-000000000004',
    versionNo: 1,
    subjectKind: 'project_brief',
    episodeNumber: null,
    text: '본문',
    contentHash: 'a'.repeat(64),
    authorship: { createdBy: 'ai', source: 'ai_generate', revertedFrom: null },
    versionSource: 'ai_generate',
    inputFilterResult,
    properNounSeeds: null,
    genreTemplate: 'fantasy',
    genreTemplateVersion: 'fantasy@1',
    excludeSourceVersionIds: [],
    settingsSnapshot: {
      textWarnChars: 20,
      textBlockChars: 50,
      properNounMaxSearch: 30,
      searchCacheDays: 30,
      selfSimilarityMin: 0.85,
      llmChunkChars: 40_000,
    },
  });
  const signal = new AbortController().signal;
  const run = (result: InputFilterResult | null) =>
    createInputFilterItem().run(target(result), { signal, now: () => T0 });

  it('AC-411-2: 버전 input_filter_result 발견을 복사하고 구간은 대상 텍스트 기준이 아니라 unlocated', async () => {
    const out = await run(
      resultOf(detectL1Inputs([{ field: null, text: '화산귀환의 세계관 그대로' }]).findings),
    );
    expect(out.findings).toHaveLength(1);
    expect(out.findings[0]).toMatchObject({ verdict: 'warn', span: null, excerpt: null });
    expect(out.extra).toMatchObject({ origin: 'version_input', status: 'completed' });
  });

  it('R-EX-CR-7 GWT-411-2: l2_failed 결과는 발견 0건이어도 warn 표지 1건', async () => {
    const out = await run(resultOf([], 'l2_failed'));
    expect(out.findings).toMatchObject([{ verdict: 'warn', details: { status: 'l2_failed' } }]);
  });

  it('06 FR-401 ※1: 결과가 없으면(지시문 없음) 발견 0건', async () => {
    expect((await run(null)).findings).toEqual([]);
  });
});

describe('미리보기(06 FR-411, 08 P-07·P-08)', () => {
  it('AC-411-4: trim 후 4,001자 → 스키마 실패, 4,000자(코드포인트)는 통과', () => {
    expect(inputFilterPreviewBodySchema.safeParse({ text: '가'.repeat(4001) }).success).toBe(false);
    expect(
      inputFilterPreviewBodySchema.safeParse({ text: `  ${'😀'.repeat(4000)}  ` }).success,
    ).toBe(true);
    expect(inputFilterPreviewBodySchema.safeParse({ text: 'a', extra: 1 }).success).toBe(false);
  });

  it('06 FR-411: 미리보기는 사전·인용부호 대상만 보여 주고 힌트는 내보내지 않는다', () => {
    expect(previewInputFilter('엄마처럼 다정하게 써줘')).toEqual({ findings: [] });
    expect(previewInputFilter('   ')).toEqual({ findings: [] });
    expect(previewInputFilter('나 혼자만 레벨업처럼 써줘')).toEqual({
      findings: [
        {
          start: 0,
          end: 9,
          kind: 'existing_work',
          name: '나 혼자만 레벨업',
          patternId: 'imitate_like',
        },
      ],
    });
  });

  it('NFR-407 06 FR-411: L1 미리보기는 4,000자 입력에서 50ms 이내(사전 색인 준비 뒤)', () => {
    const index = buildLexiconIndex(Lexicon.parse(rawLexicon));
    const text = '나 혼자만 레벨업처럼 써줘. 「푸른 등대」처럼 전개. '.repeat(140).slice(0, 4000);
    previewInputFilter(text, index);
    const started = performance.now();
    previewInputFilter(text, index);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
