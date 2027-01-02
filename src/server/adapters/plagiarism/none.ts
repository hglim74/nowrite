import 'server-only';

// MVP `none` 구현(06 FR-492, D-08). 외부로 아무것도 보내지 않고 항상 "외부 표절 검사 미실시"를 돌려준다.
import type { PlagiarismChecker, PlagiarismResult } from './types';

export class NonePlagiarismChecker implements PlagiarismChecker {
  readonly name = 'none';

  check(_text: string, opts: { signal?: AbortSignal } = {}): Promise<PlagiarismResult> {
    // 이미 취소됐으면 취소 사유로 거절한다(executor 안의 throw는 거절이 된다)
    return new Promise((resolve) => {
      opts.signal?.throwIfAborted();
      resolve({ status: 'not_checked', provider: this.name });
    });
  }
}
