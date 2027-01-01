// JSONB 컬럼의 TS 타입(07 5장). 타입만 두고 런타임 코드는 두지 않는다(07 12.1).
// 필드 이름·코드값은 출처 FR 문서 그대로다. JSONB 안 코드값은 pgEnum 대신 문자열 리터럴 유니온이다(07 4.2).
// 시각은 JSON 직렬화 값이라 ISO 8601 문자열(UTC, `Z`)이다(06 FR-470).
import type {
  COPYRIGHT_ITEM_CODES,
  CopyrightItemCode,
  CopyrightTargetType,
  CopyrightVerdict,
  CreatedBy,
  DictionaryEntryKind,
  DocumentType,
  DocumentVersionSource,
  EpisodeVersionSource,
  PlanRevisionKind,
} from './enums';

// ── 문서 ─────────────────────────────────────────────

/** ①의 근거: 입력 설정 리비전(07 5.5, D-58). */
export interface ProjectSettingsBasis {
  project_settings_rev: number;
}

/**
 * `documents.basis`, `document_versions.basis_snapshot`(07 5.5·5.6).
 * ②~⑥은 직접 의존 문서 타입 → `document_version_id`, ①은 `{ project_settings_rev }`.
 */
export type DocumentBasis = Partial<Record<DocumentType, string>> | ProjectSettingsBasis;

/** 03 FR-110 구조 검사 경고 코드. */
export type StructureWarningCode =
  | 'section_missing'
  | 'section_empty'
  | 'min_count'
  | 'max_count'
  | 'format_invalid'
  | 'range_invalid'
  | 'duplicate_entry';

/** `document_versions.structure_warnings` 원소(03 FR-110 `{ code, section, message }`). */
export interface StructureWarning {
  code: StructureWarningCode;
  /** 필수 섹션의 H2 제목(예 "고유명사 사전"). */
  section: string;
  message: string;
}

/** 입력 필터 발견 종류(06 FR-410 L1-b 사전 `kind` + L2 `imitation_request`). */
export type InputFilterFindingKind =
  'real_author' | 'existing_work' | 'existing_character' | 'real_person' | 'imitation_request';

/** 입력 필터 발견 사항(06 FR-410 출력 형식 `details` + 06 FR-402 구간). */
export interface InputFilterFinding {
  /** 프로젝트 입력 필드 이름(`title`·`keywords`·`forbiddenElements`·`ideaMemo`). 지시문이면 없음. */
  field?: string;
  kind: InputFilterFindingKind;
  name: string;
  detector: 'l1_pattern' | 'l1_lexicon' | 'l2_llm';
  patternId?: string;
  lexiconEntryId?: string;
  confidence?: 'high' | 'medium';
  /** 입력 텍스트 안 코드포인트 반열린 구간(06 FR-402). 위치를 못 찾으면 null. */
  span?: { start: number; end: number } | null;
}

/** 입력 필터 결과 출처(06 FR-470 `extra.origin`). */
export type InputFilterOrigin = 'version_input' | 'project_input' | 'copied_from_version';

/**
 * `*.input_filter_result`(06 FR-411, 07 5.6·5.10·5.11·5.16).
 * 입력 필터는 `block`을 내지 않는다(D-82). L2 실패면 `status = 'l2_failed'`, `verdict = 'warn'`.
 */
export interface InputFilterResult {
  verdict: Exclude<CopyrightVerdict, 'block'>;
  status: 'completed' | 'l2_failed';
  findings: InputFilterFinding[];
  model: string | null;
  checkedAt: string;
  origin: InputFilterOrigin;
  /** P-IF를 실행한 작업의 `PROMPT_VERSION`(D-145). L2 실패여도 기록한다. */
  promptVersion: string;
}

// ── 설정 사전 ─────────────────────────────────────────

/** `dictionary_entries.attributes`: ③ 인물 필드명 → 값(07 5.8). */
export type DictionaryAttributes = Record<string, string>;

// ── 회차 ─────────────────────────────────────────────

/** `episodes.reset_reason`(04 FR-270). 다음 비트 승인(TE-06)에서 null이 된다. */
export interface EpisodeResetReason {
  reason: 'basis_changed';
  documents: DocumentType[];
  at: string;
}

/** 비트 1개(04 FR-210). `episode_beats_versions.beats`는 이 배열이다. */
export interface Beat {
  /** 서버가 1..k로 다시 매긴다. */
  index: number;
  title?: string;
  purpose: string;
  characters: string[];
  summary: string;
  location?: string;
  timeHint?: string;
  targetChars?: number;
  /** 떡밥 ID(`F-001` 형식). */
  foreshadowing?: { plant: string[]; resolve: string[] };
}

/** `episode_beats_versions.warnings` 원소(04 FR-210 비치명 경고 4종, AC-210-3 형식). */
export interface BeatWarning {
  code: 'unknown_character' | 'unknown_foreshadowing' | 'dead_character' | 'target_sum_mismatch';
  /** 경고가 걸린 비트. `target_sum_mismatch`처럼 비트 전체에 대한 경고면 null. */
  beatIndex: number | null;
  /** 문제가 된 인물 이름·떡밥 ID. 없으면 null. */
  value: string | null;
}

/**
 * `episode_beats_versions.basis_snapshot`·`episode_versions.basis_snapshot`(07 5.10·5.11).
 * 문서 6종의 승인 버전 ID와 근거 `StoryState`의 as_of(0 = 파생 초기 상태).
 */
export interface EpisodeBasisSnapshot {
  documents: Record<DocumentType, string>;
  storyStateAsOf: number;
}

export type BeatsBasisSnapshot = EpisodeBasisSnapshot;

/** `episode_versions.length_result`(04 FR-231). */
export interface LengthResult {
  charCount: number;
  targetMin: number;
  targetMax: number;
  tolerance: number;
  allowedMin: number;
  allowedMax: number;
  status: 'within' | 'below' | 'above';
  inTarget: boolean;
  /** `within`이면 0. */
  deltaToAllowed: number;
  segmentCharCounts: number[];
  adjustmentFailed: boolean;
}

/** 맥락 명세 항목 1개(04 FR-221). */
export interface ContextManifestItem {
  /** FR-221 표 항목 번호 1..12. */
  item: number;
  source: 'document' | 'episode' | 'summary' | 'story_state' | 'project' | 'dictionary';
  /** 예 `characters@v4#이서준`, `episode:11@v3`, `story_state:as_of=11`. */
  ref: string;
  chars: number;
  truncated: boolean;
}

/** `episode_versions.context_manifest`(04 FR-221). */
export interface ContextManifest {
  items: ContextManifestItem[];
  /** 적용한 축소 단계 번호(1..6). */
  reductions: number[];
  inputTokens: number;
}

/** 분량 재조정 시도 1회(04 FR-232). */
export interface LengthAdjustmentAttempt {
  attempt: number;
  direction: 'expand' | 'shrink';
  before: number;
  after: number;
  status: LengthResult['status'];
}

/** `episode_versions.length_adjustments`(04 FR-232). 시도가 없으면 `attempts = []`. */
export interface LengthAdjustments {
  initialCharCount: number;
  attempts: LengthAdjustmentAttempt[];
}

/** 04 FR-233 일관성 검사 코드값 11종. */
export type ConsistencyCode =
  | 'setting_conflict'
  | 'character_trait_conflict'
  | 'dead_character'
  | 'location_conflict'
  | 'timeline_conflict'
  | 'injury_conflict'
  | 'relationship_conflict'
  | 'knowledge_conflict'
  | 'foreshadowing_error'
  | 'forbidden_element'
  | 'style_deviation';

export type ConsistencySeverity = 'high' | 'medium' | 'low';

/** `foreshadowing_error`의 세부 유형(04 FR-233). */
export type ForeshadowingErrorSubtype =
  'missing_resolution' | 'unplanted_resolution' | 'already_resolved' | 'missing_plant';

/** `consistency_check_results.findings` 원소(04 FR-234 필드 그대로). */
export interface ConsistencyFinding {
  /** 결과 안에서 `C-01`부터. */
  id: string;
  code: ConsistencyCode;
  /** `foreshadowing_error`만 사용. */
  subtype: ForeshadowingErrorSubtype | null;
  severity: ConsistencySeverity;
  beatIndex: number | null;
  /** 본문 코드포인트 오프셋. 위치를 특정할 수 없으면 둘 다 null. */
  start: number | null;
  end: number | null;
  excerpt: string;
  evidence: {
    source: 'document' | 'story_state' | 'episode' | 'project';
    ref: string;
    quote: string;
  };
  message: string;
  suggestion: string | null;
  deterministic: boolean;
}

// ── 상태 기록 ─────────────────────────────────────────

export type StoryCharacterStatus = 'alive' | 'dead' | 'missing' | 'unknown';
export type StoryFactCategory = 'world' | 'plot' | 'character' | 'secret';

/** `stateDelta.characters` 원소(04 FR-252). null 필드는 "변화 없음"이다. */
export interface StateDeltaCharacter {
  name: string;
  dictionaryEntryId: string | null;
  isNew: boolean;
  status: StoryCharacterStatus | null;
  location: string | null;
  injuries: { added: string[]; healed: string[] };
  condition: string | null;
  relationships: { with: string; label: string; change: string }[];
  evidenceExcerpt: string;
}

/** `stateDelta.facts` 원소(04 FR-252). `add`면 `factId = null`(FR-253이 부여). */
export interface StateDeltaFact {
  op: 'add' | 'update';
  factId: string | null;
  statement: string;
  category: StoryFactCategory;
  /** `"reader"`는 독자에게 공개됨을 뜻한다. */
  knownBy: string[];
}

/** `stateDelta.foreshadowing` 원소(04 FR-252). */
export interface StateDeltaForeshadowing {
  id: string;
  op: 'planted' | 'hinted' | 'resolved';
  note: string;
}

/** `stateDelta.newTerms` 원소(04 FR-252). */
export interface StateDeltaNewTerm {
  name: string;
  kind: DictionaryEntryKind;
  description: string;
}

/** `episode_summaries.state_delta`(04 FR-252, 직렬화 20,000자 이하). */
export interface StateDelta {
  characters: StateDeltaCharacter[];
  facts: StateDeltaFact[];
  foreshadowing: StateDeltaForeshadowing[];
  newTerms: StateDeltaNewTerm[];
  timeline: { inStoryTime: string | null; elapsed: string | null };
}

/** `story_states.characters` 원소(04 FR-253). `role`의 `other`는 delta로 새로 생긴 인물이다. */
export interface StoryCharacter {
  name: string;
  dictionaryEntryId: string | null;
  aliases: string[];
  role: 'main' | 'supporting' | 'other';
  status: StoryCharacterStatus;
  location: string | null;
  injuries: string[];
  condition: string | null;
  relationships: { with: string; label: string; sinceEpisode: number }[];
  firstAppearedEpisode: number | null;
  lastAppearedEpisode: number | null;
  statusChangedEpisode: number | null;
}

/** `story_states.facts` 원소(04 FR-253). */
export interface StoryFact {
  /** `K-001`부터(999 초과 시 4자리). */
  factId: string;
  statement: string;
  category: StoryFactCategory;
  knownBy: string[];
  revealedEpisode: number;
  updatedEpisode: number | null;
}

/** `story_states.foreshadowing` 원소(04 FR-253). 실제 처리 상태만 저장한다(D-67). */
export interface StoryForeshadowing {
  id: string;
  status: 'planned' | 'planted' | 'resolved';
  plantedEpisode: number | null;
  resolvedEpisode: number | null;
  hints: { episode: number; note: string }[];
}

/** `story_states.timeline`(07 5.15). 비어 있으면 `{}`다. */
export interface StoryTimeline {
  inStoryTime?: string | null;
  lastElapsed?: string | null;
}

// ── 회차 조정 ─────────────────────────────────────────

/** 회차 번호 닫힌 구간(05 FR-322 `{from,to}`). */
export interface EpisodeRange {
  from: number;
  to: number;
}

/** 조정 근거·되돌리기 기준 버전(05 FR-350 `basis`·`revertBasis`). */
export interface PlanRevisionBasis {
  arcStructureVersionId: string;
  episodeOutlineVersionId: string;
}

/** 미회수 떡밥 영향 분류(05 FR-321). `in_range` 말고는 줄이기 조정안에서 처리가 필수다. */
export type ForeshadowingImpact =
  'resolve_out_of_range' | 'plant_out_of_range' | 'no_room' | 'in_range';

/** 미회수 떡밥 1개(05 FR-321 `{ id, content, plantEpisode, resolveEpisode, status, actualPlantEpisode, impact }`). */
export interface UnresolvedForeshadowing {
  id: string;
  content: string;
  /** ④ 떡밥 목록의 예정 회차. 칸이 `미회수`·빈칸이면 null. */
  plantEpisode: number | null;
  resolveEpisode: number | null;
  /** 04 FR-261 현황 중 `resolved`·`orphaned`가 아닌 값. */
  status: 'planned' | 'planted' | 'overdue_plant' | 'overdue_resolve';
  /** `StoryState`에서 실제로 심은 회차. 아직 안 심었으면 null. */
  actualPlantEpisode: number | null;
  impact: ForeshadowingImpact;
}

/** 아크 변화(05 FR-322 `arcs[].change`). */
export type PlanRevisionArcChange =
  'unchanged_locked' | 'unchanged' | 'extended' | 'shortened' | 'merged' | 'removed' | 'added';

/** 조정안 아크 1개(05 FR-322). `removed`는 `after = null`, `added`는 `before = null`. */
export interface PlanRevisionArc {
  arc: number;
  name: string;
  before: EpisodeRange | null;
  after: EpisodeRange | null;
  change: PlanRevisionArcChange;
  goal?: string;
  /** `merged`면 합쳐진 아크 번호를 적는다. */
  note?: string;
}

/** 떡밥 처리 방법(05 FR-322, D-77). */
export type ForeshadowingAction = 'reschedule' | 'merge' | 'drop' | 'leave_unresolved';

/** 조정안 떡밥 처리 1개(05 FR-322). 필수 값은 `action`별 검증 규칙이 정한다. */
export interface ForeshadowingActionItem {
  id: string;
  action: ForeshadowingAction;
  plantEpisode?: number;
  resolveEpisode?: number;
  mergeWith?: string;
  note?: string;
}

/** `PlanRevisionOption`(05 FR-322, 늘리기 1안·압축안 공통). */
export interface PlanRevisionOption {
  /** `opt-1`~`opt-3`. 워커가 부여한다. */
  id: string;
  title: string;
  summary: string;
  arcs: PlanRevisionArc[];
  removedEvents: { arc: number; text: string; episode: number }[];
  movedEvents: { text: string; fromEpisode: number; toEpisode: number }[];
  addedEvents: { arc: number; text: string; episode: number }[];
  foreshadowingActions: ForeshadowingActionItem[];
  /** 새 떡밥 제안(05 FR-311, 0~10개). ID는 ④ 재구성 때 부여한다. */
  addedForeshadowing: { content: string; plantEpisode: number; resolveEpisode: number }[];
  endingImpact: string;
  pros: string[];
  cons: string[];
}

/** `plan_revisions.diff`(05 FR-350 `PlanRevisionDiff`). */
export interface PlanRevisionDiff {
  source: 'ai' | 'revert';
  kind: PlanRevisionKind;
  oldTotal: number;
  newTotal: number;
  lockedCount: number;
  /** 남은 구간. 빈 구간(N = L)이면 null. */
  remainingRange: EpisodeRange | null;
  unresolvedForeshadowing: UnresolvedForeshadowing[];
  /** 되돌리기는 `[]`. */
  options: PlanRevisionOption[];
  /** 되돌리기만 값이 있다(되돌릴 조정의 `basis`). */
  revertBasis: PlanRevisionBasis | null;
}

/** `plan_revisions.failure`(05 FR-330 `{ code, message }`, 08 6.3 작업 오류 코드). */
export interface PlanRevisionFailure {
  code: string;
  message: string;
}

// ── 저작권 ───────────────────────────────────────────

/** `copyright_reports.authorship`(06 FR-470·FR-490, D-14). 프로젝트 입력 보고서는 컬럼이 null이다. */
export interface CopyrightAuthorship {
  createdBy: CreatedBy;
  source: DocumentVersionSource | EpisodeVersionSource;
  /** `source = revert`일 때 원본 버전 ID(03 FR-126 `revertedFromVersionId`). */
  revertedFrom: string | null;
}

/** 항목 결과 1개(06 FR-470 `items[]`). */
export interface CopyrightItemResult<C extends CopyrightItemCode = CopyrightItemCode> {
  itemCode: C;
  /** FR-401 적용 매트릭스. */
  applicable: boolean;
  /** 비적용이면 null. */
  verdict: CopyrightVerdict | null;
  /** 한 줄 요약(≤200자). */
  summary: string;
  startedAt: string | null;
  completedAt: string | null;
  /** LLM 없는 항목은 null. */
  model: string | null;
  /** 항목별 부가 정보(`proper_noun` `checkedNames`·`notSearched`, `input_filter` `origin` 등). 그 밖은 `{}`. */
  extra: Record<string, unknown>;
}

/** 항목 코드 튜플 → 같은 순서의 항목 결과 튜플. */
type ItemResultsInOrder<T extends readonly CopyrightItemCode[]> = {
  -readonly [K in keyof T]: T[K] extends CopyrightItemCode ? CopyrightItemResult<T[K]> : never;
};

/** `copyright_reports.items`: 6개, `COPYRIGHT_ITEM_CODES` 순서 고정(AC-470-2). */
export type CopyrightReportItems = ItemResultsInOrder<typeof COPYRIGHT_ITEM_CODES>;

/** `copyright_reports.engine`(06 FR-470 "모델 버전"). */
export interface CopyrightEngine {
  /** git SHA. */
  appVersion: string;
  models: {
    itemCode: CopyrightItemCode;
    /** 실제 응답 모델 ID(`LlmResult.model`, AC-470-3). */
    model: string;
    calls: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  /** 항목 코드 → 프롬프트 버전, `genreTemplate` → 장르 템플릿 version(예 `romance_fantasy@1`). */
  promptVersions: Partial<Record<CopyrightItemCode, string>> & { genreTemplate?: string };
  webSearch: { provider: string; toolVersion: string };
  embedding: { provider: string; model: string };
  lexiconVersion: string;
  normalizerVersion: string;
}

/** `copyright_reports.settings_snapshot`(06 FR-470, 작업 등록 시 고정 06 FR-402). */
export interface CopyrightSettingsSnapshot {
  textWarnChars: number;
  textBlockChars: number;
  properNounMaxSearch: number;
  searchCacheDays: number;
  selfSimilarityMin: number;
  llmChunkChars: number;
}

/** `copyright_reports.corpus_snapshot`(06 FR-470 텍스트 유사도 비교 규모). */
export interface CorpusSnapshot {
  documents: number;
  episodes: number;
  shingleRows: number;
  /** 색인 반영 시각. 색인이 비어 있으면 null. */
  indexedUntil: string | null;
}

/**
 * `copyright_reports.external_plagiarism`(06 FR-492, 01 6.2 `PlagiarismResult`).
 * MVP는 기본값 `{ status: 'not_checked', provider: 'none' }`만 쓴다.
 */
export type ExternalPlagiarism =
  | { status: 'not_checked'; provider: string }
  | {
      status: 'checked';
      provider: string;
      matches: { start: number; end: number; source: string; score: number }[];
    };

/** 비교 대상 출처 종류(06 FR-470). 2단계 외부 표절 검사는 `external`을 더한다(06 FR-492). */
export type ComparisonSourceType = 'web' | 'llm_knowledge' | 'self_corpus' | 'lexicon';

/** `copyright_findings.comparison`(06 FR-470, 07 5.19). */
export interface FindingComparison {
  sourceType: ComparisonSourceType;
  title: string;
  creator?: string;
  medium?: string;
  year?: number;
  url?: string;
  /** ≤300자. */
  snippet?: string;
  /** 자체 생성물 출처(`self_corpus`). */
  sourceRef?: { projectId: string; versionId: string; span?: { start: number; end: number } };
}

/** `copyright_findings.details`: 항목별 구조화 필드(06 FR-410·421·430·441·450·451 출력 형식). 기본값 `{}`. */
export type FindingDetails = Record<string, unknown>;

/** `proper_noun_search_cache.results` 원소(01 6.2 `WebSearchHit`). */
export interface WebSearchHit {
  title: string;
  url: string;
  snippet: string;
  pageAge?: string | null;
}

// ── 작업 ─────────────────────────────────────────────

/** 작업 단계 코드값(08 5.4 표의 합집합). */
export type JobStage =
  | 'preparing'
  | 'input_filter'
  | 'generating'
  | 'validating'
  | 'length_adjusting'
  | 'checking'
  | 'aggregating'
  | 'summarizing'
  | 'merging'
  | 'indexing'
  | 'verifying_chain'
  | 'collecting'
  | 'writing'
  | 'saving';

/** `jobs.progress`: 마지막 진행(07 5.24, 08 5.3 `JobProgress`, 09 6.1). */
export interface JobProgress {
  stage: JobStage;
  /** 계산할 수 없는 단계는 null. */
  percent: number | null;
  done?: number;
  total?: number;
  outputChars?: number;
  /** 저작권 검사 진행 항목. */
  item?: CopyrightItemCode;
}

/** 성공 결과 경고(08 5.3 `JobSucceeded.result.warning`). */
export type JobResultWarning =
  'basis_outdated' | 'blocked_content_unchanged' | 'length_out_of_range' | 'outline_missing';

/** `jobs.result`(07 5.24). */
export interface JobResult {
  versionId?: string;
  reportId?: string;
  /** 저작권 검사 판정(09 1.6 J5). */
  verdict?: CopyrightVerdict;
  warning?: JobResultWarning;
  genreTemplateVersion?: string;
  promptVersion?: string;
  /** J10·J11 대체된 버전은 저장 없이 성공(09 1.11). */
  skipped?: 'superseded';
  /** J10·J11 저장한 색인 행 수(청크 수). */
  indexedRows?: number;
  /** J5 텍스트 유사도 색인 대기(120초) 뒤에도 활성이던 J10 소스 버전 ID(09 3.4, D-129). */
  corpusPendingSourceIds?: string[];
  /** LLM 출력 AI 메모(최대 5개, 호출 순 병합, 없으면 `[]`, 10 1.4.3, D-137). */
  notes: string[];
}

/** 저작권 검사 실패 원인 분류(06 FR-402). */
export type JobErrorCause =
  'search_failed' | 'llm_failed' | 'llm_output_invalid' | 'timeout' | 'canceled';

/**
 * `jobs.error`(07 5.24 `{ code, message, item?, cause? }`).
 * `code`는 08 6.3 작업 오류 코드다. 타입 좁히기는 T-109(`JobErrorCode`)가 한다.
 */
export interface JobError {
  code: string;
  message: string;
  /** 실패한 저작권 검사 항목(06 FR-402). */
  item?: CopyrightItemCode;
  cause?: JobErrorCause;
}

/** 모델별 LLM 사용량(09 11.2 `byModel` 값). */
export interface JobUsageByModel {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  webSearchRequests: number;
  /** 장문 단가 구간(Haiku 요청 입력 합 > 100K) 호출분. 위 토큰 합에 이미 포함된 부분집합이다(D-394). */
  longContext?: JobUsageLongContext;
}

/** `JobUsageByModel.longContext`: 장문 단가를 적용할 호출의 토큰 합(09 11.2, D-394). */
export interface JobUsageLongContext {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
}

/** `jobs.usage`: 작업 단위 LLM 사용량(09 11.2, D-126). */
export interface JobUsage {
  calls: number;
  /** 캐시되지 않은 입력만. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  /** `cacheWrite5mTokens + cacheWrite1hTokens`. */
  cacheWriteTokens: number;
  cacheWrite5mTokens: number;
  cacheWrite1hTokens: number;
  webSearchRequests: number;
  models: string[];
  byModel: Record<string, JobUsageByModel>;
  /** 가격표에 없는 모델이 있으면 null. */
  costEstimateUsd: number | null;
  pricingVersion: string;
}

// ── 검토 기록 내보내기 ─────────────────────────────────

/** `review_log_exports.filters`(06 FR-480, 08 C-01 쿼리와 같은 필드). 기본값 `{}`. */
export interface ReviewLogExportFilters {
  targetType?: CopyrightTargetType;
  docTypes?: DocumentType[];
  episodeFrom?: number;
  episodeTo?: number;
  verdicts?: CopyrightVerdict[];
  /** `YYYY-MM-DD`(KST). */
  from?: string;
  to?: string;
  approvedOnly?: boolean;
  warnApprovedOnly?: boolean;
}

/** `review_log_exports.counts`(06 FR-481 매니페스트 `counts`). */
export interface ReviewLogExportCounts {
  reports: number;
  findings: number;
  approvals: number;
  planRevisions: number;
  versions: number;
}
