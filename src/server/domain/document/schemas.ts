// 문서 버전·편집 요청 스키마(08 3.3 D-04~D-07). 클라이언트 에디터도 import하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

import { DOCUMENT_TYPES } from '@/db/schema/enums';

// TD-05 본문 상한(01 7.4). 상태 머신의 MAX_DOCUMENT_CHARS와 같은 값이다.
export const DOCUMENT_CONTENT_MAX = 200_000;

// 08 1.6 커서 페이지. D-05 기본 50, 최대 100.
export const VERSIONS_PAGE_LIMIT_DEFAULT = 50;
export const VERSIONS_PAGE_LIMIT_MAX = 100;

export const documentParamsSchema = z.strictObject({
  projectId: z.uuid(),
  docType: z.enum(DOCUMENT_TYPES),
});

export const documentVersionParamsSchema = documentParamsSchema.extend({
  versionId: z.uuid(),
});

// D-04
export const saveDocumentContentBodySchema = z.strictObject({
  content: z.string().max(DOCUMENT_CONTENT_MAX, {
    error: `본문은 ${DOCUMENT_CONTENT_MAX.toLocaleString('en-US')}자 이하여야 합니다`,
  }),
  baseVersionId: z.uuid().optional(),
});
export type SaveDocumentContentBody = z.output<typeof saveDocumentContentBodySchema>;

// D-07
export const revertDocumentBodySchema = z.strictObject({
  versionId: z.uuid(),
  baseVersionId: z.uuid().optional(),
});
export type RevertDocumentBody = z.output<typeof revertDocumentBodySchema>;

// D-05. 커서는 서버가 만든 불투명 문자열이라 형식 검사는 서비스가 한다.
export const listDocumentVersionsQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(VERSIONS_PAGE_LIMIT_MAX)
    .default(VERSIONS_PAGE_LIMIT_DEFAULT),
  cursor: z.string().min(1).optional(),
});
export type ListDocumentVersionsQuery = z.output<typeof listDocumentVersionsQuerySchema>;
