import 'server-only';

// 설정·플롯 유사도 판정 규칙표(06 FR-430 R-PL-1~4, D-91, 10 5.2.4·5.2.6). LLM 일치 요소를 받아 코드로 판정하는 순수 함수다.
// 판정은 기존 작품 1개 단위로 비관용 요소 수·범주만 본다. 작품을 특정할 수 없는 요소와 자체 생성물 일치는 note다.
import type { CopyrightVerdict } from '@/db/schema/enums';
import type { FindingComparison } from '@/db/schema/json-types';

import { locateQuote } from '../input-filter/result';
import { normalizeProperNoun } from '../proper-noun/candidates';
import type { FindingDraft } from '../types';
import { VERDICT_RANK } from '../verdict';

export const PLOT_CATEGORIES = [
  'world_rule',
  'cast_setup',
  'plot_sequence',
  'unique_device',
] as const;
export type PlotCategory = (typeof PLOT_CATEGORIES)[number];
export type PlotRule = 'R-PL-1' | 'R-PL-2' | 'R-PL-3' | 'R-PL-4';

// 06 FR-430 근거 제시 형식의 범주 라벨
export const PLOT_CATEGORY_LABELS: Readonly<Record<PlotCategory, string>> = {
  world_rule: '세계 규칙',
  cast_setup: '인물 구성',
  plot_sequence: '사건 순서',
  unique_device: '고유 장치',
};

// R-PL-1을 만드는 범주
const DECISIVE: ReadonlySet<PlotCategory> = new Set(['plot_sequence', 'unique_device']);

export interface PlotSourceWork {
  title: string;
  creator: string | null;
  platform: string | null;
  year: number | null;
}

// 자체 생성물 후보(S1~S5) 출처. 06 FR-430 sourceRef(projectId·versionId·청크 오프셋) + 표시용 라벨
export interface SelfCorpusRef {
  projectId: string;
  versionId: string;
  chunkStart: number;
  chunkEnd: number;
  // 예 `다른 작품 「검은 탑」 ② v3`
  label: string;
}

// P-CR-PL 일치 요소 1건. selfCandidateId는 호출자가 SelfCorpusRef로 바꿔 넘긴다(10 5.2.4 서버 규칙).
export interface PlotMatch {
  category: PlotCategory;
  isConventional: boolean;
  targetQuote: string;
  sourceType: 'llm_knowledge' | 'self_corpus';
  sourceWork: PlotSourceWork | null;
  sourceRef: SelfCorpusRef | null;
  sourceElement: string;
  reason: string;
}

// 항목 결과 works[] 원소(06 FR-430 출력 형식). 제목줄 표시용으로 작가·플랫폼·연도를 더한다.
export interface PlotWork {
  workKey: string;
  title: string;
  creator: string | null;
  platform: string | null;
  year: number | null;
  matchedNonConventional: number;
  categories: PlotCategory[];
  verdict: CopyrightVerdict;
  rule: PlotRule;
}

export interface PlotSimilarityOutcome {
  verdict: CopyrightVerdict;
  findings: FindingDraft[];
  works: PlotWork[];
  // 작품 단위로 묶지 못해 note로만 남긴 요소 수(작품 미상·자체 생성물)
  notes: { unknownWork: number; selfCorpus: number };
}

export interface WorkJudgement {
  verdict: CopyrightVerdict;
  rule: PlotRule;
}

// 작품 1개 판정(06 FR-430 표). 비관용 요소의 범주 목록만 받는다.
export function judgeWork(nonConventional: readonly PlotCategory[]): WorkJudgement {
  const n = nonConventional.length;
  if (n >= 3) {
    return nonConventional.some((c) => DECISIVE.has(c))
      ? { verdict: 'block', rule: 'R-PL-1' }
      : { verdict: 'warn', rule: 'R-PL-2' };
  }
  if (n === 2) return { verdict: 'warn', rule: 'R-PL-3' };
  return { verdict: 'pass', rule: 'R-PL-4' };
}

// 06 FR-430 workKey = sourceWork.title의 normalizedName(10 5.2.4)
export const workKeyOf = (work: PlotSourceWork): string => normalizeProperNoun(work.title);

const mergeKey = (m: PlotMatch): string =>
  [
    m.sourceType,
    m.sourceType === 'self_corpus'
      ? (m.sourceRef?.versionId ?? '')
      : m.sourceWork === null
        ? ''
        : workKeyOf(m.sourceWork),
    m.category,
    m.targetQuote.normalize('NFC').trim(),
  ].join('\u0000');

// 분할 묶음 결과를 묶음 순서대로 합치고 같은 workKey + category + targetQuote는 1건으로 합친다(10 5.2.6).
// 자체 생성물은 작품명이 없으므로 출처 버전으로 묶는다.
export function mergePlotMatches(chunks: readonly (readonly PlotMatch[])[]): PlotMatch[] {
  const seen = new Set<string>();
  const out: PlotMatch[] = [];
  for (const matches of chunks) {
    for (const m of matches) {
      const key = mergeKey(m);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(m);
    }
  }
  return out;
}

const EVIDENCE_MAX = 1_000;
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

const workLine = (work: PlotSourceWork): string => {
  const by = [work.creator, work.platform].filter((v): v is string => v !== null).join('/');
  const meta = [by, work.year === null ? '' : String(work.year)].filter((v) => v !== '');
  return meta.length === 0 ? `‘${work.title}’` : `‘${work.title}’(${meta.join(', ')})`;
};

const VERDICT_LABELS: Readonly<Record<CopyrightVerdict, string>> = {
  pass: '통과',
  warn: '경고',
  block: '차단',
};

export interface BuildPlotOutcomeOptions {
  // 대상 원문(06 FR-403 위치 찾기)
  text: string;
  // 문서면 일치 시작점이 속한 H2 제목(06 FR-403 section). 회차는 null
  sectionAt?: (chars: readonly string[], offset: number) => string | null;
}

function locate(
  text: string,
  chars: readonly string[],
  quote: string,
  options: BuildPlotOutcomeOptions,
) {
  const span = locateQuote(text, quote);
  return {
    span,
    excerpt: span === null ? null : chars.slice(span.start, span.end).join(''),
    section:
      span === null || options.sectionAt === undefined
        ? null
        : options.sectionAt(chars, span.start),
  };
}

function comparisonOf(m: PlotMatch): FindingComparison | null {
  if (m.sourceType === 'self_corpus') {
    if (m.sourceRef === null) return null;
    return {
      sourceType: 'self_corpus',
      title: m.sourceRef.label,
      snippet: clip(m.sourceElement, 300),
      sourceRef: {
        projectId: m.sourceRef.projectId,
        versionId: m.sourceRef.versionId,
        span: { start: m.sourceRef.chunkStart, end: m.sourceRef.chunkEnd },
      },
    };
  }
  if (m.sourceWork === null) return null;
  const { title, creator, platform, year } = m.sourceWork;
  return {
    sourceType: 'llm_knowledge',
    title,
    ...(creator === null ? {} : { creator }),
    ...(platform === null ? {} : { medium: platform }),
    ...(year === null ? {} : { year }),
    snippet: clip(m.sourceElement, 300),
  };
}

function detailsOf(m: PlotMatch, workKey: string | null, rule: PlotRule): Record<string, unknown> {
  return {
    category: m.category,
    isConventional: m.isConventional,
    sourceType: m.sourceType,
    sourceWork: m.sourceWork,
    sourceRef:
      m.sourceRef === null
        ? null
        : {
            projectId: m.sourceRef.projectId,
            versionId: m.sourceRef.versionId,
            chunkStart: m.sourceRef.chunkStart,
            chunkEnd: m.sourceRef.chunkEnd,
          },
    sourceElement: m.sourceElement,
    reason: m.reason,
    workKey,
    rule,
  };
}

// 일치 요소 → 항목 결과(06 FR-430 "항목 판정"·"출력 형식"). 요소마다 finding 1건이고, 작품으로 묶인 요소에는
// 관용 요소까지 그 작품 판정을 기록한다. 작품 미상·자체 생성물 요소는 note(pass)다.
export function buildPlotSimilarityOutcome(
  matches: readonly PlotMatch[],
  options: BuildPlotOutcomeOptions,
): PlotSimilarityOutcome {
  const chars = Array.from(options.text);

  // 1. 작품 단위 집계(llm_knowledge ∧ sourceWork ≠ null)
  const groups = new Map<string, { work: PlotSourceWork; matches: PlotMatch[] }>();
  for (const m of matches) {
    if (m.sourceType !== 'llm_knowledge' || m.sourceWork === null) continue;
    const key = workKeyOf(m.sourceWork);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { work: m.sourceWork, matches: [m] });
    else group.matches.push(m);
  }
  const works: PlotWork[] = [];
  const judgements = new Map<string, WorkJudgement>();
  for (const [workKey, { work, matches: workMatches }] of groups) {
    const nonConventional = workMatches.filter((m) => !m.isConventional).map((m) => m.category);
    const judgement = judgeWork(nonConventional);
    judgements.set(workKey, judgement);
    works.push({
      workKey,
      title: work.title,
      creator: work.creator,
      platform: work.platform,
      year: work.year,
      matchedNonConventional: nonConventional.length,
      categories: PLOT_CATEGORIES.filter((c) => nonConventional.includes(c)),
      ...judgement,
    });
  }

  // 2. 요소별 finding
  const findings: FindingDraft[] = [];
  const notes = { unknownWork: 0, selfCorpus: 0 };
  for (const m of matches) {
    const where = locate(options.text, chars, m.targetQuote, options);
    const label = PLOT_CATEGORY_LABELS[m.category];
    let verdict: CopyrightVerdict = 'pass';
    let rule: PlotRule = 'R-PL-4';
    let workKey: string | null = null;
    let head: string;
    if (m.sourceType === 'self_corpus') {
      notes.selfCorpus += 1;
      head = `${m.sourceRef?.label ?? '자체 생성물'}과 설정 겹침(판정 제외, D-91)`;
    } else if (m.sourceWork === null) {
      notes.unknownWork += 1;
      head = '작품을 특정할 수 없는 유사(판정 제외)';
    } else {
      workKey = workKeyOf(m.sourceWork);
      const judgement = judgements.get(workKey) ?? judgeWork([]);
      const work = works.find((w) => w.workKey === workKey);
      rule = judgement.rule;
      verdict = judgement.verdict;
      const n = work?.matchedNonConventional ?? 0;
      head = `${workLine(m.sourceWork)}과 비관용 요소 ${String(n)}개 일치 — ${VERDICT_LABELS[judgement.verdict]}${m.isConventional ? ' (이 요소는 장르 관용)' : ''}`;
    }
    findings.push({
      verdict,
      span: where.span,
      section: where.section,
      excerpt: where.excerpt,
      evidence: clip(
        `${rule}: ${head} — [${label}] 기존: ${m.sourceElement} — 이유: ${m.reason}`,
        EVIDENCE_MAX,
      ),
      comparison: comparisonOf(m),
      details: detailsOf(m, workKey, rule),
    });
  }

  let verdict: CopyrightVerdict = 'pass';
  for (const w of works) if (VERDICT_RANK[w.verdict] > VERDICT_RANK[verdict]) verdict = w.verdict;
  return { verdict, findings, works, notes };
}

// 항목 한 줄 요약(≤200자)
export function plotSimilaritySummary(outcome: PlotSimilarityOutcome): string {
  const { works, notes, findings } = outcome;
  if (findings.length === 0) return '설정·플롯 일치 요소 없음';
  const block = works.filter((w) => w.verdict === 'block').length;
  const warn = works.filter((w) => w.verdict === 'warn').length;
  const rest = [
    notes.selfCorpus > 0 ? `자체 생성물 note ${String(notes.selfCorpus)}건` : '',
    notes.unknownWork > 0 ? `작품 미상 note ${String(notes.unknownWork)}건` : '',
  ].filter((v) => v !== '');
  const tail = rest.length === 0 ? '' : ` · ${rest.join(' · ')}`;
  return `기존 작품 ${String(works.length)}편과 비교 — 차단 ${String(block)}·경고 ${String(warn)}${tail}`;
}
