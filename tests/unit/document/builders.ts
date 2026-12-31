// 문서 상태 머신 테스트 데이터 빌더. 기본값은 가드를 모두 통과하는 "정상" 상황이다.
import { DOCUMENT_TYPES, type DocumentStatus, type DocumentType } from '@/db/schema/enums';
import type { DocumentStatusMap } from '@/server/domain/document/dependencies';
import type {
  DocumentEvent,
  DocumentEventType,
  DocumentGuardContext,
  DocumentStateSnapshot,
} from '@/server/domain/document/state-machine';

export const makeSnapshot = (
  overrides: Partial<DocumentStateSnapshot> = {},
): DocumentStateSnapshot => ({
  type: 'characters',
  status: 'draft',
  currentVersionId: 'v_current',
  approvedVersionId: null,
  approvedContentHash: null,
  basis: null,
  checkEntry: null,
  staleReason: null,
  staleSourceDocumentType: null,
  staleSourcePlanRevisionId: null,
  ...overrides,
});

// 지정하지 않은 문서는 approved, 승인 버전 ID는 `v_<type>`.
export const makeDocuments = (
  overrides: Partial<Record<DocumentType, DocumentStatus>> = {},
): DocumentStatusMap =>
  Object.fromEntries(
    DOCUMENT_TYPES.map((type) => {
      const status = overrides[type] ?? 'approved';
      return [type, { status, approvedVersionId: `v_${type}` }];
    }),
  ) as Record<DocumentType, { status: DocumentStatus; approvedVersionId: string | null }>;

export const makeContext = (
  overrides: Partial<DocumentGuardContext> = {},
): DocumentGuardContext => ({
  hasActiveJob: false,
  hasRunningEpisodeJob: false,
  documents: makeDocuments(),
  projectSettingsRev: 1,
  currentVersion: { id: 'v_current', charCount: 100, contentHash: 'hash_current' },
  blockedContentHashes: [],
  latestReport: null,
  ...overrides,
});

// 이벤트 type마다 대표 이벤트 1개(전수 조합 테스트용).
export const SAMPLE_EVENTS: Readonly<Record<DocumentEventType, DocumentEvent>> = {
  generate_requested: { type: 'generate_requested', mode: 'generate' },
  generation_succeeded: {
    type: 'generation_succeeded',
    mode: 'generate',
    basis: { project_brief: 'v_project_brief', worldbuilding: 'v_worldbuilding' },
    basisFresh: true,
    matchesBlockedHash: false,
  },
  generation_failed: { type: 'generation_failed', canceled: false },
  human_edit_saved: { type: 'human_edit_saved', charCount: 100 },
  reverted: { type: 'reverted', charCount: 100 },
  submit: { type: 'submit' },
  reconfirm: { type: 'reconfirm' },
  check_completed: { type: 'check_completed', verdict: 'pass', reportVersionId: 'v_current' },
  check_failed: { type: 'check_failed', canceled: false },
  approve: { type: 'approve' },
  request_changes: { type: 'request_changes' },
  upstream_approved_changed: { type: 'upstream_approved_changed', source: 'project_brief' },
  project_settings_changed: { type: 'project_settings_changed' },
  plan_revision_approved: { type: 'plan_revision_approved', planRevisionId: 'pr_1' },
};
