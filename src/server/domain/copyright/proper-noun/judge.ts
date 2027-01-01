import 'server-only';

// 고유명사 판정 규칙표(06 FR-421 R-PN-1~7, 10 5.2.3·5.2.6). LLM 분류 결과를 받아 코드로 판정하는 순수 함수다.
// 규칙은 위에서부터 처음 맞는 것 하나를 적용하고, "판정 없음 → pass" 기본값 분기는 두지 않는다(R-PN-6b가 마지막 partial).
import type { CopyrightVerdict } from '@/db/schema/enums';
import type { FindingComparison, WebSearchHit } from '@/db/schema/json-types';

import type { FindingDraft, ProperNounCandidate, ProperNounKind } from '../types';
import { VERDICT_RANK } from '../verdict';

export type MatchType = 'exact' | 'partial' | 'none';
export type SourceKind =
  'work_title' | 'character' | 'place' | 'ability' | 'organization' | 'brand' | 'other';
export type Distinctiveness = 'high' | 'medium' | 'low';
export type ProperNounRule =
  'R-PN-1' | 'R-PN-2' | 'R-PN-3' | 'R-PN-4' | 'R-PN-5' | 'R-PN-6' | 'R-PN-6b' | 'R-PN-7';

// L-9 기본값(15 7.1): 검색 결과 발췌는 300자까지만 저장한다.
export const SNIPPET_MAX = 300;

// P-CR-PN-C 출력의 출처 1건(10 5.2.3)
export interface ClassifiedSource {
  url: string;
  work: string | null;
  medium: string | null;
  description: string;
}

// P-CR-PN-C 출력의 후보 1건(candidateId는 호출자가 후보와 맞춘 뒤 뺀다)
export interface ProperNounClassification {
  matchType: MatchType;
  sourceKind: SourceKind;
  distinctiveness: Distinctiveness;
  sources: readonly ClassifiedSource[];
}

// 검색 결과로 검증된 출처. 보고서 details.sources 원소(06 FR-421 출력 형식)
export interface VerifiedSource {
  url: string;
  title: string;
  snippet: string;
  work: string | null;
  medium: string | null;
  description: string;
}

const clip = (text: string, max: number): string => Array.from(text).slice(0, max).join('');

// 이번 검색 결과에 없는 URL의 출처는 버린다(06 FR-421, LLM 환각 방지). 남은 출처에 검색 결과 제목·발췌를 붙인다.
export function verifySources(
  sources: readonly ClassifiedSource[],
  hits: readonly WebSearchHit[],
): VerifiedSource[] {
  const byUrl = new Map(hits.map((hit) => [hit.url, hit]));
  const out: VerifiedSource[] = [];
  for (const source of sources) {
    const hit = byUrl.get(source.url);
    if (hit === undefined || out.some((s) => s.url === source.url)) continue;
    out.push({
      url: hit.url,
      title: hit.title,
      snippet: clip(hit.snippet, SNIPPET_MAX),
      work: source.work,
      medium: source.medium,
      description: clip(source.description, SNIPPET_MAX),
    });
  }
  return out;
}

export interface CandidateJudgement {
  verdict: CopyrightVerdict;
  rule: ProperNounRule;
}

// 후보 1개 판정(06 FR-421 표). sourceCount는 verifySources 뒤의 출처 수다.
// `sourceKind = brand` 일치는 이 항목에서 warn으로 기록하고 상표 사용 방식은 trademark_person이 본다(06 FR-421):
// R-PN-1이 아닌 brand 일치는 규칙 ID는 그대로 두고 판정만 warn으로 맞춘다.
export function judgeCandidate(
  kind: ProperNounKind,
  classification: Pick<ProperNounClassification, 'matchType' | 'sourceKind' | 'distinctiveness'>,
  sourceCount: number,
): CandidateJudgement {
  const { matchType, sourceKind, distinctiveness } = classification;
  const judged = ((): CandidateJudgement => {
    if (matchType === 'none' || distinctiveness === 'low')
      return { verdict: 'pass', rule: 'R-PN-1' };
    const titleMatch = kind === 'title' && sourceKind === 'work_title';
    if (titleMatch && matchType === 'exact' && sourceCount >= 1) {
      return { verdict: 'block', rule: 'R-PN-2' };
    }
    if (titleMatch && matchType === 'partial') return { verdict: 'warn', rule: 'R-PN-3' };
    if (matchType === 'exact') {
      if (distinctiveness === 'high' && sourceCount >= 1) {
        return { verdict: 'block', rule: 'R-PN-4' };
      }
      // exact ∧ (medium ∨ 출처 0). exact·high·출처 1+는 위에서 끝났으므로 나머지 exact는 모두 여기다
      return { verdict: 'warn', rule: 'R-PN-5' };
    }
    if (distinctiveness === 'high') return { verdict: 'warn', rule: 'R-PN-6' };
    return { verdict: 'pass', rule: 'R-PN-6b' };
  })();
  if (sourceKind === 'brand' && judged.rule !== 'R-PN-1') return { ...judged, verdict: 'warn' };
  return judged;
}

// 분류까지 끝난 후보 1개
export interface JudgedProperNoun {
  candidate: ProperNounCandidate;
  classification: ProperNounClassification;
  // verifySources 결과
  sources: readonly VerifiedSource[];
  // 검색 결과를 캐시에서 읽었는지(06 FR-421 details.cached)
  cached: boolean;
}

// 보고서 항목 결과 checkedNames 원소(06 FR-421 출력 형식)
export interface CheckedName {
  name: string;
  normalizedName: string;
  kind: ProperNounKind;
  verdict: CopyrightVerdict;
  rule: ProperNounRule;
  cached: boolean;
}

// 보고서 항목 결과 notSearched 원소
export interface NotSearchedName {
  name: string;
  normalizedName: string;
  kind: ProperNounKind;
}

export interface ProperNounOutcome {
  verdict: CopyrightVerdict;
  findings: FindingDraft[];
  checkedNames: CheckedName[];
  notSearched: NotSearchedName[];
}

const KIND_LABELS: Record<ProperNounKind, string> = {
  title: '제목',
  person: '인물명',
  place: '지명',
  ability: '능력명',
  organization: '조직명',
};

const REASONS: Record<Exclude<ProperNounRule, 'R-PN-1' | 'R-PN-7'>, string> = {
  'R-PN-2': '기존 작품 제목과 완전히 일치합니다',
  'R-PN-3': '기존 작품 제목과 부분적으로 일치합니다',
  'R-PN-4': '특정 작품 고유의 이름과 완전히 일치합니다',
  'R-PN-5': '기존 작품에 쓰인 이름과 완전히 일치합니다',
  'R-PN-6': '특정 작품 고유의 이름과 부분적으로 일치합니다',
  'R-PN-6b': '기존 이름과 부분적으로 겹치지만 위험은 낮습니다',
};

const EVIDENCE_MAX = 1_000;

function evidenceOf(judged: JudgedProperNoun, rule: ProperNounRule): string {
  const { candidate, sources } = judged;
  const reason = REASONS[rule as keyof typeof REASONS];
  const works = [...new Set(sources.map((s) => s.work ?? s.title))].slice(0, 3);
  const basis = works.length === 0 ? '' : ` — ${works.join(', ')}`;
  const brand = judged.classification.sourceKind === 'brand' ? ' (상표 일치)' : '';
  return clip(
    `${rule}: ${KIND_LABELS[candidate.kind]} "${candidate.name}"이(가) ${reason}${brand}${basis}`,
    EVIDENCE_MAX,
  );
}

function comparisonOf(sources: readonly VerifiedSource[]): FindingComparison | null {
  const first = sources[0];
  if (first === undefined) return null;
  return {
    sourceType: 'web',
    title: first.work ?? first.title,
    ...(first.medium === null ? {} : { medium: first.medium }),
    url: first.url,
    snippet: first.snippet,
  };
}

function findingOf(judged: JudgedProperNoun, judgement: CandidateJudgement): FindingDraft {
  const { candidate, classification, sources, cached } = judged;
  return {
    verdict: judgement.verdict,
    span: candidate.firstSpan,
    excerpt: candidate.firstSpan === null ? null : candidate.name,
    evidence: evidenceOf(judged, judgement.rule),
    comparison: comparisonOf(sources),
    details: {
      name: candidate.name,
      kind: candidate.kind,
      matchType: classification.matchType,
      sourceKind: classification.sourceKind,
      distinctiveness: classification.distinctiveness,
      rule: judgement.rule,
      sources: sources.map(({ url, title, snippet, work, medium, description }) => ({
        url,
        title,
        snippet,
        work,
        medium,
        description,
      })),
      cached,
    },
  };
}

// R-PN-7 요약 finding(06 FR-421): "검사하지 못한 고유명사 {n}개". 위치가 없는 항목 단위 발견이다.
function notSearchedFinding(notSearched: readonly NotSearchedName[]): FindingDraft {
  return {
    verdict: 'warn',
    span: null,
    evidence: clip(
      `R-PN-7: 검사하지 못한 고유명사 ${String(notSearched.length)}개 — ${notSearched.map((n) => n.name).join(', ')}`,
      EVIDENCE_MAX,
    ),
    details: { rule: 'R-PN-7', notSearched: notSearched.map((n) => n.name) },
  };
}

// 후보 판정 → 항목 결과(06 FR-421 "항목 판정"·"출력 형식"). block·warn 후보마다 1건, R-PN-6b는 note 1건,
// R-PN-7은 요약 1건. R-PN-1 후보는 finding 없이 checkedNames에만 남긴다. 후보 0개면 pass.
export function buildProperNounOutcome(
  judgedList: readonly JudgedProperNoun[],
  notSearchedCandidates: readonly ProperNounCandidate[],
): ProperNounOutcome {
  const findings: FindingDraft[] = [];
  const checkedNames: CheckedName[] = [];
  let verdict: CopyrightVerdict = 'pass';
  for (const judged of judgedList) {
    const judgement = judgeCandidate(
      judged.candidate.kind,
      judged.classification,
      judged.sources.length,
    );
    const { name, normalizedName, kind } = judged.candidate;
    checkedNames.push({ name, normalizedName, kind, ...judgement, cached: judged.cached });
    if (judgement.rule !== 'R-PN-1') findings.push(findingOf(judged, judgement));
    if (VERDICT_RANK[judgement.verdict] > VERDICT_RANK[verdict]) verdict = judgement.verdict;
  }
  const notSearched = notSearchedCandidates.map(({ name, normalizedName, kind }) => ({
    name,
    normalizedName,
    kind,
  }));
  if (notSearched.length > 0) {
    findings.push(notSearchedFinding(notSearched));
    if (VERDICT_RANK[verdict] < VERDICT_RANK.warn) verdict = 'warn';
  }
  return { verdict, findings, checkedNames, notSearched };
}
