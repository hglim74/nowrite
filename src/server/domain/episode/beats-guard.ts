import 'server-only';

// `G-BEATS` 순수 판정(02 1.4, 04 FR-210·FR-213, D-660). 비트 승인(TE-06)과 비트 저장(T-403)이 같이 쓴다.
import type { Beat } from '@/db/schema/json-types';
import type { GuardFailure } from '@/server/domain/document';

export const MIN_BEATS = 3;
export const MAX_BEATS = 6;

export type BeatRequiredField = 'purpose' | 'characters' | 'summary';

export type BeatViolation =
  | { code: 'count'; actual: number }
  | { code: 'field_empty'; beatIndex: number; field: BeatRequiredField };

const isBlank = (value: string): boolean => value.trim().length === 0;

const isFieldEmpty = (beat: Beat, field: BeatRequiredField): boolean =>
  field === 'characters' ? beat.characters.every(isBlank) : isBlank(beat[field]);

const REQUIRED_FIELDS: readonly BeatRequiredField[] = ['purpose', 'characters', 'summary'];

// 위반 순서: 개수 → 비트 순서(1부터) → 필드(purpose·characters·summary). `characters`는 배열이
// 비었거나 모든 항목이 공백이면 위반이다(D-660).
export const beatViolations = (beats: readonly Beat[]): BeatViolation[] => {
  const violations: BeatViolation[] = [];
  if (beats.length < MIN_BEATS || beats.length > MAX_BEATS) {
    violations.push({ code: 'count', actual: beats.length });
  }
  beats.forEach((beat, i) => {
    for (const field of REQUIRED_FIELDS) {
      if (isFieldEmpty(beat, field)) {
        violations.push({ code: 'field_empty', beatIndex: i + 1, field });
      }
    }
  });
  return violations;
};

// 비트 버전이 없으면(null) 비트 0개로 보고 `count` actual 0을 돌려준다.
export const checkBeatsGuard = (beats: readonly Beat[] | null): GuardFailure | null => {
  const violations = beatViolations(beats ?? []);
  return violations.length === 0 ? null : { code: 'BEATS_INVALID', details: { violations } };
};
