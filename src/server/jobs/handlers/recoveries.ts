import 'server-only';

// 02 8장 복구 전이 훅(09 5.7). queued 취소(J-03, 09 5.5)와 reconciler 타임아웃(09 5.3)이 쓴다.
// 실행 중 실패는 각 핸들러의 runJob recover가 같은 도메인 함수를 부른다. 작업 종류가 늘면 여기에 더한다.
import { onDocumentCheckFailed, onDocumentGenerationFailed } from '@/server/domain/document';
import { systemClock } from '@/server/lib/clock';

import type { JobRecoveries } from '../service';

export const JOB_RECOVERIES: JobRecoveries = {
  // J1 → TD-04(상태 그대로, recovered = 현재 상태)
  document_generation: (tx, job) =>
    onDocumentGenerationFailed(tx, { ownerId: job.ownerId, documentId: job.targetId }),
  // J5(문서) → TD-10. 회차 대상(TE-13 합류)은 T-403이 붙인다.
  copyright_check: async (tx, job) => {
    if (job.targetType !== 'document') return null;
    return onDocumentCheckFailed(tx, {
      ownerId: job.ownerId,
      documentId: job.targetId,
      canceled: job.status === 'canceled',
      now: job.finishedAt ?? new Date(systemClock.now()),
    });
  },
};
