import 'server-only';

// 텍스트 유사도 계산(06 FR-440·FR-441, D-29·D-84). LLM 없이 결정적으로 계산한다.
// shingle 생성은 색인(J10)과 검사가 함께 쓰고, 일치 계산은 코퍼스 포트(TextCorpus)만 보므로
// 운영은 SQL 색인, 단위 테스트는 메모리 색인을 넣는다(14 8.1).
import type { CopyrightTargetType, DocumentType, TextSourceType } from '@/db/schema/enums';
import { xxh64Signed } from '@/lib/xxhash64';

import { type NormalizedText, normalizeForSimilarity, toOriginalSpan } from './normalize';

// 06 FR-440 20자 창(D-29). 기준값 하한도 이 값이다(D-85).
export const SHINGLE_CHARS = 20;

export interface Shingle {
  // 정규화 텍스트 안 시작 위치
  offset: number;
  // xxHash64 signed(D-99)
  hash: bigint;
}

// 정규화 텍스트의 모든 20자 창. 20자 미만이면 빈 배열이다. hash는 해시 충돌 테스트(CF-TX-15)용 주입점이다.
export function computeShingles(
  chars: readonly string[],
  hash: (text: string) => bigint = xxh64Signed,
): Shingle[] {
  const shingles: Shingle[] = [];
  for (let offset = 0; offset + SHINGLE_CHARS <= chars.length; offset += 1) {
    shingles.push({ offset, hash: hash(chars.slice(offset, offset + SHINGLE_CHARS).join('')) });
  }
  return shingles;
}

// 문서는 Markdown 표기를 지우고(7단계), 회차 본문은 지우지 않는다.
export const normalizeSource = (text: string, sourceType: TextSourceType): NormalizedText =>
  normalizeForSimilarity(text, { markdown: sourceType === 'document' });

// 06 FR-440 비교 코퍼스 표. 다른 프로젝트는 모두 비교하고, 같은 프로젝트는 회차 검사의 확정 회차만 비교한다.
// 대상 자신(excludeSourceVersionIds)은 조회 단계에서 뺀다.
export function isComparableSource(
  target: { projectId: string; targetType: CopyrightTargetType },
  source: { projectId: string; sourceType: TextSourceType },
): boolean {
  if (source.projectId !== target.projectId) return true;
  return target.targetType === 'episode' && source.sourceType === 'episode';
}

// 색인 조회 결과 1행(07 5.22 lookup 인덱스 INCLUDE 열).
export interface ShingleHit {
  sourceVersionId: string;
  projectId: string;
  sourceType: TextSourceType;
  normalizedOffset: number;
  hash: bigint;
}

export interface CorpusSourceText {
  sourceVersionId: string;
  projectId: string;
  sourceType: TextSourceType;
  // 출처 원문(버전 테이블). 문자 비교와 원문 span 계산에 쓴다(FR-441 4단계).
  text: string;
  // finding details.source 표시용(FR-441 출력 형식)
  projectTitle: string;
  versionNo: number;
  // 문서만
  docType: DocumentType | null;
  // 회차만
  episodeNumber: number | null;
}

// 코퍼스 포트. 운영 구현은 text_shingles·버전 테이블을 읽는다.
export interface TextCorpus {
  findHits(input: {
    hashes: bigint[];
    excludeSourceVersionIds: readonly string[];
  }): Promise<ShingleHit[]>;
  loadSources(sourceVersionIds: readonly string[]): Promise<CorpusSourceText[]>;
}

// 정규화 좌표의 일치 구간. 끝은 배타다.
export interface RawTextMatch {
  sourceVersionId: string;
  targetStart: number;
  targetEnd: number;
  sourceStart: number;
  sourceEnd: number;
}

const IGNORED_CHAR = /^[\p{P}\p{N}]$/u;
// 06 FR-441 5단계: 문장부호·숫자를 뺀 서로 다른 문자가 이 수 미만이면 의미 없는 일치다.
export const MIN_DISTINCT_CHARS = 5;

export function isMeaningfulMatch(chars: readonly string[]): boolean {
  const distinct = new Set(chars.filter((ch) => !IGNORED_CHAR.test(ch)));
  return distinct.size >= MIN_DISTINCT_CHARS;
}

// 06 FR-441 3~5단계. 출처별로 대각선(대상 오프셋 − 출처 오프셋)이 같은 연속 shingle을 묶고,
// 문자 단위로 다시 비교해 다르면 버리고(해시 충돌), 같으면 앞뒤로 넓힌 뒤 의미 없는 일치를 뺀다.
export function findRawMatches(
  target: readonly string[],
  hits: readonly { sourceVersionId: string; sourceOffset: number; targetOffset: number }[],
  sources: ReadonlyMap<string, readonly string[]>,
): RawTextMatch[] {
  const runs = new Map<string, number[]>();
  for (const hit of hits) {
    const key = `${hit.sourceVersionId}\u0000${String(hit.targetOffset - hit.sourceOffset)}`;
    const offsets = runs.get(key);
    if (offsets === undefined) runs.set(key, [hit.targetOffset]);
    else offsets.push(hit.targetOffset);
  }

  const seen = new Set<string>();
  const matches: RawTextMatch[] = [];
  for (const [key, offsets] of runs) {
    const [sourceVersionId = '', diagText = '0'] = key.split('\u0000');
    const diagonal = Number(diagText);
    const source = sources.get(sourceVersionId);
    if (source === undefined) continue;
    const sorted = [...new Set(offsets)].sort((a, b) => a - b);
    let runStart = 0;
    for (let i = 1; i <= sorted.length; i += 1) {
      const prev = sorted[i - 1] ?? 0;
      if (i < sorted.length && sorted[i] === prev + 1) continue;
      const match = verifyRun(
        target,
        source,
        sorted[runStart] ?? 0,
        prev + SHINGLE_CHARS,
        diagonal,
      );
      runStart = i;
      if (match === null) continue;
      const id = `${sourceVersionId}:${String(match.targetStart)}:${String(match.targetEnd)}:${diagText}`;
      if (seen.has(id)) continue;
      seen.add(id);
      if (!isMeaningfulMatch(target.slice(match.targetStart, match.targetEnd))) continue;
      matches.push({ sourceVersionId, ...match });
    }
  }
  return matches;
}

function verifyRun(
  target: readonly string[],
  source: readonly string[],
  targetStart: number,
  targetEnd: number,
  diagonal: number,
): Omit<RawTextMatch, 'sourceVersionId'> | null {
  let start = targetStart;
  let end = targetEnd;
  if (start - diagonal < 0 || end - diagonal > source.length || end > target.length) return null;
  for (let t = start; t < end; t += 1) {
    if (target[t] !== source[t - diagonal]) return null;
  }
  while (start > 0 && start - diagonal > 0 && target[start - 1] === source[start - 1 - diagonal]) {
    start -= 1;
  }
  while (
    end < target.length &&
    end - diagonal < source.length &&
    target[end] === source[end - diagonal]
  ) {
    end += 1;
  }
  return {
    targetStart: start,
    targetEnd: end,
    sourceStart: start - diagonal,
    sourceEnd: end - diagonal,
  };
}

export interface RepresentativeMatch extends RawTextMatch {
  length: number;
  // 같은 대상 구간과 일치한 나머지 출처 수(FR-441 6단계)
  otherSources: number;
}

// 06 FR-441 6단계. 긴 일치부터 대표로 고르고, 대표와 대상 구간이 겹치는 일치는 그 대표의 다른 출처로 센다.
// 같은 길이면 대상 시작 위치 → 출처 ID 순으로 정해 결과가 결정적이다.
export function pickRepresentatives(matches: readonly RawTextMatch[]): RepresentativeMatch[] {
  const ordered = [...matches].sort(
    (a, b) =>
      b.targetEnd - b.targetStart - (a.targetEnd - a.targetStart) ||
      a.targetStart - b.targetStart ||
      a.sourceVersionId.localeCompare(b.sourceVersionId),
  );
  const picked: { match: RawTextMatch; others: Set<string> }[] = [];
  for (const match of ordered) {
    const owner = picked.find(
      (p) => p.match.targetStart < match.targetEnd && match.targetStart < p.match.targetEnd,
    );
    if (owner === undefined) picked.push({ match, others: new Set() });
    else if (owner.match.sourceVersionId !== match.sourceVersionId) {
      owner.others.add(match.sourceVersionId);
    }
  }
  return picked
    .map(({ match, others }) => ({
      ...match,
      length: match.targetEnd - match.targetStart,
      otherSources: others.size,
    }))
    .sort((a, b) => a.targetStart - b.targetStart);
}

export interface TextThresholds {
  // W(기본 20)
  warn: number;
  // B(기본 50)
  block: number;
}

export type TextRule = 'R-TX-1' | 'R-TX-2' | 'R-TX-3';

// 06 FR-441 판정 규칙. R-TX-4(L < W)는 null(기록하지 않음)이다.
export function judgeTextMatch(
  length: number,
  sameProjectEpisode: boolean,
  { warn, block }: TextThresholds,
): { verdict: 'block' | 'warn'; rule: TextRule } | null {
  if (length >= block) {
    return sameProjectEpisode
      ? { verdict: 'warn', rule: 'R-TX-2' }
      : { verdict: 'block', rule: 'R-TX-1' };
  }
  if (length >= warn) return { verdict: 'warn', rule: 'R-TX-3' };
  return null;
}

export interface TextSimilarityInput {
  projectId: string;
  targetType: CopyrightTargetType;
  // 06 FR-403 대상 텍스트(원문)
  text: string;
  excludeSourceVersionIds: readonly string[];
  thresholds: TextThresholds;
}

export interface JudgedTextMatch {
  verdict: 'block' | 'warn';
  rule: TextRule;
  matchLength: number;
  otherSources: number;
  sameProject: boolean;
  // 대상 원문 코드포인트 구간
  span: { start: number; end: number };
  // 정규화 일치 텍스트
  matchedText: string;
  source: {
    sourceVersionId: string;
    projectId: string;
    sourceType: TextSourceType;
    projectTitle: string;
    versionNo: number;
    docType: DocumentType | null;
    episodeNumber: number | null;
    // 출처 원문 코드포인트 구간
    span: { start: number; end: number };
    // 출처 원문의 일치 구간
    text: string;
  };
}

export interface TextSimilarityResult {
  matches: JudgedTextMatch[];
  // 코퍼스 범위 안에서 해시가 맞은 출처 수(진단용)
  candidateSources: number;
}

// 06 FR-441 1~6단계 + 판정. 해시 조회 → 코퍼스 규칙 → 출처 원문 정규화·문자 비교 → 대표 선택 → R-TX 판정.
export async function computeTextSimilarity(
  input: TextSimilarityInput,
  corpus: TextCorpus,
): Promise<TextSimilarityResult> {
  const target = normalizeForSimilarity(input.text, { markdown: input.targetType === 'document' });
  const shingles = computeShingles(target.chars);
  if (shingles.length === 0) return { matches: [], candidateSources: 0 };

  const offsetsByHash = new Map<bigint, number[]>();
  for (const { offset, hash } of shingles) {
    const offsets = offsetsByHash.get(hash);
    if (offsets === undefined) offsetsByHash.set(hash, [offset]);
    else offsets.push(offset);
  }
  const excluded = new Set(input.excludeSourceVersionIds);
  const hits = (
    await corpus.findHits({
      hashes: [...offsetsByHash.keys()],
      excludeSourceVersionIds: input.excludeSourceVersionIds,
    })
  ).filter((hit) => !excluded.has(hit.sourceVersionId) && isComparableSource(input, hit));
  if (hits.length === 0) return { matches: [], candidateSources: 0 };

  const sourceIds = [...new Set(hits.map((hit) => hit.sourceVersionId))].sort();
  const loaded = await corpus.loadSources(sourceIds);
  const normalizedSources = new Map<
    string,
    { meta: CorpusSourceText; normalized: NormalizedText }
  >();
  for (const source of loaded) {
    normalizedSources.set(source.sourceVersionId, {
      meta: source,
      normalized: normalizeSource(source.text, source.sourceType),
    });
  }

  const pairs = hits.flatMap((hit) =>
    (offsetsByHash.get(hit.hash) ?? []).map((targetOffset) => ({
      sourceVersionId: hit.sourceVersionId,
      sourceOffset: hit.normalizedOffset,
      targetOffset,
    })),
  );
  const sourceChars = new Map(
    [...normalizedSources].map(([id, source]) => [id, source.normalized.chars] as const),
  );
  const representatives = pickRepresentatives(findRawMatches(target.chars, pairs, sourceChars));

  const matches: JudgedTextMatch[] = [];
  for (const match of representatives) {
    const source = normalizedSources.get(match.sourceVersionId);
    if (source === undefined) continue;
    const sameProject = source.meta.projectId === input.projectId;
    const judged = judgeTextMatch(match.length, sameProject, input.thresholds);
    if (judged === null) continue;
    const sourceSpan = toOriginalSpan(source.normalized, match.sourceStart, match.sourceEnd);
    matches.push({
      ...judged,
      matchLength: match.length,
      otherSources: match.otherSources,
      sameProject,
      span: toOriginalSpan(target, match.targetStart, match.targetEnd),
      matchedText: target.chars.slice(match.targetStart, match.targetEnd).join(''),
      source: {
        sourceVersionId: match.sourceVersionId,
        projectId: source.meta.projectId,
        sourceType: source.meta.sourceType,
        projectTitle: source.meta.projectTitle,
        versionNo: source.meta.versionNo,
        docType: source.meta.docType,
        episodeNumber: source.meta.episodeNumber,
        span: sourceSpan,
        text: Array.from(source.meta.text).slice(sourceSpan.start, sourceSpan.end).join(''),
      },
    });
  }
  return { matches, candidateSources: sourceIds.length };
}
