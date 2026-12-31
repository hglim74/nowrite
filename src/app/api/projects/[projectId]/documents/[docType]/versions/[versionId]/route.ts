// D-06 GET /api/projects/{projectId}/documents/{docType}/versions/{versionId}(05 FR-371 diff 입력). 08 3.3.
import { getDocumentVersion } from '@/server/domain/document';
import { documentVersionParamsSchema } from '@/server/domain/document/schemas';
import { json, withRoute } from '@/server/http/route';

export const GET = withRoute(
  {
    route: '/api/projects/[projectId]/documents/[docType]/versions/[versionId]',
    params: documentVersionParamsSchema,
  },
  async ({ params, ownerId }) =>
    json(200, {
      version: await getDocumentVersion(
        ownerId,
        params.projectId,
        params.docType,
        params.versionId,
      ),
    }),
);
