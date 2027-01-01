import 'server-only';

// 입력 필터 결과 조립(06 FR-410·FR-411, D-82·D-145). L1 발견과 L2 발견을 합치고(같은 구간·같은 kind는 1건, L1 우선),
// `input_filter_result`와 보고서 발견 사항(FindingDraft)을 만든다. 판정은 최대 warn이다(block 없음).
import type {
  InputFilterFinding,
  InputFilterFindingKind,
  InputFilterOrigin,
  InputFilterResult,
} from '@/db/schema/json-types';

import type { FindingDraft, ProjectInputField } from '../types';
import { detectL1, type L1PatternHint } from './l1';
import { getLexiconIndex, type LexiconIndex } from './lexicon';

// 검사 입력 1개. 프로젝트 입력은 필드 4개, 지시문은 field = null 1개다(10 5.3).
export interface InputFilterInput {
  field: ProjectInputField | null;
  text: string;
}

export interface FieldHint extends L1PatternHint {
  field: ProjectInputField | null;
}

// 06 FR-410 L2 출력 항목(10 5.3 InputFilterOutput.findings 원소)
export interface L2FindingItem {
  field: ProjectInputField | null;
  quote: string;
  kind: InputFilterFindingKind;
  name: string;
  confidence: 'high' | 'medium' | 'low';
}

export const PROJECT_INPUT_FIELDS: readonly ProjectInputField[] = [
  'title',
  'keywords',
  'forbiddenElements',
  'ideaMemo',
];

// 프로젝트 입력 4필드(03 FR-101). 배열 필드는 ", "로 이어 한 입력으로 검사하고 구간도 그 문자열 기준이다.
export function projectInputFields(input: {
  title: string;
  keywords: readonly string[];
  forbiddenElements: readonly string[];
  ideaMemo: string;
}): InputFilterInput[] {
  return [
    { field: 'title', text: input.title },
    { field: 'keywords', text: input.keywords.join(', ') },
    { field: 'forbiddenElements', text: input.forbiddenElements.join(', ') },
    { field: 'ideaMemo', text: input.ideaMemo },
  ];
}

// 검사할 내용이 있는 입력만(공백뿐인 입력은 L1·L2 모두 건너뛴다)
export const nonEmptyInputs = (inputs: readonly InputFilterInput[]): InputFilterInput[] =>
  inputs.filter((input) => input.text.trim() !== '');

const withField = <T extends object>(field: ProjectInputField | null, value: T) =>
  field === null ? value : { field, ...value };

// 입력마다 L1을 돌려 발견 사항과 L2 힌트를 모은다.
export function detectL1Inputs(
  inputs: readonly InputFilterInput[],
  index: LexiconIndex = getLexiconIndex(),
): { findings: InputFilterFinding[]; hints: FieldHint[] } {
  const findings: InputFilterFinding[] = [];
  const hints: FieldHint[] = [];
  for (const input of nonEmptyInputs(inputs)) {
    const l1 = detectL1(input.text, index);
    for (const f of l1.findings) {
      findings.push(
        withField(input.field, {
          kind: f.kind,
          name: f.name,
          detector: f.detector,
          ...(f.patternId === undefined ? {} : { patternId: f.patternId }),
          ...(f.lexiconEntryId === undefined ? {} : { lexiconEntryId: f.lexiconEntryId }),
          span: { start: f.start, end: f.end },
        }),
      );
    }
    for (const hint of l1.hints) hints.push({ ...hint, field: input.field });
  }
  return { findings, hints };
}

// quote의 코드포인트 구간(NFC 기준). 못 찾으면 null. 설정·플롯 유사도도 같이 쓴다(06 FR-403).
export function locateQuote(text: string, quote: string): { start: number; end: number } | null {
  const haystack = text.normalize('NFC');
  const needle = quote.normalize('NFC').trim();
  if (needle === '') return null;
  const at = haystack.indexOf(needle);
  if (at === -1) return null;
  const start = Array.from(haystack.slice(0, at)).length;
  return { start, end: start + Array.from(needle).length };
}

// L2 출력 → 발견 사항. confidence = low는 버리고(06 AC-410-4), quote 위치는 선언한 필드부터 찾는다.
export function l2Findings(
  inputs: readonly InputFilterInput[],
  items: readonly L2FindingItem[],
): InputFilterFinding[] {
  const findings: InputFilterFinding[] = [];
  for (const item of items) {
    if (item.confidence === 'low') continue;
    const declared = inputs.find((input) => input.field === item.field);
    const ordered =
      declared === undefined ? inputs : [declared, ...inputs.filter((i) => i !== declared)];
    let field = declared?.field ?? inputs[0]?.field ?? null;
    let span: { start: number; end: number } | null = null;
    for (const input of ordered) {
      span = locateQuote(input.text, item.quote);
      if (span !== null) {
        field = input.field;
        break;
      }
    }
    const finding: InputFilterFinding = withField(field, {
      kind: item.kind,
      name: item.name,
      detector: 'l2_llm' as const,
      confidence: item.confidence,
      span,
    });
    const duplicate = findings.some(
      (f) =>
        f.field === finding.field &&
        f.kind === finding.kind &&
        (span === null ? f.name === finding.name : sameOrOverlap(f.span, span)),
    );
    if (!duplicate) findings.push(finding);
  }
  return findings;
}

function sameOrOverlap(
  a: { start: number; end: number } | null | undefined,
  b: { start: number; end: number } | null | undefined,
): boolean {
  if (a == null || b == null) return false;
  return a.start < b.end && b.start < a.end;
}

// 06 FR-410: 같은 구간·같은 kind는 1건으로 합치고 L1 우선. L2 모방 요청이 패턴이 붙은 L1 사전 발견과 겹쳐도 같은 건이다.
export function mergeFindings(
  l1: readonly InputFilterFinding[],
  l2: readonly InputFilterFinding[],
): InputFilterFinding[] {
  const merged = [...l1];
  for (const f of l2) {
    const duplicate = l1.some(
      (g) =>
        g.field === f.field &&
        sameOrOverlap(g.span, f.span) &&
        (g.kind === f.kind || (f.kind === 'imitation_request' && g.patternId !== undefined)),
    );
    if (!duplicate) merged.push(f);
  }
  return merged;
}

export interface BuildInputFilterResultInput {
  findings: InputFilterFinding[];
  status: InputFilterResult['status'];
  model: string | null;
  checkedAt: Date;
  origin: InputFilterOrigin;
  promptVersion: string;
}

// 06 FR-411: 발견 1건 이상 → warn, L2 실패도 warn(검사 못 한 입력이 pass로 남지 않게). block은 없다(D-82).
export function buildInputFilterResult(input: BuildInputFilterResultInput): InputFilterResult {
  return {
    verdict: input.findings.length > 0 || input.status === 'l2_failed' ? 'warn' : 'pass',
    status: input.status,
    findings: input.findings,
    model: input.model,
    checkedAt: input.checkedAt.toISOString(),
    origin: input.origin,
    promptVersion: input.promptVersion,
  };
}

const KIND_LABELS: Readonly<Record<InputFilterFindingKind, string>> = {
  real_author: '실존 작가',
  existing_work: '기존 작품명',
  existing_character: '기존 캐릭터명',
  real_person: '실존 인물',
  imitation_request: '모방 요청',
};

const DETECTOR_LABELS: Readonly<Record<InputFilterFinding['detector'], string>> = {
  l1_lexicon: '사전 일치',
  l1_pattern: '모방 지시 패턴',
  l2_llm: 'LLM 심사',
};

const EVIDENCE_MAX = 1000;

// 발견 사항 1건 → 보고서 FindingDraft(06 FR-410 출력 형식). 판정은 항상 warn이다.
export function toInputFilterDraft(
  finding: InputFilterFinding,
  inputs: readonly InputFilterInput[] = [],
): FindingDraft {
  const span = finding.span ?? null;
  const input = inputs.find((i) => (i.field ?? undefined) === finding.field);
  const excerpt =
    span === null || input === undefined
      ? null
      : Array.from(input.text.normalize('NFC')).slice(span.start, span.end).join('');
  const rule = [finding.detector, finding.patternId, finding.lexiconEntryId]
    .filter((v) => v !== undefined)
    .join('/');
  const evidence = `FR-410 ${rule}: ${KIND_LABELS[finding.kind]} 「${finding.name}」 (${DETECTOR_LABELS[finding.detector]})`;
  return {
    verdict: 'warn',
    span,
    field: (finding.field as ProjectInputField | undefined) ?? null,
    excerpt,
    evidence: Array.from(evidence).slice(0, EVIDENCE_MAX).join(''),
    details: {
      ...(finding.field === undefined ? {} : { field: finding.field }),
      kind: finding.kind,
      name: finding.name,
      detector: finding.detector,
      ...(finding.patternId === undefined ? {} : { patternId: finding.patternId }),
      ...(finding.lexiconEntryId === undefined ? {} : { lexiconEntryId: finding.lexiconEntryId }),
      ...(finding.confidence === undefined ? {} : { confidence: finding.confidence }),
    },
  };
}

export function inputFilterSummary(result: Pick<InputFilterResult, 'findings' | 'status'>): string {
  const failed = result.status === 'l2_failed' ? ' · LLM 심사 실패(사전·패턴 결과만)' : '';
  return result.findings.length === 0 && failed === ''
    ? '기존 작품·작가 언급이나 모방 요청 없음'
    : `모방 의심 입력 ${String(result.findings.length)}건(경고만, 차단 없음)${failed}`;
}
