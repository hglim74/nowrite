// D-08 POST /api/projects/{projectId}/documents/{docType}/submit(03 FR-127, TD-06). 08 3.3. 본문 없음.
import { submitDocument } from '@/server/domain/document';
import { documentParamsSchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  { route: '/api/projects/[projectId]/documents/[docType]/submit', params: documentParamsSchema },
  async ({ params, ownerId }) =>
    json(202, await submitDocument(ownerId, params.projectId, params.docType)),
);
