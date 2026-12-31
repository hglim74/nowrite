// D-07 POST /api/projects/{projectId}/documents/{docType}/revert(03 FR-126, TD-05 reverted). 08 3.3.
import { revertDocument } from '@/server/domain/document';
import { documentParamsSchema, revertDocumentBodySchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/revert',
    params: documentParamsSchema,
    body: revertDocumentBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await revertDocument(ownerId, params.projectId, params.docType, body)),
);
