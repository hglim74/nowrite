import 'server-only';

// 저작권 검사 타입(09 12.4, 06 FR-402·FR-470). copyright 모듈은 document·episode를 모르므로(01 3.3 규칙 3)
// 호출자(문서·회차 서비스)가 CopyrightTarget을 만들어 넘긴다.
import type {
  CopyrightAuthorship,
  CopyrightSettingsSnapshot,
  FindingComparison,
  FindingDetails,
  InputFilterResult,
} from '@/db/schema/json-types';
import type {
  CopyrightItemCode,
  CopyrightTargetType,
  CopyrightVerdict,
  DocumentType,
  GenreTemplate,
} from '@/db/schema/enums';

export type SubjectKind = DocumentType | 'episode' | 'project_input';

export type ProjectInputField = 'title' | 'keywords' | 'forbiddenElements' | 'ideaMemo';

// 06 FR-420 대상 종류(D-83). 물품·사건·기타는 검사하지 않는다.
export type ProperNounKind = 'title' | 'person' | 'place' | 'ability' | 'organization';

// 고유명사 후보(06 FR-420 출력). ①②③은 결정적 파싱 결과를 호출자가 넘기고, 그 밖은 P-CR-PN-X로 추출한다.
export interface ProperNounCandidate {
  name: string;
  normalizedName: string;
  kind: ProperNounKind;
  firstSpan: { start: number; end: number } | null;
  source: 'parsed' | 'llm_extracted';
}

// 설정 사전 항목 1개의 이름·별칭(10 5.2.1 `- 이서준 (별칭: 서준)`)
export interface ProperNounDictionaryEntry {
  name: string;
  aliases: string[];
}

// 09 12.4. versionNo·episodeNumber·authorship은 보고서 컬럼(07 5.18)을 채우려고 더했다(D-720).
export interface CopyrightTarget {
  ownerId: string;
  projectId: string;
  targetType: CopyrightTargetType;
  // documentId | episodeId | projectId
  targetId: string;
  // document_versions.id | episode_versions.id | project_settings_revisions.id
  versionId: string;
  versionNo: number;
  subjectKind: SubjectKind;
  // 회차만(보고서 비정규화 컬럼)
  episodeNumber: number | null;
  // 06 FR-403 대상 텍스트. project_input은 ''
  text: string;
  fields?: { name: ProjectInputField; text: string }[];
  // 회차만(구간 좌표 계산)
  segments?: string[];
  contentHash: string;
  // project_input은 null
  authorship: CopyrightAuthorship | null;
  // input_filter 적용 여부(06 FR-401 ※1). revert면 원본 버전의 source를 넘긴다
  versionSource: string | null;
  // 복사 대상. revert면 원본 값
  inputFilterResult: InputFilterResult | null;
  // ①②③ 결정적 파싱 결과, 그 밖은 null → LLM 추출
  properNounSeeds: ProperNounCandidate[] | null;
  // ④⑤⑥·회차 P-CR-PN-X 입력: 프로젝트의 현재 설정 사전 이름·별칭(03 FR-160). 없으면 빈 사전(D-740)
  properNounDictionary?: ProperNounDictionaryEntry[];
  genreTemplate: GenreTemplate;
  genreTemplateVersion: string;
  // 텍스트·임베딩 코퍼스에서 뺄 자기 자신 버전(06 FR-440)
  excludeSourceVersionIds: string[];
  settingsSnapshot: CopyrightSettingsSnapshot;
}

// 항목이 낸 발견 사항 1건. ordinal·unlocated는 보고서 조립(report.ts)이 정한다.
export interface FindingDraft {
  // pass = note
  verdict: CopyrightVerdict;
  // 대상 텍스트 코드포인트 [start, end). 위치를 못 찾으면 null(06 FR-403)
  span: { start: number; end: number } | null;
  segmentIndex?: number | null;
  segmentStart?: number | null;
  segmentEnd?: number | null;
  section?: string | null;
  field?: ProjectInputField | null;
  excerpt?: string | null;
  occurrences?: number;
  // 규칙 ID 포함, 1~1,000자
  evidence: string;
  comparison?: FindingComparison | null;
  details?: FindingDetails;
}

// 항목 1개 실행 결과(06 FR-470 items[] + findings).
export interface ItemRunOutput {
  findings: FindingDraft[];
  // 한 줄 요약(≤200자)
  summary: string;
  // LLM 없는 항목은 null
  model: string | null;
  extra?: Record<string, unknown>;
}

export interface ItemRunContext {
  signal?: AbortSignal;
  now(): Date;
  // 작업 ID(LLM 호출 meta·로그). 작업 밖 실행(단위 테스트)은 생략한다
  jobId?: string;
  // 응답을 받은 LLM 호출 1회(웹 검색 호출 포함). 작업 핸들러가 jobs.usage·engine.models에 합산한다
  onLlmResult?: (itemCode: CopyrightItemCode, result: unknown) => void;
}

// 검사 항목 6종의 공통 인터페이스(D-187). 운영 구현은 T-301~T-306, 테스트용 가짜 항목은 tests/helpers에만 둔다.
export interface CopyrightCheckItem {
  readonly itemCode: CopyrightItemCode;
  run(target: CopyrightTarget, ctx: ItemRunContext): Promise<ItemRunOutput>;
}

// 보고서 조립 입력의 항목 결과(06 FR-460 ItemResult + 실행 결과).
export type ItemOutcome =
  | { itemCode: CopyrightItemCode; applicable: false }
  | {
      itemCode: CopyrightItemCode;
      applicable: true;
      status: 'completed';
      startedAt: Date;
      completedAt: Date;
      output: ItemRunOutput;
    }
  | { itemCode: CopyrightItemCode; applicable: true; status: 'failed' };
