// D-11 POST /api/projects/{projectId}/documents/{docType}/request-changes(03 FR-131, TD-12). 08 3.3.
import { requestDocumentChanges } from '@/server/domain/document';
import {
  documentParamsSchema,
  requestDocumentChangesBodySchema,
} from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/request-changes',
    params: documentParamsSchema,
    body: requestDocumentChangesBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await requestDocumentChanges(ownerId, params.projectId, params.docType, body)),
);
