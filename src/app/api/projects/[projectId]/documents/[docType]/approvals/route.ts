// D-12 GET /api/projects/{projectId}/documents/{docType}/approvals(03 FR-132). 최신순 키셋 페이지. 08 3.3.
import { listDocumentApprovals } from '@/server/domain/document';
import {
  documentParamsSchema,
  listDocumentApprovalsQuerySchema,
} from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/approvals',
    params: documentParamsSchema,
    query: listDocumentApprovalsQuerySchema,
  },
  async ({ params, query, ownerId }) =>
    json(200, await listDocumentApprovals(ownerId, params.projectId, params.docType, query)),
);
