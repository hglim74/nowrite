import 'server-only';

// 외부 표절 검사 어댑터 인터페이스(01 6.2, 06 FR-492, D-08, ADR-10). MVP는 `none` 구현만 둔다.
// 2단계 구현은 이 인터페이스를 따르고 PLAGIARISM_PROVIDER만 바꿔 연결한다(06 14.2).
import type { ExternalPlagiarism } from '@/db/schema/json-types';

// 보고서 `externalPlagiarism`(07 5.18)과 같은 형식이다.
export type PlagiarismResult = ExternalPlagiarism;

export interface PlagiarismChecker {
  readonly name: string; // 'none'
  check(text: string, opts: { signal?: AbortSignal }): Promise<PlagiarismResult>;
}
