import 'server-only';

// episode 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export {
  // document의 같은 개념과 구분되도록 모듈 밖 이름에 EPISODE를 붙인다.
  ALLOWED_STATUSES as EPISODE_ALLOWED_STATUSES,
  isEpisodeEventAllowed,
  MAX_EPISODE_BODY_CHARS,
  planEpisodeRows,
  TERMINAL_EPISODE_STATUSES,
  transitionEpisode,
  USER_EVENT_TYPES as USER_EPISODE_EVENT_TYPES,
  type EpisodeEffect,
  type EpisodeEvent,
  type EpisodeEventType,
  type EpisodeGenerationMode,
  type EpisodeGuardContext,
  type EpisodeStateSnapshot,
  type EpisodeTransition,
  type EpisodeTransitionResult,
} from './state-machine';
export {
  beatViolations,
  checkBeatsGuard,
  MAX_BEATS,
  MIN_BEATS,
  type BeatRequiredField,
  type BeatViolation,
} from './beats-guard';
export { loadEpisodeTextSource, type EpisodeTextSource } from './text-source';
export {
  computeEpisodeActions,
  EPISODE_ACTIONS,
  episodeDisabledMessage,
  episodeNextActionOf,
  type EpisodeAction,
  type EpisodeActions,
  type EpisodeActionsInput,
  type EpisodeNextAction,
  type EpisodeNextActionInput,
  type StoryStateRetryInput,
} from './editor-actions';
export {
  countOverdueForeshadowing,
  foreshadowingStatusOf,
  type ForeshadowingStatus,
  type PlannedForeshadowing,
} from './foreshadowing-status';
export {
  buildEpisodeList,
  defaultPageOf,
  EPISODE_PAGE_SIZE,
  focusNumberOf,
  getEpisodeEditor,
  getEpisodeList,
  loadEpisodeEditor,
  type ConsistencyResult,
  type EpisodeEditorData,
  type EpisodeList,
  type EpisodeListFilter,
  type EpisodeListQuery,
  type EpisodeListSummary,
  type EpisodeLookup,
  type EpisodeQueryProject,
  type EpisodeRow,
} from './query';
