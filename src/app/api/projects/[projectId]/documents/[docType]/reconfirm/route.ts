// D-09 POST /api/projects/{projectId}/documents/{docType}/reconfirm(03 FR-142, TD-07). 08 3.3. 본문 없음.
import { reconfirmDocument } from '@/server/domain/document';
import { documentParamsSchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/reconfirm',
    params: documentParamsSchema,
  },
  async ({ params, ownerId }) =>
    json(202, await reconfirmDocument(ownerId, params.projectId, params.docType)),
);
