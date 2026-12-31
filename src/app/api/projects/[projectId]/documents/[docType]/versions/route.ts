// D-05 GET /api/projects/{projectId}/documents/{docType}/versions(03 FR-126, 05 FR-370). versionNo 내림차순. 08 3.3.
import { listDocumentVersions } from '@/server/domain/document';
import {
  documentParamsSchema,
  listDocumentVersionsQuerySchema,
} from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/versions',
    params: documentParamsSchema,
    query: listDocumentVersionsQuerySchema,
  },
  async ({ params, query, ownerId }) =>
    json(200, await listDocumentVersions(ownerId, params.projectId, params.docType, query)),
);
