// 상태 코드 → 한국어 배지 라벨(11 6장, D-353). 이 골격은 6.1~6.3만 채우고, 6.4~6.9는 해당 화면 작업이 더한다.
// lib-pure 규칙 때문에 `src/db/schema/enums.ts`를 import하지 않고 코드 목록을 여기 둔다. T-101이 pgEnum 값과
// 이 목록이 같은지 테스트로 확인한다. `Loader` 회전(`prefers-reduced-motion`이면 정지)은 배지 컴포넌트가 맡는다.
import {
  Archive,
  Ban,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleX,
  Eye,
  FilePen,
  ListChecks,
  ListTodo,
  Loader,
  Lock,
  PencilLine,
  RefreshCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  TriangleAlert,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export const DOCUMENT_STATUSES = [
  'draft',
  'copyright_check',
  'in_review',
  'approved',
  'blocked',
  'stale',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const EPISODE_STATUSES = [
  'pending',
  'beats_draft',
  'beats_approved',
  'generating',
  'checking',
  'in_review',
  'editing',
  'blocked',
  'locked',
  'discarded',
] as const;
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];

export const PLAN_REVISION_STATUSES = [
  'generating',
  'proposed',
  'approved',
  'rejected',
  'failed',
] as const;
export type PlanRevisionStatus = (typeof PLAN_REVISION_STATUSES)[number];

export const DERIVED_VERDICTS = ['not_checked', 'checking', 'pass', 'warn', 'block'] as const;
export type DerivedVerdict = (typeof DERIVED_VERDICTS)[number];

export interface StatusLabel {
  label: string;
  className: string;
  icon: LucideIcon;
  strike?: boolean;
}

// 색 토큰(11 6.1). 6.2·6.3에서 색 이름만 적힌 칸은 같은 클래스를 쓴다.
const TONE = {
  gray: 'bg-slate-100 text-slate-700',
  sky: 'bg-sky-100 text-sky-800',
  blue: 'bg-blue-100 text-blue-800',
  amber: 'bg-amber-100 text-amber-900',
  green: 'bg-emerald-100 text-emerald-800',
  red: 'bg-red-100 text-red-800',
  orange: 'bg-orange-100 text-orange-900',
} as const;

export const UNKNOWN_LABEL: StatusLabel = {
  label: '알 수 없음',
  className: TONE.gray,
  icon: CircleHelp,
};

export const DOCUMENT_STATUS_LABELS: Record<DocumentStatus, StatusLabel> = {
  draft: { label: '초안', className: TONE.gray, icon: FilePen },
  copyright_check: { label: '저작권 검토 중', className: TONE.blue, icon: Loader },
  in_review: { label: '검토 대기', className: TONE.amber, icon: Eye },
  approved: { label: '승인됨', className: TONE.green, icon: CircleCheck },
  blocked: { label: '차단됨', className: TONE.red, icon: Ban },
  stale: { label: '재검토 필요', className: TONE.orange, icon: RefreshCcw },
};

export const EPISODE_STATUS_LABELS: Record<EpisodeStatus, StatusLabel> = {
  pending: { label: '대기', className: TONE.gray, icon: Circle },
  beats_draft: { label: '비트 작성 중', className: TONE.gray, icon: ListTodo },
  beats_approved: { label: '본문 생성 대기', className: TONE.sky, icon: ListChecks },
  generating: { label: '본문 생성 중', className: TONE.blue, icon: Loader },
  checking: { label: '자동 검사 중', className: TONE.blue, icon: ScanSearch },
  in_review: { label: '검토 대기', className: TONE.amber, icon: Eye },
  editing: { label: '재검사 필요', className: TONE.orange, icon: PencilLine },
  blocked: { label: '차단됨', className: TONE.red, icon: Ban },
  locked: { label: '확정', className: TONE.green, icon: Lock },
  discarded: { label: '폐기', className: TONE.gray, icon: Archive, strike: true },
};

export const PLAN_REVISION_STATUS_LABELS: Record<PlanRevisionStatus, StatusLabel> = {
  generating: { label: '작성 중', className: TONE.blue, icon: Loader },
  proposed: { label: '승인 대기', className: TONE.amber, icon: Eye },
  approved: { label: '승인됨', className: TONE.green, icon: CircleCheck },
  rejected: { label: '거절됨', className: TONE.gray, icon: CircleX },
  failed: { label: '실패', className: TONE.red, icon: TriangleAlert },
};

export const DERIVED_VERDICT_LABELS: Record<DerivedVerdict, StatusLabel> = {
  not_checked: { label: '미검사', className: TONE.gray, icon: CircleDashed },
  checking: { label: '검사 중', className: TONE.blue, icon: Loader },
  pass: { label: '통과', className: TONE.green, icon: ShieldCheck },
  warn: { label: '경고', className: TONE.amber, icon: ShieldAlert },
  block: { label: '차단', className: TONE.red, icon: ShieldX },
};

// 서버 값이 확장돼도 원본 코드값을 화면에 내보내지 않는다(11 1.2). Object.hasOwn으로 `toString` 같은
// 프로토타입 키를 막는다.
const lookup = <Code extends string>(
  table: Record<Code, StatusLabel>,
  code: string,
): StatusLabel => (Object.hasOwn(table, code) ? table[code as Code] : UNKNOWN_LABEL);

export const documentStatusLabel = (code: DocumentStatus | (string & {})): StatusLabel =>
  lookup(DOCUMENT_STATUS_LABELS, code);

export const episodeStatusLabel = (code: EpisodeStatus | (string & {})): StatusLabel =>
  lookup(EPISODE_STATUS_LABELS, code);

export const planRevisionStatusLabel = (code: PlanRevisionStatus | (string & {})): StatusLabel =>
  lookup(PLAN_REVISION_STATUS_LABELS, code);

export const derivedVerdictLabel = (code: DerivedVerdict | (string & {})): StatusLabel =>
  lookup(DERIVED_VERDICT_LABELS, code);
