import 'server-only';

// 인용(06 FR-450 R-QT-1~6)·상표/실존 인물(06 FR-451 R-TP-1~8) 판정 규칙표(D-90, 10 5.2.5·5.2.6).
// P-CR-QT 공동 심사 결과를 받아 코드로 판정하는 순수 함수다. 보호 기간(L-4)·인물 범위(L-5)·상표 범위(L-6)는
// 법률 검토 전 기본값이라 규칙 상수로 둔다(15 7.1).
import type { CopyrightVerdict } from '@/db/schema/enums';
import type { FindingComparison } from '@/db/schema/json-types';

import { locateQuote } from '../input-filter/result';
import { normalizeForSimilarity } from '../normalize';
import type { FindingDraft } from '../types';
import { VERDICT_RANK } from '../verdict';

// L-4: 저작자 사망 연도 + 70 < 검사 연도면 보호 기간 만료 후보(R-QT-2)
export const QUOTE_PROTECTION_YEARS = 70;
// L-4: 가사·시는 정규화 10자 이상이면 행 수와 무관하게 차단(R-QT-3)
export const VERSE_BLOCK_CHARS = 10;
// L-5: 사망 연도 + 100 ≤ 검사 연도면 역사 인물(R-TP-1·2)
export const HISTORICAL_PERSON_YEARS = 100;

export type QuotationKind = 'lyrics' | 'poem' | 'dialogue' | 'prose';
export type EntityType = 'real_person' | 'trademark';
export type EntityUsage =
  'character' | 'mention' | 'negative' | 'in_world_name' | 'product_defect' | 'background';
export type LivingStatus = 'living' | 'deceased' | 'unknown';

// 어떤 규칙에도 맞지 않는 인용(가사·시 L < 10 ∧ 0행, 대사·산문 L < W ∧ 작품 미상)은 note다(D-742).
export type QuotationRule = 'R-QT-1' | 'R-QT-2' | 'R-QT-3' | 'R-QT-4' | 'R-QT-5' | 'R-QT-6' | null;
export type EntityRule =
  'R-TP-1' | 'R-TP-2' | 'R-TP-3' | 'R-TP-4' | 'R-TP-5' | 'R-TP-6' | 'R-TP-7' | 'R-TP-8';

// P-CR-QT quotations[] 1건(10 5.2.5)
export interface Quotation {
  kind: QuotationKind;
  quote: string;
  sourceWork: string | null;
  creator: string | null;
  verbatim: boolean;
  lineCount: number;
  creatorDeathYear: number | null;
  reason: string;
}

// P-CR-QT entities[] 1건(10 5.2.5)
export interface Entity {
  entityType: EntityType;
  name: string;
  quote: string;
  usage: EntityUsage;
  livingStatus: LivingStatus | null;
  deathYear: number | null;
  reason: string;
}

export interface QuotationJudgement {
  verdict: CopyrightVerdict;
  rule: QuotationRule;
  note: 'public_domain_candidate' | null;
}

export interface EntityJudgement {
  verdict: CopyrightVerdict;
  rule: EntityRule;
}

// 텍스트 유사도 기준값 W·B(06 FR-442 textWarnChars·textBlockChars)
export interface QuoteThresholds {
  warnChars: number;
  blockChars: number;
}

// 06 FR-450 L = quote의 FR-440 정규화 길이(마크다운 제거 없음, 대상 텍스트에서 복사한 문장이다)
export const normalizedQuoteLength = (quote: string): number =>
  normalizeForSimilarity(quote, { markdown: false }).chars.length;

// 06 FR-450 판정 규칙표. 위에서부터 처음 맞는 규칙.
export function judgeQuotation(
  q: Pick<Quotation, 'kind' | 'verbatim' | 'lineCount' | 'creatorDeathYear' | 'sourceWork'>,
  normalizedLength: number,
  checkYear: number,
  { warnChars, blockChars }: QuoteThresholds,
): QuotationJudgement {
  const pass = (rule: QuotationRule, note: QuotationJudgement['note'] = null) => ({
    verdict: 'pass' as const,
    rule,
    note,
  });
  if (!q.verbatim) return pass('R-QT-1');
  if (q.creatorDeathYear !== null && q.creatorDeathYear + QUOTE_PROTECTION_YEARS < checkYear) {
    return pass('R-QT-2', 'public_domain_candidate');
  }
  if (q.kind === 'lyrics' || q.kind === 'poem') {
    if (q.lineCount >= 1 || normalizedLength >= VERSE_BLOCK_CHARS) {
      return { verdict: 'block', rule: 'R-QT-3', note: null };
    }
    return pass(null);
  }
  if (normalizedLength >= blockChars) return { verdict: 'block', rule: 'R-QT-4', note: null };
  if (normalizedLength >= warnChars) return { verdict: 'warn', rule: 'R-QT-5', note: null };
  if (q.sourceWork !== null) return pass('R-QT-6');
  return pass(null);
}

// 06 FR-451 역사 인물 = deathYear ≠ null ∧ deathYear + 100 ≤ 검사 연도. 그 밖은 근현대 인물이다.
export const isHistoricalPerson = (deathYear: number | null, checkYear: number): boolean =>
  deathYear !== null && deathYear + HISTORICAL_PERSON_YEARS <= checkYear;

// 06 FR-451 판정 규칙표. 근현대 인물의 product_defect는 negative(R-TP-3), in_world_name은 character(R-TP-4)로 본다(D-742).
export function judgeEntity(
  e: Pick<Entity, 'entityType' | 'usage' | 'deathYear'>,
  checkYear: number,
): EntityJudgement {
  if (e.entityType === 'trademark') {
    if (e.usage === 'product_defect' || e.usage === 'negative') {
      return { verdict: 'block', rule: 'R-TP-6' };
    }
    if (e.usage === 'in_world_name') return { verdict: 'warn', rule: 'R-TP-7' };
    return { verdict: 'pass', rule: 'R-TP-8' };
  }
  if (isHistoricalPerson(e.deathYear, checkYear)) {
    return e.usage === 'negative'
      ? { verdict: 'warn', rule: 'R-TP-1' }
      : { verdict: 'pass', rule: 'R-TP-2' };
  }
  if (e.usage === 'negative' || e.usage === 'product_defect') {
    return { verdict: 'block', rule: 'R-TP-3' };
  }
  if (e.usage === 'character' || e.usage === 'in_world_name') {
    return { verdict: 'warn', rule: 'R-TP-4' };
  }
  return { verdict: 'pass', rule: 'R-TP-5' };
}

const quoteKey = (text: string, quote: string): string => {
  const span = locateQuote(text, quote);
  return span === null
    ? `q:${quote.normalize('NFC').trim()}`
    : `s:${String(span.start)}-${String(span.end)}`;
};

// 분할 묶음 결과를 묶음 순서대로 합치고 같은 quote 위치는 1건으로 합친다(10 5.2.6).
// 상표·인물은 한 문장에 둘 이상 나올 수 있어 같은 위치라도 이름이 다르면 따로 둔다(D-742).
export function mergeQuotations(
  text: string,
  chunks: readonly (readonly Quotation[])[],
): Quotation[] {
  const seen = new Set<string>();
  return chunks.flat().filter((q) => {
    const key = quoteKey(text, q.quote);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function mergeEntities(text: string, chunks: readonly (readonly Entity[])[]): Entity[] {
  const seen = new Set<string>();
  return chunks.flat().filter((e) => {
    const key = `${quoteKey(text, e.quote)}\u0000${e.entityType}\u0000${e.name.normalize('NFC').trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const EVIDENCE_MAX = 1_000;
const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

export interface BuildQuoteOutcomeOptions {
  // 대상 원문(06 FR-403 위치 찾기)
  text: string;
  // 검사 연도(서버 시각 KST 연도, 10 5.2.5)
  checkYear: number;
  // 문서면 일치 시작점이 속한 H2 제목(06 FR-403 section). 회차는 null
  sectionAt?: (chars: readonly string[], offset: number) => string | null;
}

function locate(chars: readonly string[], quote: string, options: BuildQuoteOutcomeOptions) {
  const span = locateQuote(options.text, quote);
  return {
    span,
    excerpt: span === null ? null : chars.slice(span.start, span.end).join(''),
    section:
      span === null || options.sectionAt === undefined
        ? null
        : options.sectionAt(chars, span.start),
  };
}

const maxVerdict = (verdicts: readonly CopyrightVerdict[]): CopyrightVerdict =>
  verdicts.reduce<CopyrightVerdict>(
    (acc, v) => (VERDICT_RANK[v] > VERDICT_RANK[acc] ? v : acc),
    'pass',
  );

export interface ItemOutcomeOf {
  verdict: CopyrightVerdict;
  findings: FindingDraft[];
}

const QUOTATION_KIND_LABELS: Readonly<Record<QuotationKind, string>> = {
  lyrics: '가사',
  poem: '시',
  dialogue: '대사',
  prose: '산문',
};

// 인용 → quotation 항목 결과(06 FR-450 "항목 판정"·"출력 형식"). 인용마다 finding 1건, pass는 note다.
export function buildQuotationOutcome(
  quotations: readonly Quotation[],
  thresholds: QuoteThresholds,
  options: BuildQuoteOutcomeOptions,
): ItemOutcomeOf {
  const chars = Array.from(options.text);
  const findings = quotations.map((q): FindingDraft => {
    const normalizedLength = normalizedQuoteLength(q.quote);
    const judgement = judgeQuotation(q, normalizedLength, options.checkYear, thresholds);
    const where = locate(chars, q.quote, options);
    const work = q.sourceWork === null ? '작품 미상' : `‘${q.sourceWork}’`;
    const comparison: FindingComparison | null =
      q.sourceWork === null
        ? null
        : {
            sourceType: 'llm_knowledge',
            title: q.sourceWork,
            ...(q.creator === null ? {} : { creator: q.creator }),
          };
    return {
      verdict: judgement.verdict,
      span: where.span,
      section: where.section,
      excerpt: where.excerpt,
      evidence: clip(
        `${judgement.rule ?? 'R-QT-없음'}: [${QUOTATION_KIND_LABELS[q.kind]}] ${work} 인용(정규화 ${String(normalizedLength)}자${q.verbatim ? '' : ', 의역·암시'}) — ${q.reason}`,
        EVIDENCE_MAX,
      ),
      comparison,
      details: {
        kind: q.kind,
        sourceWork: q.sourceWork,
        creator: q.creator,
        verbatim: q.verbatim,
        lineCount: q.lineCount,
        normalizedLength,
        creatorDeathYear: q.creatorDeathYear,
        rule: judgement.rule,
        ...(judgement.note === null ? {} : { note: judgement.note }),
        reason: q.reason,
      },
    };
  });
  return { verdict: maxVerdict(findings.map((f) => f.verdict)), findings };
}

const USAGE_LABELS: Readonly<Record<EntityUsage, string>> = {
  character: '등장인물',
  mention: '언급',
  negative: '부정적 맥락',
  in_world_name: '가상 이름 사용',
  product_defect: '결함·사고 연결',
  background: '배경 묘사',
};

// 상표·실존 인물 → trademark_person 항목 결과(06 FR-451 "항목 판정"·"출력 형식").
export function buildEntityOutcome(
  entities: readonly Entity[],
  options: BuildQuoteOutcomeOptions,
): ItemOutcomeOf {
  const chars = Array.from(options.text);
  const findings = entities.map((e): FindingDraft => {
    const judgement = judgeEntity(e, options.checkYear);
    const where = locate(chars, e.quote, options);
    const who =
      e.entityType === 'trademark'
        ? '상표'
        : isHistoricalPerson(e.deathYear, options.checkYear)
          ? '역사 인물'
          : '근현대 인물';
    return {
      verdict: judgement.verdict,
      span: where.span,
      section: where.section,
      excerpt: where.excerpt,
      evidence: clip(
        `${judgement.rule}: ${who} ‘${e.name}’ ${USAGE_LABELS[e.usage]} — ${e.reason}`,
        EVIDENCE_MAX,
      ),
      comparison: null,
      details: {
        entityType: e.entityType,
        name: e.name,
        usage: e.usage,
        livingStatus: e.livingStatus,
        deathYear: e.deathYear,
        rule: judgement.rule,
        reason: e.reason,
      },
    };
  });
  return { verdict: maxVerdict(findings.map((f) => f.verdict)), findings };
}

const countOf = (outcome: ItemOutcomeOf, verdict: CopyrightVerdict): number =>
  outcome.findings.filter((f) => f.verdict === verdict).length;

// 항목 한 줄 요약(≤200자)
export function quotationSummary(outcome: ItemOutcomeOf): string {
  if (outcome.findings.length === 0) return '기존 저작물 인용 없음';
  return `인용 ${String(outcome.findings.length)}건 — 차단 ${String(countOf(outcome, 'block'))}·경고 ${String(countOf(outcome, 'warn'))}·note ${String(countOf(outcome, 'pass'))}`;
}

export function entitySummary(outcome: ItemOutcomeOf): string {
  if (outcome.findings.length === 0) return '실존 인물·상표 등장 없음';
  return `실존 인물·상표 ${String(outcome.findings.length)}건 — 차단 ${String(countOf(outcome, 'block'))}·경고 ${String(countOf(outcome, 'warn'))}·note ${String(countOf(outcome, 'pass'))}`;
}

const KST_YEAR = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric' });

// 검사 연도 = 서버 시각의 KST 연도(10 5.2.5)
export const kstYearOf = (date: Date): number => Number(KST_YEAR.format(date));
