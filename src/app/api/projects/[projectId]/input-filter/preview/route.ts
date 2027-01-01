// P-08 POST /api/projects/{projectId}/input-filter/preview(06 FR-411, 08 3.3). 보관 프로젝트도 200(쓰기 아님).
import { previewProjectInputFilter } from '@/server/domain/copyright';
import { inputFilterPreviewBodySchema } from '@/server/domain/copyright/schemas';
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

export const POST = withRoute(
  {
    route: '/api/projects/[projectId]/input-filter/preview',
    params: projectParamsSchema,
    body: inputFilterPreviewBodySchema,
  },
  async ({ params, body, ownerId }) =>
    json(200, await previewProjectInputFilter(ownerId, params.projectId, body.text)),
);
