// D-04 PUT /api/projects/{projectId}/documents/{docType}/content(03 FR-124, TD-05 human_edit_saved). 08 3.3.
import { saveDocumentContent } from '@/server/domain/document';
import {
  documentParamsSchema,
  saveDocumentContentBodySchema,
} from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const PUT = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/content',
    params: documentParamsSchema,
    body: saveDocumentContentBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await saveDocumentContent(ownerId, params.projectId, params.docType, body)),
);
