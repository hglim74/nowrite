import 'server-only';

// 집필 게이트 판정(02 4.1, 03 FR-151). 저장하지 않는 파생 값이고 문서 상태만 본다.
// DB 조회 래퍼 `isWritingGateOpen(projectId)`는 문서를 읽는 서비스 작업이 만든다(D-611).
import {
  DOCUMENT_TYPES,
  type DocumentStatus,
  type DocumentType,
  type StaleReason,
} from '@/db/schema/enums';

import { DOCUMENT_TOPOLOGICAL_ORDER } from './dependencies';

export interface WritingGateDocumentInput {
  type: DocumentType;
  status: DocumentStatus;
  staleReason: StaleReason | null;
}

export interface WritingGateBlockingDocument {
  type: DocumentType;
  status: DocumentStatus;
  staleReason?: StaleReason;
}

// 03 FR-151 API 표현과 같은 모양(D-617). 422 `WRITING_GATE_CLOSED`의 `details.documents`도 이 배열이다.
export interface WritingGate {
  open: boolean;
  blockingDocuments: WritingGateBlockingDocument[];
}

// 열림 ⇔ 6종 모두 `approved`(02 4.1). 막는 문서는 위상 순서이고 `stale`일 때만 `staleReason`을 넣는다.
// 6종 누락·중복은 호출 측 불변식 위반이라 Error를 던진다.
export const evaluateWritingGate = (
  documents: readonly WritingGateDocumentInput[],
): WritingGate => {
  const byType = new Map<DocumentType, WritingGateDocumentInput>();
  for (const doc of documents) {
    if (byType.has(doc.type)) {
      throw new Error(`[document] 집필 게이트 입력에 문서 type이 중복됨: ${doc.type}`);
    }
    byType.set(doc.type, doc);
  }
  const missing = DOCUMENT_TYPES.filter((type) => !byType.has(type));
  if (missing.length > 0 || byType.size !== DOCUMENT_TYPES.length) {
    throw new Error(
      `[document] 집필 게이트 입력은 문서 6종이어야 함(누락: ${missing.join(', ') || '없음'})`,
    );
  }

  const blockingDocuments: WritingGateBlockingDocument[] = [];
  for (const doc of byType.values()) {
    if (doc.status === 'approved') continue;
    const { type, status, staleReason } = doc;
    blockingDocuments.push(
      status === 'stale' && staleReason !== null ? { type, status, staleReason } : { type, status },
    );
  }
  blockingDocuments.sort(
    (a, b) =>
      DOCUMENT_TOPOLOGICAL_ORDER.indexOf(a.type) - DOCUMENT_TOPOLOGICAL_ORDER.indexOf(b.type),
  );
  return { open: blockingDocuments.length === 0, blockingDocuments };
};
