// 문서 버전·편집 요청 스키마(08 3.3 D-04~D-07). 클라이언트 에디터도 import하므로
// server-only·Node 모듈을 import하지 않는다(01 7.4).
import { z } from 'zod';

import { DICTIONARY_ENTRY_KINDS, DOCUMENT_TYPES } from '@/db/schema/enums';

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

// D-03 지시문 상한(03 FR-121·FR-122, 10 1.3)
export const GENERATE_INSTRUCTION_MAX = 4_000;
const generateInstruction = z
  .string()
  .trim()
  .max(GENERATE_INSTRUCTION_MAX, {
    error: `지시문은 ${GENERATE_INSTRUCTION_MAX.toLocaleString('en-US')}자 이하여야 합니다`,
  });

// D-03. trim 뒤 generate는 추가 지시 0~4,000자(선택), revise는 수정 지시 1~4,000자(필수, AC-122-2)
export const generateDocumentBodySchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('generate'), instruction: generateInstruction.optional() }),
  z.strictObject({ mode: z.literal('revise'), instruction: generateInstruction.min(1) }),
]);
export type GenerateDocumentBody = z.output<typeof generateDocumentBodySchema>;

// 승인·수정 요청 사유 상한(02 6.4, approval 모듈 MAX_APPROVAL_REASON_CHARS와 같은 값).
export const APPROVAL_REASON_MAX = 2_000;
const approvalReason = z.string().max(APPROVAL_REASON_MAX, {
  error: `사유는 ${APPROVAL_REASON_MAX.toLocaleString('en-US')}자 이하여야 합니다`,
});

// D-10. reportId는 클라이언트가 본 최신 보고서(D-109).
export const approveDocumentBodySchema = z.strictObject({
  reason: approvalReason.optional(),
  reportId: z.uuid().optional(),
});
export type ApproveDocumentBody = z.output<typeof approveDocumentBodySchema>;

// D-11
export const requestDocumentChangesBodySchema = z.strictObject({
  reason: approvalReason.optional(),
});
export type RequestDocumentChangesBody = z.output<typeof requestDocumentChangesBodySchema>;

// D-12. 커서는 서버가 만든 불투명 문자열(created_at·id 키셋)이라 형식 검사는 서비스가 한다.
export const listDocumentApprovalsQuerySchema = listDocumentVersionsQuerySchema;
export type ListDocumentApprovalsQuery = z.output<typeof listDocumentApprovalsQuerySchema>;

// D-13 설정 사전 검색(03 FR-161). q는 trim·NFC 뒤 1~50자(코드 포인트), 빈 문자열이면 검색어 없음으로 본다.
// 커서는 빈 검색어 목록에서만 쓰고 형식 검사는 서비스가 한다.
export const DICTIONARY_QUERY_MAX = 50;
export const DICTIONARY_PAGE_LIMIT = 50;
export const DICTIONARY_ROLE_FILTERS = ['main', 'supporting', 'other'] as const;

export const searchDictionaryQuerySchema = z.strictObject({
  q: z
    .string()
    .transform((value) => value.normalize('NFC').trim())
    .refine((value) => Array.from(value).length <= DICTIONARY_QUERY_MAX, {
      error: `검색어는 ${String(DICTIONARY_QUERY_MAX)}자 이하여야 합니다`,
    })
    .optional(),
  kind: z.enum(DICTIONARY_ENTRY_KINDS).optional(),
  role: z.enum(DICTIONARY_ROLE_FILTERS).optional(),
  limit: z.coerce.number().int().min(1).max(DICTIONARY_PAGE_LIMIT).default(DICTIONARY_PAGE_LIMIT),
  cursor: z.string().min(1).optional(),
});
export type SearchDictionaryQuery = z.output<typeof searchDictionaryQuerySchema>;

export const dictionaryParamsSchema = z.strictObject({ projectId: z.uuid() });
