// D-03 POST /api/projects/{projectId}/documents/{docType}/generate(03 FR-121·FR-122, TD-01). 08 3.3.
import { requestDocumentGeneration } from '@/server/domain/document';
import { documentParamsSchema, generateDocumentBodySchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/generate',
    params: documentParamsSchema,
    body: generateDocumentBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(202, await requestDocumentGeneration(ownerId, params.projectId, params.docType, body)),
);
