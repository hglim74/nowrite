// 문서 보드 표시 규칙(11 5.3·2.4·6.4·6.11, 03 FR-141·142·150·151). React 없이 순수 함수로 두어 단위 테스트한다.
// 입력 모양은 08 3.2 `Project`·3.3 `DocumentSummary`에서 보드가 읽는 부분만 둔다(lib-pure 규칙, D-353).
import { type BannerInputFilter, showsInputFilterBanner } from './input-filter';
import { type DocumentStatus } from './labels';
import {
  DOCUMENT_TYPE_CODES,
  type DocumentTypeCode,
  DOCUMENT_TYPE_NAMES,
  documentQuotedName,
  subjectParticle,
} from './version-labels';

export type DocumentNextAction =
  | 'generate'
  | 'continue_edit'
  | 'submit'
  | 'wait_check'
  | 'review'
  | 'resolve_block'
  | 'resolve_stale'
  | 'none';

export type StaleReasonCode = 'upstream_changed' | 'project_settings_changed' | 'plan_revision';

export interface BoardStaleInfo {
  reason: StaleReasonCode;
  source:
    | { kind: 'document'; docType: DocumentTypeCode }
    | { kind: 'plan_revision'; revisionId: string }
    | { kind: 'project_settings'; settingsRev: number };
  reconfirmAllowed: boolean;
}

export interface BoardJob {
  id: string;
  type: string;
  status: string;
  createdAt: string;
  startedAt: string | null;
  cancelRequested: boolean;
  mode: string | null;
}

export interface BoardDocument {
  id: string;
  type: DocumentTypeCode;
  status: DocumentStatus;
  currentVersionNo: number | null;
  approvedVersionNo: number | null;
  verdict: string;
  stale: BoardStaleInfo | null;
  activeJob: BoardJob | null;
  dependencies: { type: DocumentTypeCode; status: DocumentStatus }[];
  structureWarningCount: number;
  nextAction: DocumentNextAction;
  updatedAt: string;
}

export interface BoardWritingGate {
  open: boolean;
  blockingDocuments: { type: DocumentTypeCode; status: DocumentStatus; staleReason?: string }[];
}

export interface BoardProject {
  archivedAt: string | null;
  lockedCount: number;
  totalEpisodes: number;
  activePlanRevision: { id: string; status: 'generating' | 'proposed'; newTotal: number } | null;
  writingGate: BoardWritingGate;
  documents: BoardDocument[];
  inputFilter: BannerInputFilter;
}

export const DOCUMENT_COUNT = DOCUMENT_TYPE_CODES.length;

// "②"처럼 원문자 번호만(11 1.2)
export const documentMark = (type: DocumentTypeCode): string =>
  DOCUMENT_TYPE_NAMES[type].split(' ')[0] ?? '';

export const approvedCount = (documents: readonly BoardDocument[]): number =>
  documents.filter((doc) => doc.status === 'approved').length;

// 카드 버전 줄(11 5.3 표시 데이터)
export const versionLine = (doc: Pick<BoardDocument, 'currentVersionNo' | 'approvedVersionNo'>) => {
  if (doc.currentVersionNo === null) return '버전 없음';
  const current = `v${String(doc.currentVersionNo)}`;
  return doc.approvedVersionNo === null
    ? current
    : `${current} · 승인본 v${String(doc.approvedVersionNo)}`;
};

// 11 6.4 보드 카드 한 줄. plan_revision의 이전·이후 총 회차는 P-03에 없어 숫자 없이 적는다(D-732).
export const staleLine = (stale: BoardStaleInfo): string => {
  switch (stale.source.kind) {
    case 'document': {
      const { docType } = stale.source;
      return `${documentQuotedName(docType)}${subjectParticle(DOCUMENT_TYPE_NAMES[docType])} 새 내용으로 승인됨`;
    }
    case 'project_settings':
      return '프로젝트 설정이 바뀜';
    case 'plan_revision':
      return '총 회차 조정';
  }
};

export type CardAction =
  | { kind: 'generate'; label: 'AI 생성' }
  | { kind: 'submit'; label: '검토 요청' }
  | { kind: 'wait'; label: '진행 중…'; jobId: string | null; cancelRequested: boolean }
  | { kind: 'open'; label: string }
  | { kind: 'blocked'; label: string };

const OPEN_LABELS: Record<
  Exclude<DocumentNextAction, 'generate' | 'submit' | 'wait_check'>,
  string
> = {
  continue_edit: '이어서 편집',
  review: '검토·승인',
  resolve_block: '수정하기',
  resolve_stale: '재검토',
  none: '열기',
};

const unapprovedDependencies = (doc: BoardDocument): DocumentTypeCode[] =>
  doc.dependencies.filter((dep) => dep.status !== 'approved').map((dep) => dep.type);

// 03 FR-150 다음 행동 표(첫 번째로 맞는 조건). 서버 `nextAction`에 없는 "② 승인 후 가능"은 `dependencies`로 만든다.
// 보관 프로젝트는 "열기"만 둔다(11 5.3 권한 ①).
export const cardAction = (doc: BoardDocument, archived: boolean): CardAction => {
  if (archived) return { kind: 'open', label: '열기' };
  if (doc.nextAction === 'wait_check') {
    return {
      kind: 'wait',
      label: '진행 중…',
      jobId: doc.activeJob?.id ?? null,
      cancelRequested: doc.activeJob?.cancelRequested ?? false,
    };
  }
  const waiting = unapprovedDependencies(doc);
  if (waiting.length > 0 && doc.currentVersionNo === null) {
    return { kind: 'blocked', label: `${waiting.map(documentMark).join('')} 승인 후 가능` };
  }
  switch (doc.nextAction) {
    case 'generate':
      return { kind: 'generate', label: 'AI 생성' };
    case 'submit':
      return { kind: 'submit', label: '검토 요청' };
    default:
      return { kind: 'open', label: OPEN_LABELS[doc.nextAction] };
  }
};

// 03 FR-142 해소 순서 안내. `stale`·비승인 카드에만 붙인다. 위상 순서는 ①~⑥ 순서와 같다(02 2.3).
export const resolutionHint = (
  doc: BoardDocument,
): { ready: true; text: string } | { ready: false; text: string } | null => {
  if (doc.status === 'approved') return null;
  if (doc.status !== 'stale' && doc.currentVersionNo === null) return null;
  const waiting = unapprovedDependencies(doc);
  const first = DOCUMENT_TYPE_CODES.find((type) => waiting.includes(type));
  if (first === undefined) return { ready: true, text: '지금 처리할 수 있음' };
  return { ready: false, text: `${documentMark(first)} 해소 후 처리할 수 있습니다` };
};

// 11 6.11 작업 라벨. 색인 작업은 표시하지 않는다(null).
const JOB_LABELS: Record<string, string> = {
  document_generation: 'AI 생성 중',
  beat_generation: '비트 생성 중',
  episode_generation: '본문 생성 중',
  copyright_check: '저작권 검사 중',
  consistency_check: '일관성 검사 중',
  plan_revision: '조정안 작성 중',
  input_filter: '입력 확인 중',
  episode_summary: '회차 요약 중',
  state_extraction: '상태 기록 갱신 중',
  review_log_export: '내보내기 파일 생성 중',
};

export const jobLabel = (job: Pick<BoardJob, 'type' | 'mode'>): string | null => {
  if (job.type === 'document_generation' && job.mode === 'revise') return 'AI 수정 중';
  return Object.hasOwn(JOB_LABELS, job.type) ? (JOB_LABELS[job.type] ?? null) : null;
};

// 11 1.2 경과 시간: 60초 미만 "18초", 그 이상 "2분 05초"
export const formatElapsed = (fromIso: string, nowMs: number): string => {
  const seconds = Math.max(0, Math.floor((nowMs - new Date(fromIso).getTime()) / 1000));
  if (seconds < 60) return `${String(seconds)}초`;
  return `${String(Math.floor(seconds / 60))}분 ${String(seconds % 60).padStart(2, '0')}초`;
};

// 9.2 compact: "AI 생성 중 · 18초". 시작 전이면 "대기 중".
export const jobProgressLine = (job: BoardJob, nowMs: number): string | null => {
  const label = jobLabel(job);
  if (label === null) return null;
  if (job.startedAt === null) return `${label} · 대기 중`;
  return `${label} · ${formatElapsed(job.startedAt, nowMs)}`;
};

// 03 FR-151 보드 배너 3종. 닫힘 문구는 확정 회차·진행 중 회차 유무로 고른다.
export type GateBanner =
  | { kind: 'open'; text: string }
  | { kind: 'closed'; text: string }
  | { kind: 'paused'; text: string };

const statusShort: Record<DocumentStatus, string> = {
  draft: '초안',
  copyright_check: '저작권 검토 중',
  in_review: '검토 대기',
  approved: '승인됨',
  blocked: '차단됨',
  stale: '재검토 필요',
};

const PAUSED_VERB: Record<DocumentStatus, string> = {
  draft: '수정 중입니다',
  copyright_check: '검토 중입니다',
  in_review: '검토 대기 중입니다',
  approved: '승인되었습니다',
  blocked: '차단되었습니다',
  stale: '재검토가 필요합니다',
};

export const writingGateBanner = (gate: BoardWritingGate, writingStarted: boolean): GateBanner => {
  if (gate.open) return { kind: 'open', text: '집필 게이트 열림 — 회차를 작성할 수 있습니다' };
  const [first, ...rest] = gate.blockingDocuments;
  if (!writingStarted || first === undefined) {
    const remaining = gate.blockingDocuments
      .map((doc) => `${documentMark(doc.type)} ${statusShort[doc.status]}`)
      .join(', ');
    return {
      kind: 'closed',
      text: `기획 문서 6종을 모두 승인하면 회차 작성을 시작할 수 있습니다 (남은 문서: ${remaining})`,
    };
  }
  const mark = documentMark(first.type);
  const others = rest.length > 0 ? ` 외 ${String(rest.length)}개` : '';
  return {
    kind: 'paused',
    text: `집필 일시 정지 — ${mark}${others}가 ${PAUSED_VERB[first.status]}. ${mark}${others}를 다시 승인하면 이어서 작성할 수 있습니다.`,
  };
};

// 11 2.4 배너(S2 열). 순위 7은 S2에 없고, 8(회차 작업 중, T-410)·11(월 예산, T-604)은
// 필요한 값이 P-03에 없거나 다른 작업 범위라 아직 만들지 않는다(D-732). 9(입력 필터)는 T-302가 붙였다.
export type BannerTone = 'gray' | 'info' | 'warn' | 'success';

export type BoardBanner =
  | { id: 'archived'; tone: 'gray' }
  | { id: 'worker'; tone: 'warn' }
  | { id: 'offline'; tone: 'gray' }
  | { id: 'plan-revision-stale'; tone: 'info'; docType: DocumentTypeCode }
  | {
      id: 'plan-revision';
      tone: 'info';
      status: 'generating' | 'proposed';
      revisionId: string;
      text: string;
    }
  | { id: 'gate'; tone: 'info' | 'success'; gate: GateBanner }
  | { id: 'input-filter'; tone: 'warn'; reportId: string | null };

export interface BannerInputs {
  workerMissing: boolean;
  offline: boolean;
  // S2(문서 보드)만 순위 4~6·9를 더한다. 다른 화면 열은 각 화면 작업이 채울 때까지 공통 1~3만 둔다(D-732).
  screen: 'board' | 'other';
}

export const boardBanners = (project: BoardProject, inputs: BannerInputs): BoardBanner[] => {
  const banners: BoardBanner[] = [];
  if (project.archivedAt !== null) banners.push({ id: 'archived', tone: 'gray' });
  if (inputs.workerMissing) banners.push({ id: 'worker', tone: 'warn' });
  if (inputs.offline) banners.push({ id: 'offline', tone: 'gray' });
  if (inputs.screen !== 'board') return banners;
  // 05 FR-340 다음 행동: ④가 stale이면 ④, ④ 승인 뒤 ⑤가 stale이면 ⑤
  const planStale = project.documents.filter(
    (doc) =>
      (doc.type === 'arc_structure' || doc.type === 'episode_outline') &&
      doc.stale?.reason === 'plan_revision',
  );
  const firstPlanStale = planStale[0];
  if (firstPlanStale !== undefined) {
    banners.push({ id: 'plan-revision-stale', tone: 'info', docType: firstPlanStale.type });
  }
  const revision = project.activePlanRevision;
  if (revision !== null) {
    banners.push({
      id: 'plan-revision',
      tone: 'info',
      status: revision.status,
      revisionId: revision.id,
      text:
        revision.status === 'generating'
          ? '총 회차 조정안을 만드는 중입니다'
          : `총 회차 조정안 검토 대기(${String(project.totalEpisodes)}화 → ${String(revision.newTotal)}화)`,
    });
  }
  // 진행 중 회차 수는 P-03에 없어 확정 회차 수로만 "일시 정지"를 가른다(D-732).
  const gate = writingGateBanner(project.writingGate, project.lockedCount >= 1);
  banners.push({ id: 'gate', tone: gate.kind === 'open' ? 'success' : 'info', gate });
  // 순위 9: 최신 project_input 보고서 warn ∧ 숨기지 않음(06 FR-412)
  if (showsInputFilterBanner(project.inputFilter)) {
    banners.push({ id: 'input-filter', tone: 'warn', reportId: project.inputFilter.reportId });
  }
  return banners;
};

// 11 2.3 배너는 최대 3개를 보이고 나머지는 "알림 n개 더"로 접는다.
export const VISIBLE_BANNERS = 3;

// 5.3 빈 상태: 6종 모두 버전이 없으면 ① 카드를 강조한다.
export const isFreshBoard = (documents: readonly BoardDocument[]): boolean =>
  documents.every((doc) => doc.currentVersionNo === null);
