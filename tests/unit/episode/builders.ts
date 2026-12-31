// 회차 상태 머신 테스트 데이터 빌더. 기본값은 가드를 모두 통과하는 "정상" 상황이다.
import type { Beat } from '@/db/schema/json-types';
import type {
  EpisodeEvent,
  EpisodeEventType,
  EpisodeGuardContext,
  EpisodeStateSnapshot,
} from '@/server/domain/episode';

// 기본 12화 `beats_draft`, 비트·본문 버전 있음.
export const makeEpisode = (
  overrides: Partial<EpisodeStateSnapshot> = {},
): EpisodeStateSnapshot => ({
  number: 12,
  status: 'beats_draft',
  preJobStatus: null,
  currentBeatsVersionId: 'bv_current',
  currentVersionId: 'v_current',
  resetReason: null,
  ...overrides,
});

// 필수 필드가 모두 채워진 비트 n개(index 1..n).
export const makeBeats = (n: number): Beat[] =>
  Array.from({ length: n }, (_, i) => ({
    index: i + 1,
    purpose: `비트 ${String(i + 1)} 목적`,
    characters: ['주인공'],
    summary: `비트 ${String(i + 1)} 요약`,
  }));

// 게이트 open, 11화 locked, 요약 있음·as_of 11, 비트 4개 정상, 현재 버전 5,200자,
// 차단 해시 없음, 최신 보고서 pass.
export const makeEpisodeContext = (
  overrides: Partial<EpisodeGuardContext> = {},
): EpisodeGuardContext => ({
  hasActiveJob: false,
  writingGate: { open: true, blockingDocuments: [] },
  previousEpisode: { status: 'locked' },
  storyState: { previousSummaryExists: true, latestAsOfEpisode: 11, summaryFailed: false },
  currentBeats: makeBeats(4),
  currentVersion: { id: 'v_current', charCount: 5_200, contentHash: 'hash_current' },
  blockedContentHashes: [],
  latestReport: { id: 'report_1', verdict: 'pass' },
  ...overrides,
});

// 이벤트 type마다 대표 이벤트 1개(전수 조합 테스트용).
export const SAMPLE_EPISODE_EVENTS: Readonly<Record<EpisodeEventType, EpisodeEvent>> = {
  generate_beats: { type: 'generate_beats' },
  beats_generation_succeeded: { type: 'beats_generation_succeeded' },
  beats_generation_failed: { type: 'beats_generation_failed', canceled: false },
  beats_edited: { type: 'beats_edited' },
  approve_beats: { type: 'approve_beats' },
  start_generation: { type: 'start_generation' },
  regenerate_body: { type: 'regenerate_body', mode: 'full' },
  generation_succeeded: { type: 'generation_succeeded', mode: 'full', matchesBlockedHash: false },
  generation_failed: { type: 'generation_failed', canceled: false },
  checks_completed: { type: 'checks_completed', verdict: 'pass', reportVersionId: 'v_current' },
  check_failed: { type: 'check_failed', canceled: false },
  body_edited: { type: 'body_edited', bodyLength: 5_200 },
  body_reverted: { type: 'body_reverted', versionSegments: 4 },
  submit_check: { type: 'submit_check' },
  reopen_beats: { type: 'reopen_beats' },
  lock: { type: 'lock' },
  document_approved_content_changed: {
    type: 'document_approved_content_changed',
    documents: ['characters'],
  },
  plan_revision_approved: { type: 'plan_revision_approved', planRevisionId: 'pr_1', newTotal: 10 },
};
