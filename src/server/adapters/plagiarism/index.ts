import 'server-only';

// 외부 표절 검사 어댑터 진입점(01 6.3, 06 FR-492). PLAGIARISM_PROVIDER로 구현을 고른다. MVP 허용 값은 `none`뿐이고,
// 다른 값은 env.ts 검증에서 시작 실패한다(01 9장).
import type { Env } from '@/server/config/env';

import { NonePlagiarismChecker } from './none';
import type { PlagiarismChecker } from './types';

export { NonePlagiarismChecker } from './none';
export type { PlagiarismChecker, PlagiarismResult } from './types';

export interface CreatePlagiarismCheckerOptions {
  env: Pick<Env, 'PLAGIARISM_PROVIDER'>;
}

// 공급자 값마다 구현 하나. PLAGIARISM_PROVIDERS에 값을 더하면 여기서 타입 오류가 나 구현을 빠뜨리지 않는다.
const CHECKERS: Record<Env['PLAGIARISM_PROVIDER'], () => PlagiarismChecker> = {
  none: () => new NonePlagiarismChecker(),
};

export function createPlagiarismChecker({
  env,
}: CreatePlagiarismCheckerOptions): PlagiarismChecker {
  return CHECKERS[env.PLAGIARISM_PROVIDER]();
}
