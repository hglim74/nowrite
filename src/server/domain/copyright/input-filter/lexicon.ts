import 'server-only';

// 입력 필터 사전 로더(06 FR-410 L1-b, 10 9장). `lexicon.ko.json`을 처음 쓸 때 한 번 검증해 정규화 색인을 만든다.
// 사전 검증(10 9.3-3: 스키마·id 중복·정규화 이름 중복·300항목)에 실패하면 프로그래머 오류로 throw한다.
import rawLexicon from './lexicon.ko.json' with { type: 'json' };
import { Lexicon, type LexiconEntry } from './lexicon.schema';

// 정규화 이름 1개(이름 또는 별칭)
export interface LexiconTerm {
  entry: LexiconEntry;
  // NFC → 공백류 제거 → 라틴 소문자
  normalized: string;
  // 정규화 길이 2자 이하이거나 exactOnly면 토큰 완전 일치만 감지한다
  exact: boolean;
}

export interface LexiconIndex {
  version: string;
  size: number;
  terms: readonly LexiconTerm[];
}

// 06 FR-410 L1-b 비교 정규화. 한글은 소문자 변환에 영향이 없다.
export function normalizeLexiconText(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, '').toLowerCase();
}

// 10 9.3-3 CI 검사. 위반 메시지 목록(비어 있으면 통과).
export function lexiconViolations(input: unknown): string[] {
  const parsed = Lexicon.safeParse(input);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  }
  const violations: string[] = [];
  const ids = new Set<string>();
  const names = new Map<string, string>();
  for (const entry of parsed.data.entries) {
    if (ids.has(entry.id)) violations.push(`id 중복: ${entry.id}`);
    ids.add(entry.id);
    for (const name of [entry.name, ...entry.aliases]) {
      const normalized = normalizeLexiconText(name);
      const owner = names.get(normalized);
      if (owner !== undefined) violations.push(`정규화 이름 중복: ${name} (${owner}, ${entry.id})`);
      else names.set(normalized, entry.id);
    }
  }
  return violations;
}

export function buildLexiconIndex(lexicon: Lexicon): LexiconIndex {
  const terms: LexiconTerm[] = [];
  for (const entry of lexicon.entries) {
    for (const name of [entry.name, ...entry.aliases]) {
      const normalized = normalizeLexiconText(name);
      if (normalized === '') continue;
      terms.push({
        entry,
        normalized,
        exact: entry.exactOnly || Array.from(normalized).length <= 2,
      });
    }
  }
  return { version: lexicon.version, size: lexicon.entries.length, terms };
}

let cached: LexiconIndex | undefined;

// 시스템 사전(사용자 편집 불가). 보고서 engine.lexiconVersion(06 FR-470)에 version을 기록한다.
export function getLexiconIndex(): LexiconIndex {
  if (cached === undefined) {
    const violations = lexiconViolations(rawLexicon);
    if (violations.length > 0) {
      throw new Error(`[input-filter] 사전 검증 실패: ${violations.slice(0, 5).join(' / ')}`);
    }
    cached = buildLexiconIndex(Lexicon.parse(rawLexicon));
  }
  return cached;
}
