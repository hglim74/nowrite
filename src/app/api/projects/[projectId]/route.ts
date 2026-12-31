// P-03 GET /api/projects/{projectId}(FR-105, 08 3.2). 보관 프로젝트도 200.
import { projectParamsSchema } from '@/server/domain/project/schemas';
import { json, withRoute } from '@/server/http/route';

import { loadProjectView } from '../_lib/project-view';

export const GET = withRoute(
  { route: '/api/projects/[projectId]', params: projectParamsSchema },
  async ({ params, ownerId }) =>
    json(200, { project: await loadProjectView(ownerId, params.projectId) }),
);
