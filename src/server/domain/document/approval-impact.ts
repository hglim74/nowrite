import 'server-only';

// 승인 영향 미리보기(03 FR-130, 08 3.3 D-02 `approvalImpact`). DB를 모르는 순수 함수다.
import type { DocumentType } from '@/db/schema/enums';

import { computeStaleTargets, type DocumentStatusMap, shouldPropagateStale } from './dependencies';

// 03 FR-130 승인 영향 미리보기(08 3.3 D-02 `approvalImpact`, D-157). `staleDocuments`는 승인하면 새로 `stale`이
// 되는 전이적 하위 문서(TD-13 transition)만 담는다. 이미 stale인 문서는 출처만 바뀐다(D-724).
export interface ApprovalImpact {
  propagates: boolean;
  staleDocuments: DocumentType[];
  resetEpisode: number | null;
}

// `resetEpisode`(TE-18 대상 진행 중 회차)는 회차 리셋을 만드는 T-409가 채운다. 그 전까지 null이다(D-724).
export const computeApprovalImpact = (
  doc: { type: DocumentType; approvedContentHash: string | null },
  currentContentHash: string | null,
  documentStatuses: DocumentStatusMap,
): ApprovalImpact => {
  if (currentContentHash === null) {
    return { propagates: false, staleDocuments: [], resetEpisode: null };
  }
  const hashes = { previousHash: doc.approvedContentHash, nextHash: currentContentHash };
  return {
    propagates: shouldPropagateStale(hashes.previousHash, hashes.nextHash),
    staleDocuments: computeStaleTargets(doc.type, documentStatuses, hashes)
      .filter((target) => target.action === 'transition')
      .map((target) => target.type),
    resetEpisode: null,
  };
};
