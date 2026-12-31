// episode 도메인 공개 API(01 3.3 no-cross-module-internals). 모듈 밖에서는 이 파일로만 import한다.
export {
  beatViolations,
  checkBeatsGuard,
  MAX_BEATS,
  MIN_BEATS,
  type BeatRequiredField,
  type BeatViolation,
} from './beats-guard';
