// D-10 POST /api/projects/{projectId}/documents/{docType}/approve(03 FR-130·FR-140, TD-11 + TD-13). 08 3.3.
import { approveDocument } from '@/server/domain/document';
import { approveDocumentBodySchema, documentParamsSchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/approve',
    params: documentParamsSchema,
    body: approveDocumentBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await approveDocument(ownerId, params.projectId, params.docType, body)),
);
